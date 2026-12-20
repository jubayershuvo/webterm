// WebTerm QEMU worker (module worker).
//
// Why a worker: OPFS random-access I/O (FileSystemSyncAccessHandle) is only
// available synchronously inside a dedicated worker, and Emscripten proxies all
// file syscalls (open/pread/pwrite/fsync...) to the thread that created the
// module. Running QEMU's module here lets those syscalls hit OPFS directly,
// so multi-GB disk images are never loaded into JavaScript memory.
//
// Protocol (page -> worker):
//   { type: "start", ...StartMessage }   see start() below
//   { type: "input", data: string }      keyboard data from xterm.js
//   { type: "resize", cols, rows }
// Protocol (worker -> page):
//   { type: "status", text } | { type: "tty", data: Uint8Array } |
//   { type: "log", text, stream } | { type: "running" } |
//   { type: "exited", code } | { type: "error", message }

"use strict";

const EINVAL = 28;
const ENODEV = 43;
const EIO = 29;

const SCRATCH_BYTES = 1 << 20;

const inputListeners = new Set();
const binaryListeners = new Set();
const resizeListeners = new Set();
const openHandles = [];

function post(message, transfer) {
  self.postMessage(message, transfer || []);
}

function errorText(error) {
  if (error && error.stack) return String(error.stack);
  return String(error);
}

/** Minimal xterm.js Terminal look-alike that xterm-pty's master can drive. */
function createTerminalProxy() {
  const register = (set) => (callback) => {
    set.add(callback);
    return { dispose: () => set.delete(callback) };
  };

  return {
    onData: register(inputListeners),
    onBinary: register(binaryListeners),
    onResize: register(resizeListeners),
    write(data, callback) {
      const bytes =
        typeof data === "string" ? new TextEncoder().encode(data) : data;
      post({ type: "tty", data: bytes }, [bytes.buffer]);
      if (callback) callback();
    },
  };
}

/**
 * Exposes an OPFS file as a regular file inside Emscripten's FS. Reads and
 * writes go straight to the sync access handle at arbitrary offsets.
 */
function attachOpfsFile(FS, path, handle, readOnly) {
  const slash = path.lastIndexOf("/");
  FS.createPath("/", path.slice(1, slash), true, true);

  if (readOnly) {
    // Kernel and initrd are tens of MB and QEMU mmap()s the initrd, which
    // Emscripten only supports for in-memory files. Load them once.
    const size = handle.getSize();
    const data = new Uint8Array(size);
    let loaded = 0;
    while (loaded < size) {
      const got = handle.read(data.subarray(loaded), { at: loaded });
      if (got === 0) break;
      loaded += got;
    }
    handle.close();
    FS.createDataFile(
      path.slice(0, slash),
      path.slice(slash + 1),
      data,
      true,
      false,
      true,
    );
    return;
  }

  const node = FS.create(path, 0o666);
  const getattr = node.node_ops.getattr;
  const scratch = new Uint8Array(SCRATCH_BYTES);

  node.usedBytes = handle.getSize();

  node.node_ops = {
    getattr,
    setattr(target, attr) {
      if (attr.size !== undefined) {
        handle.truncate(attr.size);
        target.usedBytes = attr.size;
      }
      target.timestamp = Date.now();
    },
  };

  node.stream_ops = {
    llseek(stream, offset, whence) {
      let position = offset;
      if (whence === 1) position += stream.position;
      else if (whence === 2) position += stream.node.usedBytes;
      if (position < 0) throw new FS.ErrnoError(EINVAL);
      return position;
    },

    read(stream, buffer, offset, length, position) {
      const size = stream.node.usedBytes;
      if (position >= size) return 0;

      const total = Math.min(length, size - position);
      const target = new Uint8Array(
        buffer.buffer,
        buffer.byteOffset + offset,
        total,
      );

      let done = 0;
      while (done < total) {
        const chunk = Math.min(total - done, SCRATCH_BYTES);
        // The wasm heap is a SharedArrayBuffer; sync handles need a plain one.
        const got = handle.read(scratch.subarray(0, chunk), {
          at: position + done,
        });
        if (got === 0) break;
        target.set(scratch.subarray(0, got), done);
        done += got;
      }
      return done;
    },

    write(stream, buffer, offset, length, position) {
      const source = new Uint8Array(
        buffer.buffer,
        buffer.byteOffset + offset,
        length,
      );

      let done = 0;
      while (done < length) {
        const chunk = Math.min(length - done, SCRATCH_BYTES);
        scratch.set(source.subarray(done, done + chunk));
        const wrote = handle.write(scratch.subarray(0, chunk), {
          at: position + done,
        });
        if (wrote === 0) throw new FS.ErrnoError(EIO);
        done += wrote;
      }

      if (position + length > stream.node.usedBytes) {
        stream.node.usedBytes = position + length;
      }
      return length;
    },

    fsync() {
      handle.flush();
    },

    allocate() {},

    mmap() {
      throw new FS.ErrnoError(ENODEV);
    },

    msync() {
      return 0;
    },
  };
}

async function openSyncHandle(directory, name) {
  const fileHandle = await directory.getFileHandle(name);
  const handle = await fileHandle.createSyncAccessHandle();
  openHandles.push(handle);
  return handle;
}

async function loadPty() {
  const response = await fetch("/vendor/xterm-pty.js");
  if (!response.ok) {
    throw new Error("Could not load /vendor/xterm-pty.js");
  }
  // UMD bundle: with no module system present it assigns to `self`.
  (0, eval)(await response.text());

  if (typeof self.openpty !== "function") {
    throw new Error("xterm-pty did not expose openpty().");
  }
  return self.openpty();
}

async function start(message) {
  const { architecture, runtime, qemuArguments, files, firmware } = message;

  post({ type: "status", text: "Preparing terminal..." });
  const { master, slave } = await loadPty();
  master.activate(createTerminalProxy());

  post({ type: "status", text: "Opening persistent disk..." });
  const root = await navigator.storage.getDirectory();
  const appDirectory = await root.getDirectoryHandle("webterm");
  const archDirectory = await appDirectory.getDirectoryHandle(architecture);

  const opened = [];
  for (const file of files) {
    const handle = await openSyncHandle(archDirectory, file.opfsName);
    opened.push({ ...file, handle });
  }

  const firmwareData = new Map();
  for (const name of firmware.files) {
    const response = await fetch(`${firmware.base}/${name}`);
    if (!response.ok) {
      throw new Error(`Could not download firmware ${name}`);
    }
    firmwareData.set(name, new Uint8Array(await response.arrayBuffer()));
  }

  const origin = self.location.origin;
  const moduleConfig = {
    arguments: qemuArguments,
    pty: slave,
    mainScriptUrlOrBlob: `${origin}${runtime.base}/${runtime.script}`,
    locateFile: (path) => `${runtime.base}/${path}`,

    print: (...args) => post({ type: "log", text: args.join(" "), stream: "out" }),
    printErr: (...args) => post({ type: "log", text: args.join(" "), stream: "err" }),
    setStatus: (text) => post({ type: "status", text }),
    onAbort: (reason) => post({ type: "error", message: `QEMU aborted: ${String(reason)}` }),
    onExit: (code) => post({ type: "exited", code }),

    preRun: [
      () => {
        const FS = moduleConfig.FS;

        if (firmwareData.size > 0) {
          FS.createPath("/", "pack", true, true);
          for (const [name, data] of firmwareData) {
            FS.createDataFile("/pack", name, data, true, false, false);
          }
        }

        for (const file of opened) {
          attachOpfsFile(FS, file.guestPath, file.handle, file.readOnly);
        }
      },
    ],
  };

  post({ type: "status", text: "Loading QEMU WebAssembly runtime..." });
  const module = await import(moduleConfig.mainScriptUrlOrBlob);
  const instance = await module.default(moduleConfig);

  // Same non-blocking poll tweak that was validated on /qemu-test.
  if (instance.TTY && instance.TTY.stream_ops) {
    const oldPoll = instance.TTY.stream_ops.poll;
    instance.TTY.stream_ops.poll = function (stream, timeout) {
      if (!slave.readable) {
        return (slave.readable ? 1 : 0) | (slave.writable ? 4 : 0);
      }
      return oldPoll.call(this, stream, timeout);
    };
  }

  post({ type: "running" });
}

self.onmessage = (event) => {
  const message = event.data;

  if (message.type === "start") {
    start(message).catch((error) => {
      post({ type: "error", message: errorText(error) });
    });
  } else if (message.type === "input") {
    for (const listener of inputListeners) listener(message.data);
  } else if (message.type === "resize") {
    for (const listener of resizeListeners) {
      listener({ cols: message.cols, rows: message.rows });
    }
  }
};
