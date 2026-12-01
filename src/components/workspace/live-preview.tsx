"use client";

import {
  ExternalLink,
  Globe,
  LoaderCircle,
  Maximize2,
  Monitor,
  Play,
  RotateCw,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { DevServerInfo, DevServerStatus } from "../../../runner/types";
import {
  getDevServerStatusAction,
  restartDevServerAction,
  startDevServerAction,
  stopDevServerAction,
} from "@/server/actions/preview";

type ViewportMode = "responsive" | "desktop" | "tablet" | "mobile";

export function LivePreview({
  projectId,
  canWrite = true,
  className,
  onClose,
}: {
  projectId?: string;
  canWrite?: boolean;
  className?: string;
  onClose?: () => void;
}) {
  const [server, setServer] = useState<DevServerInfo | null>(null);
  const [loading, setLoading] = useState(!!projectId);
  const [actionLoading, setActionLoading] = useState(false);
  const [customCommand, setCustomCommand] = useState("");
  const [editingCommand, setEditingCommand] = useState(false);

  // Address bar & navigation state
  const [currentPath, setCurrentPath] = useState("/");
  const [inputPath, setInputPath] = useState("/");
  const [selectedPort, setSelectedPort] = useState(3001);
  const [viewport, setViewport] = useState<ViewportMode>("responsive");
  const [showLogs, setShowLogs] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);
  const lastStatusRef = useRef<DevServerStatus | null>(null);
  const customCommandRef = useRef(customCommand);
  useEffect(() => {
    customCommandRef.current = customCommand;
  }, [customCommand]);

  useEffect(() => {
    if (!projectId) return;

    let active = true;
    getDevServerStatusAction(projectId).then((res) => {
      if (!active) return;
      if (res.ok && res.server) {
        setServer(res.server);
        setSelectedPort((prev) => (res.server!.status === "running" ? res.server!.port : prev));
        if (!customCommandRef.current && res.server.command) {
          setCustomCommand(res.server.command);
        }
        lastStatusRef.current = res.server.status;
      }
      setLoading(false);
    });

    const timer = setInterval(() => {
      if (!active) return;
      getDevServerStatusAction(projectId).then((res) => {
        if (!active) return;
        if (res.ok && res.server) {
          setServer(res.server);
          setSelectedPort((prev) => (res.server!.status === "running" ? res.server!.port : prev));
          if (lastStatusRef.current !== "running" && res.server.status === "running") {
            setRefreshKey((k) => k + 1);
          }
          lastStatusRef.current = res.server.status;
        }
      });
    }, 2500);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projectId]);

  // Auto-scroll logs drawer to bottom when logs update
  useEffect(() => {
    if (showLogs && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [showLogs, server?.logs?.length]);

  // Listen to navigation events posted from inside the iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "codelab-preview-navigate") {
        const newPath = event.data.path || "/";
        setCurrentPath(newPath);
        setInputPath(newPath);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  // Server Controls
  const handleStart = async () => {
    if (!projectId || !canWrite || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await startDevServerAction(projectId, {
        command: customCommand.trim() || undefined,
        port: selectedPort,
      });
      if (res.ok && res.server) {
        setServer(res.server);
        setSelectedPort(res.server.port);
        lastStatusRef.current = res.server.status;
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleStop = async () => {
    if (!projectId || !canWrite || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await stopDevServerAction(projectId);
      if (res.ok && res.server) {
        setServer(res.server);
        lastStatusRef.current = res.server.status;
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleRestart = async () => {
    if (!projectId || !canWrite || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await restartDevServerAction(projectId, {
        command: customCommand.trim() || undefined,
        port: selectedPort,
      });
      if (res.ok && res.server) {
        setServer(res.server);
        setSelectedPort(res.server.port);
        lastStatusRef.current = res.server.status;
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let target = inputPath.trim();
    if (!target.startsWith("/")) {
      target = "/" + target;
    }
    setCurrentPath(target);
    setRefreshKey((k) => k + 1);
  };

  const handleReload = () => {
    setRefreshKey((k) => k + 1);
  };

  const activePort = server?.status === "running" ? server.port : selectedPort;
  const previewUrl = projectId ? `/api/preview/${projectId}/${activePort}${currentPath}` : "";
  const availablePorts = Array.from(
    new Set([
      3001,
      5173,
      8000,
      8080,
      5000,
      4200,
      ...(server?.detectedPorts ?? []).filter((p) => p !== 3000),
      selectedPort,
    ]),
  ).filter((p) => p !== 3000);

  return (
    <div className={cn("flex h-full w-full flex-col overflow-hidden bg-canvas text-fg", className)}>
      {/* Top Navigation & Controls Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-3 text-[12px]">
        {/* Left: Server state & Start/Stop/Restart */}
        <div className="flex items-center gap-1.5">
          {server?.status === "running" ? (
            <>
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Port {server.port}
              </span>
              {canWrite && (
                <>
                  <button
                    type="button"
                    onClick={handleRestart}
                    disabled={actionLoading}
                    className="flex items-center gap-1 rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg transition-colors"
                    title="Restart development server"
                  >
                    <RotateCw className={cn("h-3.5 w-3.5", actionLoading && "animate-spin")} />
                  </button>
                  <button
                    type="button"
                    onClick={handleStop}
                    disabled={actionLoading}
                    className="flex items-center gap-1 rounded p-1 text-danger/80 hover:bg-danger/10 hover:text-danger transition-colors"
                    title="Stop development server"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>
                </>
              )}
            </>
          ) : server?.status === "starting" ? (
            <span className="flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <LoaderCircle className="h-3 w-3 animate-spin" />
              Starting...
            </span>
          ) : server?.status === "error" ? (
            <>
              <span className="flex items-center gap-1.5 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                <TriangleAlert className="h-3 w-3" />
                Error
              </span>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleRestart}
                  disabled={actionLoading}
                  className="flex items-center gap-1 rounded bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20 transition-colors"
                >
                  <RotateCw className={cn("h-3 w-3", actionLoading && "animate-spin")} />
                  Retry
                </button>
              )}
            </>
          ) : (
            <>
              <span className="flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-fg-subtle">
                <span className="h-1.5 w-1.5 rounded-full bg-fg-faint" />
                Stopped
              </span>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleStart}
                  disabled={actionLoading}
                  className="flex items-center gap-1 rounded bg-emerald-600/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 hover:bg-emerald-600/25 dark:text-emerald-400 transition-colors"
                  title="Start development server"
                >
                  <Play className={cn("h-3 w-3 fill-current", actionLoading && "animate-spin")} />
                  Start
                </button>
              )}
            </>
          )}

          <span className="mx-1 h-3.5 w-px bg-line" />

          {/* Refresh iframe button */}
          <button
            type="button"
            onClick={handleReload}
            className="rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg transition-colors"
            title="Refresh preview (reload page)"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          {/* Port switcher */}
          <select
            aria-label="Preview port"
            value={selectedPort}
            onChange={(e) => {
              const nextPort = Number(e.target.value);
              setSelectedPort(nextPort);
              setRefreshKey((k) => k + 1);
            }}
            className="h-6 rounded border border-line bg-canvas px-1.5 font-mono text-[11px] text-fg-muted outline-none hover:border-line-strong focus:border-accent"
            title="Select preview port"
          >
            {availablePorts.map((p) => (
              <option key={p} value={p}>
                :{p}
              </option>
            ))}
          </select>
        </div>

        {/* Center: Interactive Address Bar */}
        <form onSubmit={handleNavigateSubmit} className="flex flex-1 max-w-md items-center">
          <div className="flex w-full items-center rounded-md border border-line bg-canvas px-2.5 py-1 text-[11.5px] transition-colors focus-within:border-accent">
            <Globe className="mr-1.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" />
            <span className="shrink-0 font-mono text-[11px] text-fg-subtle">localhost:{activePort}</span>
            <input
              type="text"
              value={inputPath}
              onChange={(e) => setInputPath(e.target.value)}
              placeholder="/"
              className="ml-0.5 w-full bg-transparent font-mono text-[11px] text-fg outline-none placeholder:text-fg-faint"
            />
          </div>
        </form>

        {/* Right: Viewport selector, open external, logs toggle */}
        <div className="flex items-center gap-1">
          {/* Viewport switch buttons */}
          <div className="hidden sm:flex items-center rounded border border-line/60 bg-canvas/60 p-0.5">
            <button
              type="button"
              onClick={() => setViewport("responsive")}
              className={cn(
                "rounded p-1 text-fg-subtle hover:text-fg transition-colors",
                viewport === "responsive" && "bg-raised text-fg font-medium",
              )}
              title="Responsive Viewport"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              className={cn(
                "rounded p-1 text-fg-subtle hover:text-fg transition-colors",
                viewport === "desktop" && "bg-raised text-fg font-medium",
              )}
              title="Desktop View (1280px)"
            >
              <Monitor className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("tablet")}
              className={cn(
                "rounded p-1 text-fg-subtle hover:text-fg transition-colors",
                viewport === "tablet" && "bg-raised text-fg font-medium",
              )}
              title="Tablet View (768px)"
            >
              <Tablet className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              className={cn(
                "rounded p-1 text-fg-subtle hover:text-fg transition-colors",
                viewport === "mobile" && "bg-raised text-fg font-medium",
              )}
              title="Mobile View (375px)"
            >
              <Smartphone className="h-3 w-3" />
            </button>
          </div>

          {/* Open in external tab */}
          {server?.status === "running" && (
            <a
              href={previewUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg transition-colors"
              title="Open website in new browser window"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          {/* Server logs drawer toggle */}
          <button
            type="button"
            onClick={() => setShowLogs((s) => !s)}
            className={cn(
              "flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-fg-subtle hover:bg-hover hover:text-fg transition-colors",
              showLogs && "bg-raised text-accent",
            )}
            title="Toggle server logs output"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Logs</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg transition-colors"
              title="Close preview"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Preview Container Area */}
      <div className="relative flex-1 overflow-hidden bg-[#18181b]/5 flex items-center justify-center p-2">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 text-fg-subtle">
            <LoaderCircle className="h-5 w-5 animate-spin text-accent" />
            <span className="text-[12.5px]">Connecting to project development environment...</span>
          </div>
        ) : server?.status === "stopped" ? (
          /* Stopped State */
          <div className="flex flex-col items-center justify-center max-w-md text-center p-6 rounded-lg border border-line bg-panel shadow-sm">
            <div className="rounded-full bg-emerald-500/10 p-3 text-emerald-500 mb-3">
              <Globe className="h-6 w-6" />
            </div>
            <h3 className="text-[14px] font-semibold text-fg">Live Website Preview</h3>
            <p className="mt-1 text-[12px] text-fg-subtle leading-relaxed">
              Start the development server to run your project and view real-time changes inside CodeLab.
            </p>

            <div className="mt-4 w-full rounded border border-line/70 bg-canvas p-2.5 text-left text-[11.5px]">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-fg-subtle font-medium">Start Command:</span>
                {canWrite && !editingCommand && (
                  <button
                    type="button"
                    onClick={() => setEditingCommand(true)}
                    className="text-[11px] text-accent hover:underline"
                  >
                    Change
                  </button>
                )}
              </div>
              {editingCommand ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customCommand}
                    onChange={(e) => setCustomCommand(e.target.value)}
                    placeholder="npm run dev"
                    className="w-full rounded border border-line bg-panel px-2 py-1 font-mono text-[11.5px] text-fg outline-none focus:border-accent"
                  />
                  <Button size="xs" variant="secondary" onClick={() => setEditingCommand(false)}>
                    Done
                  </Button>
                </div>
              ) : (
                <code className="block font-mono text-[12px] text-fg font-medium">
                  {customCommand || server?.command || "npm run dev"}
                </code>
              )}
            </div>

            {canWrite && (
              <Button
                variant="primary"
                size="sm"
                className="mt-4 w-full"
                onClick={handleStart}
                disabled={actionLoading}
              >
                {actionLoading ? (
                  <>
                    <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Starting Server...
                  </>
                ) : (
                  <>
                    <Play className="mr-1.5 h-3.5 w-3.5 fill-current" />
                    Start Development Server
                  </>
                )}
              </Button>
            )}
          </div>
        ) : server?.status === "starting" ? (
          /* Starting State */
          <div className="flex flex-col items-center justify-center max-w-sm text-center p-6 rounded-lg border border-line bg-panel shadow-sm">
            <LoaderCircle className="h-6 w-6 animate-spin text-accent mb-3" />
            <h3 className="text-[14px] font-semibold text-fg">Starting Development Server</h3>
            <p className="mt-1 text-[12px] text-fg-subtle">
              Running <code className="font-mono text-accent">{server.command}</code>... Waiting for port {server.port}{" "}
              to respond.
            </p>
            <p className="mt-2 text-[11px] text-fg-faint">
              The preview will automatically reload as soon as the server is ready.
            </p>
          </div>
        ) : server?.status === "error" ? (
          /* Error State */
          <div className="flex flex-col items-center justify-center max-w-lg text-center p-6 rounded-lg border border-danger/30 bg-danger/5 shadow-sm">
            <TriangleAlert className="h-6 w-6 text-danger mb-2" />
            <h3 className="text-[14px] font-semibold text-danger">Server Stopped with Error</h3>
            <p className="mt-1 text-[12px] text-fg-subtle">{server.error || "The development server exited unexpectedly."}</p>

            {server.logs.length > 0 && (
              <div className="mt-3 w-full max-h-48 overflow-y-auto rounded bg-zinc-950 p-3 text-left font-mono text-[11px] text-zinc-300">
                {server.logs.slice(-8).map((l, i) => (
                  <div key={i} className="whitespace-pre-wrap leading-relaxed">
                    {l}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setShowLogs(true)}>
                View Full Logs
              </Button>
              {canWrite && (
                <Button size="sm" variant="primary" onClick={handleRestart} disabled={actionLoading}>
                  <RotateCw className={cn("mr-1.5 h-3.5 w-3.5", actionLoading && "animate-spin")} />
                  Restart Server
                </Button>
              )}
            </div>
          </div>
        ) : (
          /* Running State: Active Iframe */
          <div
            className={cn(
              "h-full transition-all duration-200 flex flex-col items-center justify-center",
              viewport === "responsive" && "w-full",
              viewport === "desktop" && "w-full max-w-[1280px] rounded-md shadow-2xl border border-line",
              viewport === "tablet" && "w-[768px] rounded-md shadow-2xl border border-line",
              viewport === "mobile" && "w-[375px] rounded-md shadow-2xl border border-line",
            )}
          >
            <iframe
              key={refreshKey}
              ref={iframeRef}
              src={previewUrl}
              title="CodeLab Live Website Preview"
              className="h-full w-full border-0 bg-white dark:bg-zinc-950"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            />
          </div>
        )}

        {/* Slide-Up Server Logs Drawer */}
        {showLogs && (
          <div className="absolute inset-x-0 bottom-0 z-20 flex h-60 flex-col border-t border-line bg-zinc-950 text-zinc-200 shadow-2xl animate-rise">
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-3 text-[11px]">
              <span className="font-mono font-medium text-zinc-400 flex items-center gap-1.5">
                <Terminal className="h-3 w-3 text-accent" />
                Server Logs ({server?.command || "dev"})
              </span>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                className="rounded p-0.5 text-zinc-400 hover:text-zinc-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
              {server?.logs && server.logs.length > 0 ? (
                server.logs.map((log, index) => (
                  <div key={index} className="whitespace-pre-wrap hover:bg-zinc-900/40">
                    {log}
                  </div>
                ))
              ) : (
                <div className="text-zinc-500">No output logs recorded yet.</div>
              )}
              <div ref={logsEndRef} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
