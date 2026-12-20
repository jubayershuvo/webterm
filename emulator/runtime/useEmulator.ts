"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { IDisposable, Terminal } from "@xterm/xterm";
import {
  ENVIRONMENTS,
  PACKAGE_FILES,
  type Architecture,
} from "@/emulator/config/environments";
import {
  deleteArchitecture,
  formatBytes,
  opfsSupported,
  readManifest,
  requestPersistence,
  storageStatus,
  type StorageStatus,
} from "@/emulator/runtime/storage";
import { installEnvironment } from "@/emulator/runtime/installer";

export type EmulatorState =
  | "initializing"
  | "unsupported"
  | "not-installed"
  | "installing"
  | "ready"
  | "starting"
  | "running"
  | "error";

export interface InstallStatus {
  readonly label: string;
  /** 0-100, or null while the size is not known yet. */
  readonly percent: number | null;
}

type WorkerMessage =
  | { readonly type: "status"; readonly text: string }
  | { readonly type: "tty"; readonly data: Uint8Array }
  | { readonly type: "log"; readonly text: string; readonly stream: "out" | "err" }
  | { readonly type: "running" }
  | { readonly type: "exited"; readonly code: number }
  | { readonly type: "error"; readonly message: string };

function isWorkerMessage(value: unknown): value is WorkerMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

const WORKER_URL = "/emulator/webterm-worker.js";

export interface EmulatorControls {
  readonly state: EmulatorState;
  readonly statusText: string;
  readonly errorMessage: string;
  readonly install: InstallStatus | null;
  readonly storage: StorageStatus | null;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  readonly restart: () => Promise<void>;
  readonly reset: () => Promise<void>;
}

export function useEmulator(
  terminalRef: RefObject<Terminal | null>,
  terminalReady: boolean,
  architecture: Architecture,
): EmulatorControls {
  const [state, setState] = useState<EmulatorState>("initializing");
  const [statusText, setStatusText] = useState("Checking browser storage...");
  const [errorMessage, setErrorMessage] = useState("");
  const [install, setInstall] = useState<InstallStatus | null>(null);
  const [storage, setStorage] = useState<StorageStatus | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const listenersRef = useRef<IDisposable[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  const refreshStorage = useCallback(async () => {
    setStorage(await storageStatus());
  }, []);

  const teardownWorker = useCallback(() => {
    for (const listener of listenersRef.current) listener.dispose();
    listenersRef.current = [];
    workerRef.current?.terminate();
    workerRef.current = null;

    const terminal = terminalRef.current;
    if (terminal) terminal.options.disableStdin = true;
  }, [terminalRef]);

  // Work out whether this architecture is already installed.
  useEffect(() => {
    let cancelled = false;

    async function check(): Promise<void> {
      if (!opfsSupported() || typeof Worker === "undefined") {
        setState("unsupported");
        setStatusText("This browser does not support OPFS.");
        return;
      }
      if (!crossOriginIsolated) {
        setState("unsupported");
        setStatusText("Page is not cross-origin isolated.");
        return;
      }

      const manifest = await readManifest(architecture);
      if (cancelled) return;

      setErrorMessage("");
      setInstall(null);
      setState(manifest ? "ready" : "not-installed");
      setStatusText(manifest ? "Ready" : "Download required");
      await refreshStorage();
    }

    void check();
    return () => {
      cancelled = true;
    };
  }, [architecture, refreshStorage]);

  // Stop QEMU when the page goes away or the architecture changes.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      teardownWorker();
    };
  }, [architecture, teardownWorker]);

  const boot = useCallback(async () => {
    const terminal = terminalRef.current;
    if (!terminal) return;

    const environment = ENVIRONMENTS[architecture];

    setState("starting");
    setStatusText("Starting QEMU...");
    terminal.writeln("");
    terminal.writeln(
      `\x1b[36m  Booting ${environment.name} (${environment.architecture})...\x1b[0m`,
    );

    const worker = new Worker(WORKER_URL, { type: "module" });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data;
      if (!isWorkerMessage(message)) return;

      switch (message.type) {
        case "tty":
          terminal.write(message.data);
          break;
        case "log":
          terminal.writeln(
            message.stream === "err"
              ? `\x1b[31m${message.text}\x1b[0m`
              : message.text,
          );
          break;
        case "status":
          if (message.text) setStatusText(message.text);
          break;
        case "running":
          setState("running");
          setStatusText("Running");
          terminal.options.disableStdin = false;
          terminal.focus();
          break;
        case "exited":
          teardownWorker();
          setState("ready");
          setStatusText(`Powered off (exit ${message.code})`);
          terminal.writeln(
            `\r\n\x1b[33m  QEMU exited with code ${message.code}.\x1b[0m`,
          );
          break;
        case "error":
          teardownWorker();
          setErrorMessage(message.message);
          setState("error");
          setStatusText("Startup failed");
          terminal.writeln(`\r\n\x1b[31m  ${message.message}\x1b[0m`);
          break;
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      teardownWorker();
      const detail = event.message || "The emulator worker could not start.";
      setErrorMessage(detail);
      setState("error");
      setStatusText("Startup failed");
      terminal.writeln(`\r\n\x1b[31m  ${detail}\x1b[0m`);
    };

    listenersRef.current = [
      terminal.onData((data) => worker.postMessage({ type: "input", data })),
      terminal.onResize(({ cols, rows }) =>
        worker.postMessage({ type: "resize", cols, rows }),
      ),
    ];

    worker.postMessage({
      type: "start",
      architecture,
      runtime: environment.runtime,
      qemuArguments: environment.qemuArguments,
      firmware: environment.firmware,
      files: PACKAGE_FILES.map(({ opfsName, guestPath, readOnly }) => ({
        opfsName,
        guestPath,
        readOnly,
      })),
    });
  }, [architecture, teardownWorker, terminalRef]);

  const start = useCallback(async () => {
    const terminal = terminalRef.current;
    if (!terminal || busyRef.current || !terminalReady) return;
    if (state === "unsupported" || state === "running" || state === "starting") {
      return;
    }

    busyRef.current = true;
    try {
      setErrorMessage("");
      const persisted = await requestPersistence();

      if ((await readManifest(architecture)) === null) {
        const controller = new AbortController();
        abortRef.current = controller;

        setState("installing");
        terminal.writeln("");
        terminal.writeln(
          `\x1b[36m  Downloading ${ENVIRONMENTS[architecture].name}...\x1b[0m`,
        );
        if (!persisted) {
          terminal.writeln(
            "\x1b[90m  Persistent storage was not granted; the browser may evict data under pressure.\x1b[0m",
          );
        }

        try {
          await installEnvironment(
            architecture,
            (progress) => {
              const percent =
                progress.totalBytes > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (progress.loadedBytes / progress.totalBytes) * 100,
                      ),
                    )
                  : null;
              const label =
                progress.phase === "locating"
                  ? "Locating package..."
                  : progress.phase === "finalizing"
                    ? "Finalizing..."
                    : `${progress.file}: ${formatBytes(progress.loadedBytes)} / ${formatBytes(progress.totalBytes)}`;
              setInstall({ label, percent });
              setStatusText(label);
            },
            controller.signal,
          );
        } finally {
          abortRef.current = null;
          setInstall(null);
        }

        terminal.writeln("\x1b[32m  ✓\x1b[0m Download complete and saved in browser storage.");
        await refreshStorage();
      }

      await boot();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setErrorMessage(message);
      setState("error");
      setStatusText("Failed");
      terminal.writeln(`\x1b[31m  ${message}\x1b[0m`);
    } finally {
      busyRef.current = false;
    }
  }, [architecture, boot, refreshStorage, state, terminalReady, terminalRef]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    teardownWorker();
    setState((current) => (current === "installing" ? "not-installed" : "ready"));
    setStatusText("Stopped");
    terminalRef.current?.writeln("\r\n\x1b[33m  Environment stopped.\x1b[0m");
  }, [teardownWorker, terminalRef]);

  const restart = useCallback(async () => {
    teardownWorker();
    setState("ready");
    terminalRef.current?.writeln("\r\n\x1b[33m  Restarting...\x1b[0m");
    busyRef.current = true;
    try {
      await boot();
    } finally {
      busyRef.current = false;
    }
  }, [boot, teardownWorker, terminalRef]);

  const reset = useCallback(async () => {
    const confirmed = window.confirm(
      "Reset this environment? Everything stored in its disk will be deleted and the image will be downloaded again.",
    );
    if (!confirmed) return;

    abortRef.current?.abort();
    teardownWorker();
    // Give the terminated worker a moment to release its OPFS handles.
    await new Promise((resolve) => setTimeout(resolve, 200));

    try {
      await deleteArchitecture(architecture);
      setState("not-installed");
      setStatusText("Download required");
      terminalRef.current?.writeln(
        "\r\n\x1b[33m  Environment reset. Press Start to download it again.\x1b[0m",
      );
      await refreshStorage();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setErrorMessage(message);
      setState("error");
    }
  }, [architecture, refreshStorage, teardownWorker, terminalRef]);

  return {
    state,
    statusText,
    errorMessage,
    install,
    storage,
    start,
    stop,
    restart,
    reset,
  };
}
