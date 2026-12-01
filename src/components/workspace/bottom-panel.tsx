"use client";

import {
  ChevronDown,
  CircleX,
  Eraser,
  Globe,
  LoaderCircle,
  Plus,
  RotateCw,
  Sparkles,
  Terminal,
  TriangleAlert,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "@/components/ui/button";
import { MockBadge } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { Problem } from "@/lib/mock/workspace";
import {
  closeTerminalSessionAction,
  createTerminalSessionAction,
  getTerminalSessionTokenAction,
  listTerminalSessionsAction,
  renameTerminalSessionAction,
  syncTerminalFilesystemAction,
} from "@/server/actions/terminal";

import { DevTerminalView, type DevTerminalViewHandle } from "./dev-terminal-view";
import { LivePreview } from "./live-preview";
import { XTermView, type XTermHandle } from "./xterm-view";

export type BottomTab = "terminal" | "preview" | "output" | "problems";
export type { XTermHandle };

export interface ExecutionInfo {
  isObserver?: boolean;
  startedBy?: string;
  entrypoint?: string;
  canStop?: boolean;
}

export interface OutputLine {
  id: number;
  text: string;
  tone?: "muted" | "success" | "warning" | "error" | "accent";
}

export interface TerminalLine {
  id: number;
  kind: "input" | "output" | "system";
  text: string;
}

export interface DiagnosticFix {
  explanation: string;
  label: string;
  apply: () => void;
}

const toneCls: Record<NonNullable<OutputLine["tone"]>, string> = {
  muted: "text-fg-subtle",
  success: "text-success",
  warning: "text-warning",
  error: "text-danger",
  accent: "text-accent",
};

interface ClientDevSession {
  id: string;
  title: string;
  token: string;
  status: "connecting" | "connected" | "disconnected";
}

export function BottomPanel({
  projectId,
  runnerWsUrl,
  tab,
  onTabChange,
  onClose,
  onClearTerminal,
  output,
  onClearOutput,
  problems,
  onOpenProblem,
  getFix,
  running,
  executionInfo,
  onTerminalData,
  onTerminalSignal,
  onTerminalHandleReady,
  onRun,
  onFilesystemSync,
}: {
  projectId?: string;
  runnerWsUrl?: string | null;
  tab: BottomTab;
  onTabChange: (t: BottomTab) => void;
  onClose: () => void;
  onClearTerminal: () => void;
  output: OutputLine[];
  onClearOutput: () => void;
  problems: Problem[];
  onOpenProblem: (p: Problem) => void;
  getFix: (p: Problem) => DiagnosticFix | null;
  running: boolean;
  executionInfo?: ExecutionInfo | null;
  onTerminalData?: (data: string) => void;
  onTerminalSignal?: (signal: "SIGINT") => void;
  onTerminalHandleReady?: (handle: XTermHandle) => void;
  onRun?: () => void;
  onFilesystemSync?: (files: { path: string; content: string }[]) => void;
}) {
  const tabs: { id: BottomTab; label: string; badge?: ReactNode }[] = [
    {
      id: "terminal",
      label: "Terminal",
      badge: running ? (
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          {executionInfo?.isObserver && (
            <span className="rounded bg-line/80 px-1 py-0.2 font-mono text-[9.5px] uppercase tracking-wider text-fg-muted">
              Observing
            </span>
          )}
        </span>
      ) : null,
    },
    {
      id: "preview",
      label: "Preview",
      badge: <Globe className="h-3 w-3 text-fg-subtle" />,
    },
    {
      id: "output",
      label: "Output",
      badge: running ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> : null,
    },
    {
      id: "problems",
      label: "Problems",
      badge:
        problems.length > 0 ? (
          <span className="rounded-full bg-raised px-1.5 font-mono text-[10px] leading-4 text-fg-muted">
            {problems.length}
          </span>
        ) : null,
    },
  ];

  // Dev terminal sessions state
  const [sessions, setSessions] = useState<ClientDevSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>("");
  const [isCreating, setIsCreating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const terminalHandlesRef = useRef<Record<string, DevTerminalViewHandle>>({});

  const isObserver = Boolean(executionInfo?.isObserver);

  // Sync filesystem handler
  const handleSync = useCallback(async () => {
    if (!projectId || isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await syncTerminalFilesystemAction(projectId);
      if (res.ok && res.files) {
        onFilesystemSync?.(res.files);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [projectId, isSyncing, onFilesystemSync]);

  const retryInit = useCallback(() => {
    setIsInitializing(true);
    setInitError(null);
    setReloadTrigger((v) => v + 1);
  }, []);

  // Load or create initial dev terminal session
  useEffect(() => {
    if (!projectId) return;
    let active = true;

    listTerminalSessionsAction(projectId)
      .then(async (res) => {
        if (!active) return;
        if (res.ok && res.sessions && res.sessions.length > 0) {
          const loaded: ClientDevSession[] = [];
          for (const s of res.sessions) {
            const tokRes = await getTerminalSessionTokenAction(projectId, s.sessionId);
            if (tokRes.ok && tokRes.token) {
              loaded.push({
                id: s.sessionId,
                title: s.title || `Terminal ${loaded.length + 1}`,
                token: tokRes.token,
                status: "connecting",
              });
            }
          }
          if (loaded.length > 0 && active) {
            setSessions(loaded);
            setActiveSessionId(loaded[0].id);
            setIsInitializing(false);
            return;
          }
        }

        if (isObserver) {
          if (active) {
            setSessions([]);
            setActiveSessionId(null);
            setIsInitializing(false);
          }
          return;
        }

        const createRes = await createTerminalSessionAction(projectId, "Terminal 1");
        if (!active) return;
        if (createRes.ok && createRes.session && createRes.token) {
          const newSession: ClientDevSession = {
            id: createRes.session.sessionId,
            title: createRes.session.title || "Terminal 1",
            token: createRes.token,
            status: "connecting",
          };
          setSessions([newSession]);
          setActiveSessionId(newSession.id);
          setInitError(null);
        } else {
          setInitError(createRes.error || "Failed to initialize development terminal.");
        }
        setIsInitializing(false);
      })
      .catch((err) => {
        if (!active) return;
        setInitError(err instanceof Error ? err.message : "Failed to initialize development terminal.");
        setIsInitializing(false);
      });

    return () => {
      active = false;
    };
  }, [projectId, isObserver, reloadTrigger]);

  const handleCreateSession = async () => {
    if (!projectId || isCreating) return;
    setIsCreating(true);
    try {
      const nextNum = sessions.length + 1;
      const res = await createTerminalSessionAction(projectId, `Terminal ${nextNum}`);
      if (res.ok && res.session && res.token) {
        const newSession: ClientDevSession = {
          id: res.session.sessionId,
          title: res.session.title || `Terminal ${nextNum}`,
          token: res.token,
          status: "connecting",
        };
        setSessions((prev) => [...prev, newSession]);
        setActiveSessionId(newSession.id);
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    if (!projectId) return;
    const nextSessions = sessions.filter((s) => s.id !== sessionId);
    setSessions(nextSessions);
    if (activeSessionId === sessionId && nextSessions.length > 0) {
      setActiveSessionId(nextSessions[0].id);
    }
    delete terminalHandlesRef.current[sessionId];
    await closeTerminalSessionAction(projectId, sessionId).catch(() => {});
    if (nextSessions.length === 0) {
      handleCreateSession();
    }
  };

  const handleCommitRename = async (sessionId: string) => {
    setEditingId(null);
    const trimmed = editingTitle.trim();
    if (!trimmed || !projectId) return;

    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s)),
    );
    await renameTerminalSessionAction(projectId, sessionId, trimmed).catch(() => {});
  };

  const handleStatusChange = (sessionId: string, status: "connecting" | "connected" | "disconnected") => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, status } : s)),
    );
  };

  const handleClearCurrent = () => {
    if (projectId && activeSessionId && terminalHandlesRef.current[activeSessionId]) {
      terminalHandlesRef.current[activeSessionId].clear();
    } else {
      onClearTerminal();
    }
  };

  return (
    <div className="flex h-full flex-col bg-panel">
      {/* Top panel bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line pl-1.5 pr-1.5">
        <div role="tablist" aria-label="Panel" className="flex h-full items-stretch">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => onTabChange(t.id)}
              className={cn(
                "relative flex items-center gap-1.5 px-3 text-[12.5px] font-medium transition-colors duration-150 focus-visible:outline-offset-[-2px]",
                tab === t.id ? "text-fg" : "text-fg-subtle hover:text-fg-muted",
              )}
            >
              {t.label}
              {t.badge}
              {tab === t.id && <span className="absolute inset-x-3 -bottom-px h-[2px] animate-fade-in bg-accent" />}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {tab !== "problems" && tab !== "preview" && (
            <IconButton
              label={tab === "terminal" ? "Clear terminal" : "Clear output"}
              size="sm"
              tooltipSide="top"
              onClick={tab === "terminal" ? handleClearCurrent : onClearOutput}
            >
              <Eraser className="h-3.5 w-3.5" />
            </IconButton>
          )}
          <IconButton label="Hide panel (⌘J)" size="sm" tooltipSide="top" onClick={onClose}>
            <ChevronDown className="h-4 w-4" />
          </IconButton>
        </div>
      </div>

      {/* Terminal sub-tabs bar when tab === "terminal" and projectId is provided */}
      {tab === "terminal" && projectId && (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-line/60 bg-sunken/40 px-2">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {sessions.map((s) => (
              <div
                key={s.id}
                onClick={() => setActiveSessionId(s.id)}
                className={cn(
                  "group flex items-center gap-1.5 rounded px-2 py-0.5 text-[11.5px] font-mono cursor-pointer transition-colors",
                  activeSessionId === s.id
                    ? "bg-panel text-fg shadow-xs border border-line"
                    : "text-fg-subtle hover:text-fg hover:bg-canvas",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full shrink-0",
                    s.status === "connected"
                      ? "bg-accent"
                      : s.status === "connecting"
                        ? "bg-warning animate-pulse"
                        : "bg-fg-subtle/50",
                  )}
                />
                {editingId === s.id ? (
                  <input
                    type="text"
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onBlur={() => handleCommitRename(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleCommitRename(s.id);
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    className="w-20 bg-transparent text-[11px] outline-hidden px-0.5 py-0 border-b border-accent"
                  />
                ) : (
                  <span
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingId(s.id);
                      setEditingTitle(s.title);
                    }}
                    className="truncate max-w-[120px]"
                    title="Double click to rename"
                  >
                    {s.title}
                  </span>
                )}
                {sessions.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseSession(s.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-fg-subtle hover:text-danger rounded"
                    title="Close terminal"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={handleCreateSession}
              disabled={isCreating}
              className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-fg-subtle hover:text-fg hover:bg-canvas rounded transition-colors"
              title="New Terminal"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center gap-1 text-[11px] text-fg-subtle">
            <button
              type="button"
              onClick={handleSync}
              disabled={isSyncing}
              className="flex items-center gap-1 px-1.5 py-0.5 hover:text-fg rounded transition-colors"
              title="Sync files between container and editor"
            >
              <RotateCw className={cn("h-2.5 w-2.5", isSyncing && "animate-spin")} />
              <span>{isSyncing ? "Syncing..." : "Sync Files"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main panel body */}
      <div className="relative min-h-0 flex-1">
        {/* Terminal area */}
        <div className={cn("h-full w-full", tab !== "terminal" && "hidden")}>
          {projectId ? (
            sessions.length > 0 ? (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className={cn("h-full w-full", activeSessionId !== s.id && "hidden")}
                >
                  <DevTerminalView
                    projectId={projectId}
                    runnerWsUrl={runnerWsUrl}
                    sessionId={s.id}
                    token={s.token}
                    readOnly={!!executionInfo?.isObserver}
                    isActive={activeSessionId === s.id && tab === "terminal"}
                    onStatusChange={(status) => handleStatusChange(s.id, status)}
                    onFilesystemMutated={handleSync}
                    onHandleReady={(handle) => {
                      terminalHandlesRef.current[s.id] = handle;
                      if (activeSessionId === s.id) {
                        onTerminalHandleReady?.(handle);
                      }
                    }}
                  />
                </div>
              ))
            ) : isInitializing ? (
              <div className="flex h-full items-center justify-center text-fg-subtle text-[12px]">
                <LoaderCircle className="h-4 w-4 animate-spin mr-2 text-accent" />
                Initializing dev terminal...
              </div>
            ) : initError ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="rounded-full bg-danger/10 p-2.5 text-danger">
                  <TriangleAlert className="h-5 w-5" />
                </div>
                <div className="max-w-md space-y-1">
                  <p className="text-[13px] font-medium text-fg">Unable to initialize dev terminal</p>
                  <p className="text-[12px] leading-relaxed text-fg-subtle">{initError}</p>
                </div>
                <button
                  type="button"
                  onClick={retryInit}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-3 py-1.5 text-[12px] font-medium text-fg shadow-xs hover:bg-hover transition-colors"
                >
                  <RotateCw className="h-3.5 w-3.5" /> Retry Connection
                </button>
              </div>
            ) : executionInfo?.isObserver ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[12px] text-fg-subtle">
                <Terminal className="h-6 w-6 text-fg-muted/60 mb-1" />
                <p className="font-medium text-fg">Terminal is idle</p>
                <p className="max-w-xs text-fg-subtle text-[11.5px]">
                  Interactive terminal sessions are managed by project Editors and Owners. As a Viewer, you can observe output when a session is active.
                </p>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-[12px] text-fg-subtle">No active terminal sessions.</p>
                <button
                  type="button"
                  onClick={retryInit}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-3 py-1.5 text-[12px] font-medium text-fg shadow-xs hover:bg-hover transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" /> Start Terminal Session
                </button>
              </div>
            )
          ) : (
            <XTermView
              onHandleReady={onTerminalHandleReady}
              onData={onTerminalData}
              onSignal={onTerminalSignal}
              onRunRequest={onRun}
              running={running}
              readOnly={!!executionInfo?.isObserver}
            />
          )}
        </div>

        {tab === "preview" && (
          <LivePreview
            projectId={projectId}
            canWrite={!executionInfo?.isObserver}
          />
        )}
        {tab === "output" && <Output lines={output} running={running} />}
        {tab === "problems" && (
          <Problems problems={problems} onOpen={onOpenProblem} getFix={getFix} />
        )}
      </div>
    </div>
  );
}

function useAutoScroll(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}

function Output({ lines, running }: { lines: OutputLine[]; running: boolean }) {
  const scrollRef = useAutoScroll(lines.length);
  return (
    <div ref={scrollRef} className="h-full overflow-y-auto px-4 py-3 font-mono text-[12.5px] leading-[20px]">
      {lines.length === 0 ? (
        <p className="font-sans text-[12.5px] text-fg-subtle">
          No output yet. Press <span className="text-fg-muted">Run</span> or{" "}
          <span className="text-fg-muted">⌘↵</span> to start a run.
        </p>
      ) : (
        lines.map((l) => (
          <div key={l.id} className={cn("whitespace-pre-wrap", l.tone ? toneCls[l.tone] : "text-fg-muted")}>
            {l.text || " "}
          </div>
        ))
      )}
      {running && <span className="inline-block h-4 w-[7px] translate-y-0.5 animate-blink bg-fg-subtle" />}
    </div>
  );
}

function Problems({
  problems,
  onOpen,
  getFix,
}: {
  problems: Problem[];
  onOpen: (p: Problem) => void;
  getFix: (p: Problem) => DiagnosticFix | null;
}) {
  const [explaining, setExplaining] = useState<string | null>(null);

  if (problems.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-[12.5px] text-fg-subtle">
        No problems detected in the workspace.
      </div>
    );
  }

  return (
    <ul className="h-full overflow-y-auto py-1">
      {problems.map((p) => {
        const key = `${p.file}:${p.line}:${p.code}`;
        const fix = getFix(p);
        const open = explaining === key;
        return (
          <li key={key} className="border-b border-line/60 last:border-0">
            <div className="flex items-start gap-2.5 px-4 py-2 text-[12.5px] transition-colors duration-100 hover:bg-canvas">
              {p.severity === "error" ? (
                <CircleX className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
              ) : (
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              )}
              <button type="button" onClick={() => onOpen(p)} className="min-w-0 flex-1 text-left">
                <span className="text-fg-muted">{p.message}</span>{" "}
                <span className="font-mono text-[11.5px] text-fg-subtle">
                  {p.code} · {p.file.split("/").pop()}:{p.line}:{p.col}
                </span>
              </button>
              {fix && (
                <button
                  type="button"
                  onClick={() => setExplaining(open ? null : key)}
                  aria-expanded={open}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-accent-soft px-2 py-0.5 text-[11.5px] font-medium text-accent ring-1 ring-inset ring-accent-line transition-colors hover:bg-[#e2efe7]"
                >
                  <Sparkles className="h-3 w-3" /> Explain
                </button>
              )}
            </div>
            {open && fix && (
              <div className="mx-4 mb-3 animate-rise rounded-[10px] bg-canvas p-3.5 ring-1 ring-inset ring-line">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-fg">
                    <Sparkles className="h-3.5 w-3.5 text-accent" /> AI-assisted debugging
                  </p>
                  <MockBadge>Sample · AI not connected</MockBadge>
                </div>
                <p className="mt-2 text-[12.5px] leading-5 text-fg-muted">{fix.explanation}</p>
                <button
                  type="button"
                  onClick={() => {
                    fix.apply();
                    setExplaining(null);
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-[6px] bg-accent px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-accent-strong"
                >
                  <Wand2 className="h-3 w-3" /> {fix.label}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
