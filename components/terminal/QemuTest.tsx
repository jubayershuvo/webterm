
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { ITerminalAddon } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";

type Pty = {
  master: ITerminalAddon;
  slave: {
    readable: boolean;
    writable: boolean;
    read: (...args: unknown[]) => unknown;
    write: (...args: unknown[]) => unknown;
    ioctl: (...args: unknown[]) => unknown;
    onReadable?: () => void;
    onWritable?: () => void;
    onSignal?: (signal: string) => void;
  };
};

type QemuModule = Record<string, unknown> & {
  FS?: {
    readdir: (path: string) => string[];
    analyzePath: (path: string) => { exists: boolean };
    stat: (path: string) => { size: number; mode: number };
    isFile: (mode: number) => boolean;
    mounts: unknown[];
  };
  TTY?: {
    stream_ops: {
      poll: (stream: unknown, timeout: number) => number;
    };
  };
  FS_createPath?: (
    parent: string,
    name: string,
    canRead: boolean,
    canWrite: boolean,
  ) => string;
  FS_createDataFile?: (
    parent: string,
    name: string,
    data: Uint8Array,
    canRead: boolean,
    canWrite: boolean,
    canOwn: boolean,
  ) => void;
  preRun?: Array<() => void>;
  calledRun?: boolean;
  runtimeInitialized?: boolean;
};

declare global {
  interface Window {
    openpty?: () => Pty;
    Module?: QemuModule;
    qemuInstance?: QemuModule;
    startWebTermQemu?: (
      moduleConfig: QemuModule,
    ) => Promise<unknown>;
  }
}

const RUNTIME = "/emulator/test-amd64";

// Firmware that QEMU's "pc" machine expects to find via `-L /pack/`.
// The test .data package only contains bzImage + rootfs.bin, so these small
// files (about 470 KB in total) are fetched and written into /pack/ at startup.
const FIRMWARE_BASE = "/emulator/firmware/x86";
const FIRMWARE_FILES = [
  "bios-256k.bin",
  "vgabios-stdvga.bin",
  "kvmvapic.bin",
  "linuxboot_dma.bin",
  "efi-virtio.rom",
] as const;

async function fetchFirmware(): Promise<Map<string, Uint8Array>> {
  const entries = await Promise.all(
    FIRMWARE_FILES.map(async (name) => {
      const response = await fetch(`${FIRMWARE_BASE}/${name}`);

      if (!response.ok) {
        throw new Error(
          `Could not download firmware ${name} (HTTP ${response.status}).`,
        );
      }

      return [name, new Uint8Array(await response.arrayBuffer())] as const;
    }),
  );

  return new Map(entries);
}

function loadScript(src: string, module = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");

    script.src = src;

    if (module) {
      script.type = "module";
    }

    script.onload = () => resolve();

    script.onerror = () => {
      reject(new Error(`Could not load script: ${src}`));
    };

    document.body.appendChild(script);
  });
}

export default function QemuTest() {
  const terminalElement = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const startedRef = useRef(false);

  const [status, setStatus] = useState("Waiting to start");
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (!terminalElement.current) return;

    const terminal = new Terminal({
      cursorBlink: true,
      convertEol: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Courier New", monospace',
      theme: {
        background: "#090d16",
        foreground: "#d1d5db",
        cursor: "#60a5fa",
        selectionBackground: "#334155",
      },
      allowProposedApi: true,
    });

    const fit = new FitAddon();

    terminal.loadAddon(fit);
    terminal.open(terminalElement.current);
    fit.fit();

    terminal.writeln("WebTerm QEMU WebAssembly test");
    terminal.writeln("Small BusyBox x86_64 test environment");
    terminal.writeln("----------------------------------------");
    terminal.writeln("Press Start QEMU to boot.");
    terminal.writeln("");

    terminalRef.current = terminal;

    const resize = () => fit.fit();

    window.addEventListener("resize", resize);

    return () => {
      window.removeEventListener("resize", resize);
      terminal.dispose();
      terminalRef.current = null;
    };
  }, []);

  const startQemu = useCallback(async () => {
    const terminal = terminalRef.current;

    if (!terminal || startedRef.current) return;

    startedRef.current = true;
    setStarted(true);
    setError("");
    setStatus("Checking browser capabilities...");

    try {
      if (!crossOriginIsolated) {
        throw new Error(
          "Browser is not cross-origin isolated. Check COOP/COEP headers.",
        );
      }

      if (!("SharedArrayBuffer" in window)) {
        throw new Error("SharedArrayBuffer is not available.");
      }

      terminal.writeln("");
      terminal.writeln("[WebTerm] Browser isolation verified.");

      setStatus("Loading terminal PTY...");

      await loadScript("/vendor/xterm-pty.js");

      if (!window.openpty) {
        throw new Error("xterm-pty did not expose openpty().");
      }

      const { master, slave } = window.openpty();

      terminal.loadAddon(master);

      const moduleConfig: QemuModule = {
        arguments: [
          "-nographic",
          "-m",
          "512M",
          "-accel",
          "tcg,tb-size=500",
          "-L",
          "/pack/",
          "-nic",
          "none",
          "-drive",
          "if=virtio,format=raw,file=/pack/rootfs.bin",
          "-kernel",
          "/pack/bzImage",
          "-append",
          "earlyprintk=ttyS0,115200n8 console=ttyS0,115200n8 root=/dev/vda rootwait ro loglevel=7",
        ],

        pty: slave,

        mainScriptUrlOrBlob:
          `${window.location.origin}${RUNTIME}/qemu-system-x86_64.js`,

        locateFile: (path: string) => {
          return `${RUNTIME}/${path}`;
        },

        print: (...args: unknown[]) => {
          terminal.writeln(args.map(String).join(" "));
        },

        printErr: (...args: unknown[]) => {
          terminal.writeln(
            `\x1b[31m${args.map(String).join(" ")}\x1b[0m`,
          );
        },

        setStatus: (message: string) => {
          setStatus(message);
        },

        onAbort: (reason: unknown) => {
          const message = `QEMU aborted: ${String(reason)}`;

          setError(message);
          terminal.writeln(`\x1b[31m${message}\x1b[0m`);
        },
      };

      setStatus("Downloading firmware...");

      const firmware = await fetchFirmware();

      // Runs before QEMU starts, once Emscripten's FS exists.
      moduleConfig.preRun = [
        ...(moduleConfig.preRun ?? []),
        () => {
          const createPath = moduleConfig.FS_createPath;
          const createDataFile = moduleConfig.FS_createDataFile;

          if (!createPath || !createDataFile) {
            throw new Error("Emscripten FS helpers are not available.");
          }

          createPath("/", "pack", true, true);

          for (const [name, data] of firmware) {
            createDataFile("/pack", name, data, true, false, false);
          }
        },
      ];

      window.Module = moduleConfig;

      setStatus("Loading test disk package...");

      await loadScript(`${RUNTIME}/load.js`);

      setStatus("Loading QEMU WebAssembly runtime...");

      await loadScript(`${RUNTIME}/boot.js`, true);

      if (!window.startWebTermQemu) {
        throw new Error("QEMU bootstrap function was not registered.");
      }

      terminal.writeln("[WebTerm] Starting QEMU...");
      setStatus("Starting QEMU...");

      const qemuInstance = await window.startWebTermQemu(moduleConfig);

      // Expose the initialized QEMU module for browser debugging.
      window.qemuInstance = qemuInstance as QemuModule;

      console.log("[WebTerm] QEMU module initialized:", qemuInstance);

      const qemuModule = window.qemuInstance;

      if (qemuModule.TTY?.stream_ops) {
        const oldPoll = qemuModule.TTY.stream_ops.poll;

        qemuModule.TTY.stream_ops.poll = function (
          stream: unknown,
          timeout: number,
        ) {
          if (!slave.readable) {
            return (slave.readable ? 1 : 0) |
              (slave.writable ? 4 : 0);
          }

          return oldPoll.call(this, stream, timeout);
        };
      }

      terminal.writeln("[WebTerm] QEMU module initialized.");

      setStatus("QEMU runtime initialized");
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : String(cause);

      setError(message);
      setStatus("Startup failed");

      terminal.writeln("");
      terminal.writeln(`\x1b[31m[WebTerm] ${message}\x1b[0m`);

      console.error("WebTerm QEMU startup error:", cause);
    }
  }, []);

  return (
    <main className="min-h-screen bg-[#080c14] p-4 text-slate-200 sm:p-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">
              WebTerm QEMU Test
            </h1>

            <p className="mt-1 text-sm text-slate-400">
              Experimental x86_64 WebAssembly environment
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={startQemu}
              disabled={started}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start QEMU
            </button>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
            >
              Restart
            </button>
          </div>
        </header>

        <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#090d16]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="h-2 w-2 rounded-full bg-blue-400" />
              <span>Debian / BusyBox test kernel</span>
            </div>

            <span className="text-xs text-slate-400">
              {status}
            </span>
          </div>

          {error && (
            <div className="border-b border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div
            ref={terminalElement}
            className="h-[65vh] min-h-[400px] w-full p-3"
          />
        </section>

        <p className="mt-4 text-xs text-slate-500">
          This test uses the small QEMU example image. Your Debian
          disk images are not modified.
        </p>
      </div>
    </main>
  );
}
