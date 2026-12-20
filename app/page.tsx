"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cloud,
  Code2,
  Cpu,
  File,
  Folder,
  FolderOpen,
  HardDrive,
  Maximize2,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Square,
  ShieldCheck,
  Terminal as TerminalIcon,
  X,
  Zap,
} from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import {
  ENVIRONMENTS,
  type Architecture,
} from "@/emulator/config/environments";
import { useEmulator } from "@/emulator/runtime/useEmulator";
import { formatBytes } from "@/emulator/runtime/storage";

export default function Home() {
  const [architecture, setArchitecture] = useState<Architecture>("amd64");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showArchitectureMenu, setShowArchitectureMenu] = useState(false);
  const [terminalReady, setTerminalReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const terminalHost = useRef<HTMLDivElement>(null);
  const terminalInstance = useRef<Terminal | null>(null);
  const fitInstance = useRef<FitAddon | null>(null);

  const environment = ENVIRONMENTS[architecture];

  const emulator = useEmulator(terminalInstance, terminalReady, architecture);
  const { state } = emulator;
  const isBusy = state === "installing" || state === "starting";
  const isRunning = state === "running";
  const canStart = state === "not-installed" || state === "ready" || state === "error";
  const stateLabel: Record<typeof state, string> = {
    initializing: "Checking",
    unsupported: "Unsupported",
    "not-installed": "Not downloaded",
    installing: "Downloading",
    ready: "Stopped",
    starting: "Starting",
    running: "Running",
    error: "Error",
  };

  useEffect(() => {
    if (!terminalHost.current || terminalInstance.current) return;

    const terminal = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      disableStdin: true,
      convertEol: false,
      fontFamily: '"JetBrains Mono", "Cascadia Code", monospace',
      fontSize: 13,
      lineHeight: 1.55,
      theme: {
        background: "#0b0e14",
        foreground: "#cbd5e1",
        cursor: "#67e8f9",
        cursorAccent: "#0b0e14",
        selectionBackground: "#164e63",
        black: "#111827",
        red: "#fb7185",
        green: "#4ade80",
        yellow: "#facc15",
        blue: "#60a5fa",
        magenta: "#c084fc",
        cyan: "#67e8f9",
        white: "#e2e8f0",
        brightBlack: "#64748b",
        brightRed: "#fda4af",
        brightGreen: "#86efac",
        brightYellow: "#fde68a",
        brightBlue: "#93c5fd",
        brightMagenta: "#d8b4fe",
        brightCyan: "#a5f3fc",
        brightWhite: "#ffffff",
      },
      allowTransparency: false,
      scrollback: 3000,
    });

    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new WebLinksAddon());
    terminal.open(terminalHost.current);
    fit.fit();

    terminal.writeln("\x1b[1;36m  WebTerm \x1b[0m\x1b[90m— Linux in your browser\x1b[0m");
    terminal.writeln("");
    terminal.writeln("\x1b[32m  ✓\x1b[0m Terminal interface initialized");
    terminal.writeln("");
    terminal.writeln("\x1b[90m  Choose an architecture and press Start environment.\x1b[0m");
    terminal.writeln("\x1b[90m  The disk is downloaded once and kept in this browser.\x1b[0m");

    terminalInstance.current = terminal;
    fitInstance.current = fit;
    setTerminalReady(true);

    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // The terminal may be temporarily hidden.
      }
    });

    observer.observe(terminalHost.current);

    return () => {
      observer.disconnect();
      terminal.dispose();
      terminalInstance.current = null;
      fitInstance.current = null;
    };
  }, []);

  function selectArchitecture(value: Architecture) {
    setShowArchitectureMenu(false);
    if (value === architecture) return;
    if (isRunning || isBusy) emulator.stop();
    setArchitecture(value);
    terminalInstance.current?.writeln("");
    terminalInstance.current?.writeln(
      `\x1b[36m  Selected environment: ${ENVIRONMENTS[value].name}\x1b[0m`,
    );
  }

  function notifyUnavailable() {
    terminalInstance.current?.writeln("");
    terminalInstance.current?.writeln(
      "\x1b[90m  This feature is not available yet.\x1b[0m",
    );
  }

  function clearTerminal() {
    terminalInstance.current?.clear();
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-area">
          <button
            className="icon-button mobile-menu-button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle menu"
          >
            <Menu size={19} />
          </button>
          <div className="brand-icon">
            <TerminalIcon size={19} strokeWidth={2.3} />
          </div>
          <div className="brand-name">
            <span>webterm</span>
            <span className="brand-version">BETA</span>
          </div>
        </div>

        <div className="topbar-center">
          <div className="breadcrumb">
            <span>Workspace</span>
            <ChevronRight size={14} />
            <span className="breadcrumb-active">Terminal</span>
          </div>
        </div>

        <div className="topbar-actions">
          <div className="connection-indicator">
            <span className="status-dot offline" />
            <span>Disconnected</span>
          </div>
          <button className="icon-button" aria-label="Help">
            <CircleHelp size={17} />
          </button>
          <button className="avatar">JD</button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`sidebar ${sidebarOpen ? "" : "sidebar-hidden"} ${mobileMenuOpen ? "sidebar-mobile-open" : ""}`}>
          <div className="sidebar-heading">
            <span>WORKSPACE</span>
            <button
              className="icon-button small"
              onClick={() => setSidebarOpen(false)}
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          <button className="workspace-selector">
            <div className="workspace-selector-icon">
              <Code2 size={16} />
            </div>
            <div className="workspace-selector-text">
              <strong>My Workspace</strong>
              <span>Personal environment</span>
            </div>
            <ChevronDown size={15} />
          </button>

          <div className="sidebar-section">
            <div className="section-heading">
              <span>ENVIRONMENTS</span>
              <button className="icon-button tiny" onClick={notifyUnavailable} aria-label="Add environment">
                <Plus size={15} />
              </button>
            </div>

            <button
              className={`environment-item ${architecture === "amd64" ? "selected" : ""}`}
              onClick={() => selectArchitecture("amd64")}
            >
              <div className="environment-icon amd64-icon">
                <Cpu size={16} />
              </div>
              <div className="environment-details">
                <strong>Debian AMD64</strong>
                <span>x86_64 · 8 GB</span>
              </div>
              <span className="environment-status" />
            </button>

            <button
              className={`environment-item ${architecture === "arm64" ? "selected" : ""}`}
              onClick={() => selectArchitecture("arm64")}
            >
              <div className="environment-icon arm64-icon">
                <Cpu size={16} />
              </div>
              <div className="environment-details">
                <strong>Debian ARM64</strong>
                <span>aarch64 · 8 GB</span>
              </div>
              <span className="environment-status" />
            </button>
          </div>

          <div className="sidebar-section files-section">
            <div className="section-heading">
              <span>FILE EXPLORER</span>
              <button className="icon-button tiny" aria-label="File options">
                <MoreHorizontal size={16} />
              </button>
            </div>

            <div className="tree-root">
              <div className="tree-item tree-parent">
                <ChevronDown size={13} />
                <FolderOpen size={15} />
                <span>/ root</span>
              </div>
              <div className="tree-children">
                <div className="tree-item">
                  <Folder size={14} />
                  <span>bin</span>
                </div>
                <div className="tree-item">
                  <Folder size={14} />
                  <span>etc</span>
                </div>
                <div className="tree-item">
                  <Folder size={14} />
                  <span>home</span>
                </div>
                <div className="tree-item">
                  <Folder size={14} />
                  <span>root</span>
                </div>
                <div className="tree-item">
                  <Folder size={14} />
                  <span>usr</span>
                </div>
                <div className="tree-item">
                  <Folder size={14} />
                  <span>var</span>
                </div>
                <div className="tree-item">
                  <File size={14} />
                  <span>etc/hostname</span>
                </div>
              </div>
            </div>
            <div className="explorer-note">Preview only · VM filesystem not mounted</div>
          </div>

          <div className="sidebar-bottom">
            <button className="sidebar-link" onClick={notifyUnavailable}>
              <Settings2 size={16} />
              <span>Settings</span>
            </button>
            <button className="sidebar-link" onClick={notifyUnavailable}>
              <CircleHelp size={16} />
              <span>Documentation</span>
              <ArrowUpRight size={13} className="external-icon" />
            </button>
            <div className="sidebar-storage">
              <div className="storage-label">
                <HardDrive size={14} />
                <span>Local storage</span>
                <span className="storage-value">Not mounted</span>
              </div>
              <div className="storage-track"><span /></div>
            </div>
          </div>
        </aside>

        <section className="main-area">
          {!sidebarOpen && (
            <button className="restore-sidebar icon-button" onClick={() => setSidebarOpen(true)} aria-label="Show sidebar">
              <PanelLeftClose size={17} />
            </button>
          )}

          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" /> LINUX ENVIRONMENT</div>
              <h1>Terminal</h1>
              <p>Access your Debian environment directly from your browser.</p>
            </div>
            <div className="heading-actions">
              <button
                className="secondary-button"
                onClick={() => void emulator.reset()}
                disabled={state === "initializing" || state === "unsupported" || state === "not-installed"}
              >
                <RotateCcw size={15} />
                Reset
              </button>
              <button
                className="secondary-button"
                onClick={() => void emulator.restart()}
                disabled={!isRunning}
              >
                <RefreshCw size={15} />
                Restart
              </button>
              {isRunning || isBusy ? (
                <button className="primary-button" onClick={emulator.stop}>
                  <Square size={14} fill="currentColor" />
                  Stop
                </button>
              ) : (
                <button
                  className="primary-button"
                  onClick={() => void emulator.start()}
                  disabled={!canStart || !terminalReady}
                >
                  <Play size={15} fill="currentColor" />
                  {state === "not-installed" ? "Download & start" : "Start environment"}
                </button>
              )}
            </div>
          </div>

          <div className="environment-card">
            <div className="env-card-main">
              <div className={`large-env-icon ${architecture}`}>
                <Cpu size={23} />
              </div>
              <div className="env-card-info">
                <div className="env-title-row">
                  <h2>{environment.name}</h2>
                  <span className={`stopped-badge state-${state}`}><span /> {stateLabel[state]}</span>
                </div>
                <p>{environment.architecture} · Debian GNU/Linux 13 · Trixie</p>
              </div>
            </div>

            <div className="env-card-divider" />

            <div className="env-stats">
              <div className="env-stat">
                <span>CPU</span>
                <strong>{environment.cpu}</strong>
              </div>
              <div className="env-stat">
                <span>MEMORY</span>
                <strong>{environment.memory}</strong>
              </div>
              <div className="env-stat">
                <span>DISK</span>
                <strong>{environment.disk}</strong>
              </div>
              <div className="env-stat">
                <span>KERNEL</span>
                <strong>{environment.kernel}</strong>
              </div>
            </div>

            <div className="architecture-menu-wrap">
              <button
                className="architecture-button"
                onClick={() => setShowArchitectureMenu(!showArchitectureMenu)}
              >
                <span>{architecture.toUpperCase()}</span>
                <ChevronDown size={14} />
              </button>
              {showArchitectureMenu && (
                <div className="architecture-dropdown">
                  <button onClick={() => selectArchitecture("amd64")}>
                    <Cpu size={15} /> AMD64 <span>x86_64</span>
                  </button>
                  <button onClick={() => selectArchitecture("arm64")}>
                    <Cpu size={15} /> ARM64 <span>aarch64</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {(emulator.install || emulator.errorMessage) && (
            <div className={`install-banner ${emulator.errorMessage ? "error" : ""}`} role="status">
              {emulator.errorMessage ? (
                <span>{emulator.errorMessage}</span>
              ) : (
                <>
                  <span>{emulator.install?.label}</span>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${emulator.install?.percent === null ? "indeterminate" : ""}`}
                      style={{ width: `${emulator.install?.percent ?? 40}%` }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <div className="terminal-panel">
            <div className="terminal-toolbar">
              <div className="terminal-tabs">
                <div className="terminal-tab active">
                  <TerminalIcon size={14} />
                  <span>Terminal</span>
                  <span className="tab-unsaved" />
                </div>
                <button className="new-tab" onClick={notifyUnavailable} aria-label="New terminal">
                  <Plus size={15} />
                </button>
              </div>
              <div className="terminal-tools">
                <span className="terminal-path">/root</span>
                <button className="icon-button small" onClick={clearTerminal} title="Clear terminal">
                  <RefreshCw size={14} />
                </button>
                <button
                  className="icon-button small"
                  onClick={() => setFullscreen(!fullscreen)}
                  title="Toggle fullscreen"
                >
                  {fullscreen ? <X size={15} /> : <Maximize2 size={14} />}
                </button>
                <button className="icon-button small" onClick={notifyUnavailable} title="More options">
                  <MoreHorizontal size={16} />
                </button>
              </div>
            </div>

            <div className={`terminal-content ${fullscreen ? "terminal-fullscreen" : ""}`}>
              <div className="terminal-instance" ref={terminalHost} />
              {!terminalReady && <div className="terminal-loading">Initializing terminal...</div>}
            </div>

            <div className="terminal-footer">
              <div className="terminal-footer-left">
                <span className="footer-status"><span className={`status-dot state-${state}`} /> {emulator.statusText}</span>
                <span className="footer-divider" />
                <span>{environment.architecture}</span>
                <span className="footer-divider" />
                <span>UTF-8</span>
              </div>
              <div className="terminal-footer-right">
                <span>WebTerm Terminal</span>
                <span>Ln 1, Col 1</span>
              </div>
            </div>
          </div>

          <div className="bottom-info">
            <div className="info-card">
              <div className="info-icon cyan"><ShieldCheck size={17} /></div>
              <div>
                <strong>Persistent storage</strong>
                <span>
                  {emulator.storage === null
                    ? "Checking browser storage..."
                    : !emulator.storage.opfsSupported
                      ? "OPFS is not available in this browser."
                      : `${emulator.storage.persisted ? "Persistent" : "Best-effort"} · ${formatBytes(emulator.storage.usage)} of ${formatBytes(emulator.storage.quota)} used`}
                </span>
              </div>
            </div>
            <div className="info-card">
              <div className="info-icon purple"><Zap size={17} /></div>
              <div>
                <strong>Browser-powered</strong>
                <span>QEMU runs locally in a Web Worker.</span>
              </div>
            </div>
            <div className="info-card">
              <div className="info-icon blue"><Cloud size={17} /></div>
              <div>
                <strong>Private workspace</strong>
                <span>Designed for local browser execution.</span>
              </div>
            </div>
          </div>

          <footer className="app-footer">
            <span>WEBTERM <span className="footer-version">0.1.0</span></span>
            <span><Activity size={13} /> {emulator.statusText}</span>
            <span>Made for developers</span>
          </footer>
        </section>
      </div>
    </main>
  );
}
