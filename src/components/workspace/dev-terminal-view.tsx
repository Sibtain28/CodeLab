"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { RotateCw } from "lucide-react";
import { resolveRunnerWsBaseUrl } from "@/lib/runner-ws";

export interface DevTerminalViewHandle {
  clear: () => void;
  focus: () => void;
  fit: () => void;
  write: (data: string) => void;
  writeln: (data: string) => void;
}

interface DevTerminalViewProps {
  projectId: string;
  runnerWsUrl?: string | null;
  sessionId: string;
  token: string;
  readOnly?: boolean;
  isActive: boolean;
  onStatusChange?: (status: "connecting" | "connected" | "disconnected") => void;
  onExit?: (exitCode: number) => void;
  onFilesystemMutated?: () => void;
  onHandleReady?: (handle: DevTerminalViewHandle) => void;
  className?: string;
}

export function DevTerminalView({
  projectId,
  runnerWsUrl,
  sessionId,
  token,
  readOnly = false,
  isActive,
  onStatusChange,
  onExit,
  onFilesystemMutated,
  onHandleReady,
  className = "",
}: DevTerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tokenRef = useRef(token);
  const runnerWsUrlRef = useRef(runnerWsUrl);
  const readOnlyRef = useRef(readOnly);
  const isActiveRef = useRef(isActive);
  const onStatusChangeRef = useRef(onStatusChange);
  const onExitRef = useRef(onExit);
  const onHandleReadyRef = useRef(onHandleReady);
  const onFilesystemMutatedRef = useRef(onFilesystemMutated);

  useEffect(() => {
    tokenRef.current = token;
    runnerWsUrlRef.current = runnerWsUrl;
    readOnlyRef.current = readOnly;
    isActiveRef.current = isActive;
    onStatusChangeRef.current = onStatusChange;
    onExitRef.current = onExit;
    onHandleReadyRef.current = onHandleReady;
    onFilesystemMutatedRef.current = onFilesystemMutated;
  });

  const triggerFilesystemSync = () => {
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      onFilesystemMutatedRef.current?.();
    }, 1500);
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily: "Menlo, Monaco, 'Courier New', monospace",
      fontSize: 12.5,
      lineHeight: 1.45,
      theme: {
        background: "#ffffff",
        foreground: "#20211f",
        cursor: "#26734d",
        cursorAccent: "#ffffff",
        selectionBackground: "rgba(38, 115, 77, 0.18)",
        black: "#20211f",
        red: "#c03d37",
        green: "#26734d",
        yellow: "#945600",
        blue: "#1d67a8",
        magenta: "#7b3fa0",
        cyan: "#0e6b66",
        white: "#e8e8e2",
        brightBlack: "#767971",
        brightRed: "#b8302a",
        brightGreen: "#1f6b43",
        brightYellow: "#7a4600",
        brightBlue: "#15548c",
        brightMagenta: "#672c88",
        brightCyan: "#0a5652",
        brightWhite: "#181916",
      },
      convertEol: true,
      scrollback: 10000,
    });

    let disposed = false;

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    // Use WebGL renderer for exact character-grid alignment (prevents DOM font-width cursor drift)
    try {
      const webglAddon = new WebglAddon();
      webglAddon.onContextLoss(() => {
        webglAddon.dispose();
      });
      term.loadAddon(webglAddon);
    } catch {
      // Fallback to DOM renderer if WebGL is unavailable
    }

    const safeFit = () => {
      if (disposed || !containerRef.current) return;
      if (containerRef.current.clientWidth === 0 || containerRef.current.clientHeight === 0) return;
      try {
        fitAddon.fit();
      } catch {
        // Ignore fit errors when hidden or disposing
      }
    };

    safeFit();

    // Re-fit once web fonts finish loading so xterm character cell width matches rendered glyphs
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (disposed) return;
        safeFit();
        try {
          term.refresh(0, term.rows - 1);
        } catch {}
      });
    }

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    onHandleReadyRef.current?.({
      clear: () => term.clear(),
      focus: () => term.focus(),
      fit: safeFit,
      write: (data: string) => term.write(data),
      writeln: (data: string) => term.writeln(data),
    });

    // Establish WebSocket connection
    const wsBase = resolveRunnerWsBaseUrl(runnerWsUrlRef.current);
    if (!wsBase) {
      setConnectionStatus("disconnected");
      onStatusChangeRef.current?.("disconnected");
      term.writeln(
        "\r\n\x1b[31m[Runner WebSocket URL is not configured in production. Set RUNNER_URL / NEXT_PUBLIC_RUNNER_WS_URL in Vercel.]\x1b[0m",
      );
      return () => {
        disposed = true;
        term.dispose();
        termRef.current = null;
        fitAddonRef.current = null;
      };
    }
    const wsUrl = `${wsBase}/terminal?token=${encodeURIComponent(tokenRef.current)}&sessionId=${encodeURIComponent(sessionId)}`;

    setConnectionStatus("connecting");
    onStatusChangeRef.current?.("connecting");

    const ws = new WebSocket(wsUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      setConnectionStatus("connected");
      onStatusChangeRef.current?.("connected");
      try {
        fitAddon.fit();
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      } catch {}
      if (isActiveRef.current) {
        term.focus();
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "stdout" && msg.data) {
          term.write(msg.data);
        } else if (msg.type === "stderr" && msg.data) {
          term.write(msg.data);
        } else if (msg.type === "exit") {
          term.writeln(`\r\n\x1b[90m[Process exited with code ${msg.exitCode}]\x1b[0m\r\n`);
          setConnectionStatus("disconnected");
          onStatusChangeRef.current?.("disconnected");
          onExitRef.current?.(msg.exitCode ?? 0);
          triggerFilesystemSync();
        } else if (msg.type === "error" && msg.error) {
          term.writeln(`\r\n\x1b[31m[Terminal error: ${msg.error}]\x1b[0m\r\n`);
        }
      } catch {
        // Fallback for raw text
        term.write(event.data);
      }
    };

    ws.onerror = () => {
      setConnectionStatus("disconnected");
      onStatusChangeRef.current?.("disconnected");
      term.writeln(`\r\n\x1b[31m[WebSocket connection error: cannot reach runner service at ${wsBase}]\x1b[0m`);
    };

    ws.onclose = (event) => {
      setConnectionStatus("disconnected");
      onStatusChangeRef.current?.("disconnected");
      if (event.code !== 1000 && event.code !== 1005) {
        term.writeln(`\r\n\x1b[33m[Connection closed (${event.reason || `code ${event.code}`})]\x1b[0m`);
      }
    };

    const dataSub = term.onData((data) => {
      if (readOnlyRef.current) return;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "stdin", data }));
        // If Enter was pressed, schedule filesystem sync
        if (data === "\r" || data === "\n") {
          triggerFilesystemSync();
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      safeFit();
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
      } catch {}
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      disposed = true;
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
      resizeObserver.disconnect();
      dataSub.dispose();
      ws.close();
      socketRef.current = null;
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId, projectId]);

  // Fit & focus when tab becomes active
  useEffect(() => {
    if (isActive && fitAddonRef.current && termRef.current) {
      const timer = setTimeout(() => {
        try {
          fitAddonRef.current?.fit();
          termRef.current?.focus();
          if (socketRef.current?.readyState === WebSocket.OPEN && termRef.current) {
            socketRef.current.send(
              JSON.stringify({
                type: "resize",
                cols: termRef.current.cols,
                rows: termRef.current.rows,
              }),
            );
          }
        } catch {}
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isActive]);

  const handleReconnect = () => {
    if (!termRef.current) return;
    const wsBase = resolveRunnerWsBaseUrl(runnerWsUrlRef.current);
    if (!wsBase) {
      setConnectionStatus("disconnected");
      onStatusChange?.("disconnected");
      termRef.current.writeln(
        "\r\n\x1b[31m[Runner WebSocket URL is not configured in production.]\x1b[0m",
      );
      return;
    }
    const wsUrl = `${wsBase}/terminal?token=${encodeURIComponent(tokenRef.current)}&sessionId=${encodeURIComponent(sessionId)}`;

    setConnectionStatus("connecting");
    onStatusChange?.("connecting");

    const ws = new WebSocket(wsUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      setConnectionStatus("connected");
      onStatusChange?.("connected");
      try {
        fitAddonRef.current?.fit();
        if (termRef.current) {
          ws.send(JSON.stringify({ type: "resize", cols: termRef.current.cols, rows: termRef.current.rows }));
        }
      } catch {}
      termRef.current?.focus();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "stdout" && msg.data) {
          termRef.current?.write(msg.data);
        } else if (msg.type === "stderr" && msg.data) {
          termRef.current?.write(msg.data);
        } else if (msg.type === "exit") {
          termRef.current?.writeln(`\r\n\x1b[90m[Process exited with code ${msg.exitCode}]\x1b[0m\r\n`);
          setConnectionStatus("disconnected");
          onStatusChange?.("disconnected");
          triggerFilesystemSync();
        }
      } catch {
        termRef.current?.write(event.data);
      }
    };

    ws.onclose = () => {
      setConnectionStatus("disconnected");
      onStatusChange?.("disconnected");
    };
  };

  return (
    <div className={`relative h-full w-full overflow-hidden bg-panel ${className}`}>
      {connectionStatus === "disconnected" && (
        <div className="absolute right-3 top-2 z-10 flex items-center gap-1.5 rounded bg-sunken/80 px-2 py-1 text-[11px] text-fg-muted backdrop-blur-xs">
          <span>Disconnected</span>
          <button
            type="button"
            onClick={handleReconnect}
            className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
          >
            <RotateCw className="h-2.5 w-2.5" /> Reconnect
          </button>
        </div>
      )}
      <div
        ref={containerRef}
        className="h-full w-full p-2.5"
        onClick={() => termRef.current?.focus()}
      />
    </div>
  );
}
