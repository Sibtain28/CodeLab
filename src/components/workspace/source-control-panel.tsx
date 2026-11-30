"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  GitBranch,
  GitCommit,
  GitFork,
  History,
  LoaderCircle,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { FileIcon } from "./file-icon";
import {
  commitAction,
  createBranchAction,
  deleteBranchAction,
  getCommitDetailsAction,
  getCommitHistoryAction,
  getFileDiffAction,
  getGitStatusAction,
  initGitRepoAction,
  listBranchesAction,
  restoreFileAction,
  stageAllAction,
  stageFilesAction,
  switchBranchAction,
  unstageAllAction,
  unstageFilesAction,
} from "@/server/actions/git";
import type { GitCommitItem, GitFileStatus, GitStatusResult } from "@/server/git";

export interface SourceControlPanelProps {
  projectId?: string;
  readOnly?: boolean;
  onOpenDiff: (diff: {
    path: string;
    staged?: boolean;
    commitHash?: string;
    original: string;
    modified: string;
  }) => void;
  onFileRestored?: (path: string, content: string) => void;
  onBranchSwitched?: () => void;
}

export function SourceControlPanel({
  projectId,
  readOnly = false,
  onOpenDiff,
  onFileRestored,
  onBranchSwitched,
}: SourceControlPanelProps) {
  const [activeTab, setActiveTab] = useState<"changes" | "history">("changes");
  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");

  // Branch switcher state
  const [branches, setBranches] = useState<string[]>([]);
  const [showBranchDropdown, setShowBranchDropdown] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [creatingBranch, setCreatingBranch] = useState(false);

  // Commit history state
  const [commits, setCommits] = useState<GitCommitItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [commitDetails, setCommitDetails] = useState<
    Record<string, { path: string; status: "modified" | "added" | "deleted" }[]>
  >({});

  const commitTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Fetch status
  const refreshStatus = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getGitStatusAction(projectId);
      if (res.ok && res.status) {
        setStatus(res.status);
      } else {
        setError(res.error || "Failed to fetch Git status.");
      }

      // Also refresh branches
      const branchRes = await listBranchesAction(projectId);
      if (branchRes.ok && branchRes.branches) {
        setBranches(branchRes.branches);
      }
    } catch {
      setError("An error occurred while loading Git status.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // Initial fetch
  useEffect(() => {
    let mounted = true;
    const timer = setTimeout(() => {
      if (mounted) refreshStatus();
    }, 0);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [refreshStatus]);

  // Fetch history when history tab opens
  const fetchHistory = useCallback(async () => {
    if (!projectId) return;
    setHistoryLoading(true);
    try {
      const res = await getCommitHistoryAction({ projectId, limit: 30 });
      if (res.ok && res.commits) {
        setCommits(res.commits);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (activeTab === "history") {
      let mounted = true;
      const timer = setTimeout(() => {
        if (mounted) fetchHistory();
      }, 0);
      return () => {
        mounted = false;
        clearTimeout(timer);
      };
    }
  }, [activeTab, fetchHistory]);

  // Initialize repo
  const handleInitRepo = async () => {
    if (!projectId || readOnly) return;
    setActionLoading(true);
    setError(null);
    try {
      const res = await initGitRepoAction(projectId);
      if (res.ok) {
        await refreshStatus();
      } else {
        setError(res.error || "Failed to initialize repository.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Stage single file
  const handleStageFile = async (path: string) => {
    if (!projectId || readOnly) return;
    setActionLoading(true);
    try {
      const res = await stageFilesAction({ projectId, paths: [path] });
      if (!res.ok) setError(res.error || "Failed to stage file.");
      await refreshStatus();
    } finally {
      setActionLoading(false);
    }
  };

  // Unstage single file
  const handleUnstageFile = async (path: string) => {
    if (!projectId || readOnly) return;
    setActionLoading(true);
    try {
      const res = await unstageFilesAction({ projectId, paths: [path] });
      if (!res.ok) setError(res.error || "Failed to unstage file.");
      await refreshStatus();
    } finally {
      setActionLoading(false);
    }
  };

  // Stage all
  const handleStageAll = async () => {
    if (!projectId || readOnly) return;
    setActionLoading(true);
    try {
      const res = await stageAllAction(projectId);
      if (!res.ok) setError(res.error || "Failed to stage all.");
      await refreshStatus();
    } finally {
      setActionLoading(false);
    }
  };

  // Unstage all
  const handleUnstageAll = async () => {
    if (!projectId || readOnly) return;
    setActionLoading(true);
    try {
      const res = await unstageAllAction(projectId);
      if (!res.ok) setError(res.error || "Failed to unstage all.");
      await refreshStatus();
    } finally {
      setActionLoading(false);
    }
  };

  // Commit
  const handleCommit = async () => {
    if (!projectId || readOnly || actionLoading) return;
    const msg = commitMessage.trim();
    if (!msg) {
      setError("Please enter a commit message.");
      return;
    }
    if (!status || status.staged.length === 0) {
      setError("No changes staged to commit.");
      return;
    }

    setActionLoading(true);
    setError(null);
    try {
      const res = await commitAction({ projectId, message: msg });
      if (res.ok) {
        setCommitMessage("");
        await refreshStatus();
        if (activeTab === "history") fetchHistory();
      } else {
        setError(res.error || "Commit failed.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Open diff for file
  const handleOpenFileDiff = async (file: GitFileStatus) => {
    if (!projectId) return;
    setActionLoading(true);
    try {
      const res = await getFileDiffAction({
        projectId,
        path: file.path,
        staged: file.staged,
      });
      if (res.ok && res.diff) {
        onOpenDiff({
          path: file.path,
          staged: file.staged,
          original: res.diff.original,
          modified: res.diff.modified,
        });
      } else {
        setError(res.error || "Failed to calculate file diff.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Open diff for historical commit
  const handleOpenCommitFileDiff = async (commitHash: string, filePath: string) => {
    if (!projectId) return;
    setActionLoading(true);
    try {
      const res = await getFileDiffAction({
        projectId,
        path: filePath,
        commitHash,
      });
      if (res.ok && res.diff) {
        onOpenDiff({
          path: filePath,
          commitHash,
          original: res.diff.original,
          modified: res.diff.modified,
        });
      } else {
        setError(res.error || "Failed to calculate commit diff.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Restore file from commit
  const handleRestoreFile = async (commitHash: string, filePath: string) => {
    if (!projectId || readOnly) return;
    if (
      !window.confirm(
        `Restore "${filePath}" to version at commit ${commitHash.slice(0, 7)}? Uncommitted changes will be overwritten.`,
      )
    ) {
      return;
    }

    setActionLoading(true);
    setError(null);
    try {
      const res = await restoreFileAction({
        projectId,
        filePath,
        commitHash,
      });
      if (res.ok && res.restored) {
        onFileRestored?.(filePath, res.restored.content);
        await refreshStatus();
      } else {
        setError(res.error || "Failed to restore file.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Switch branch
  const handleSwitchBranch = async (branchName: string) => {
    if (!projectId || readOnly) return;
    if (status && !status.clean) {
      setError("Cannot switch branch: working tree has uncommitted changes.");
      return;
    }

    setActionLoading(true);
    setError(null);
    try {
      const res = await switchBranchAction({ projectId, branchName });
      if (res.ok) {
        setShowBranchDropdown(false);
        await refreshStatus();
        onBranchSwitched?.();
      } else {
        setError(res.error || "Failed to switch branch.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Create branch
  const handleCreateBranch = async () => {
    if (!projectId || readOnly) return;
    const name = newBranchName.trim();
    if (!name) return;

    setActionLoading(true);
    setError(null);
    try {
      const res = await createBranchAction({ projectId, branchName: name });
      if (res.ok) {
        setNewBranchName("");
        setCreatingBranch(false);
        await handleSwitchBranch(name);
      } else {
        setError(res.error || "Failed to create branch.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Delete branch
  const handleDeleteBranch = async (branchName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!projectId || readOnly) return;
    if (!window.confirm(`Delete local branch "${branchName}"?`)) return;

    setActionLoading(true);
    try {
      const res = await deleteBranchAction({ projectId, branchName });
      if (res.ok) {
        await refreshStatus();
      } else {
        setError(res.error || "Failed to delete branch.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Toggle commit expand in history
  const handleToggleCommit = async (hash: string) => {
    if (expandedCommit === hash) {
      setExpandedCommit(null);
      return;
    }
    setExpandedCommit(hash);
    if (!commitDetails[hash] && projectId) {
      try {
        const res = await getCommitDetailsAction({ projectId, commitHash: hash });
        if (res.ok && res.details) {
          setCommitDetails((prev) => ({ ...prev, [hash]: res.details!.files }));
        }
      } catch {
        // ignore
      }
    }
  };

  if (!projectId) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-4 text-center text-xs text-muted-foreground">
        <GitBranch className="h-8 w-8 mb-2 opacity-40" />
        <p className="font-medium text-foreground">Source Control</p>
        <p className="mt-1">Git integration is available in persistent workspaces.</p>
      </div>
    );
  }

  // Not initialized view
  if (status && !status.initialized) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 text-center text-xs text-muted-foreground">
        <GitFork className="h-10 w-10 mb-3 text-muted-foreground/60" />
        <p className="font-semibold text-sm text-foreground">No Git Repository</p>
        <p className="mt-1.5 max-w-[220px] text-muted-foreground">
          Initialize a Git repository to track file changes, create branches, and maintain version history.
        </p>
        {!readOnly && (
          <Button
            size="sm"
            disabled={actionLoading}
            onClick={handleInitRepo}
            className="mt-4 gap-1.5 text-xs h-8"
          >
            {actionLoading ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Initialize Repository
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background select-none text-xs">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border/50 shrink-0">
        <div className="flex items-center gap-1.5 font-medium text-foreground tracking-wide uppercase text-[11px]">
          <span>Source Control</span>
          {status && status.totalChanges > 0 && (
            <span className="rounded-full bg-primary/15 px-1.5 py-0.2 text-[10px] font-semibold text-primary">
              {status.totalChanges}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
            onClick={refreshStatus}
            disabled={loading || actionLoading}
            title="Refresh Git status"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Branch selector & Tab header */}
      <div className="px-3 py-1.5 border-b border-border/40 bg-muted/20 flex flex-col gap-2 shrink-0">
        {/* Branch row */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowBranchDropdown(!showBranchDropdown)}
            className="flex items-center justify-between w-full px-2 py-1 rounded bg-background border border-border/60 hover:bg-muted/50 text-foreground transition-colors font-mono text-[11px]"
          >
            <div className="flex items-center gap-1.5 truncate">
              <GitBranch className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="truncate">{status?.branch || "main"}</span>
            </div>
            <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0 ml-1" />
          </button>

          {/* Branch Dropdown Popover */}
          {showBranchDropdown && (
            <div className="absolute top-full left-0 right-0 mt-1 z-50 rounded-md border border-border bg-popover p-1 shadow-md">
              <div className="max-h-48 overflow-y-auto space-y-0.5">
                <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase">
                  Branches
                </div>
                {branches.map((b) => (
                  <div
                    key={b}
                    onClick={() => handleSwitchBranch(b)}
                    className={cn(
                      "flex items-center justify-between px-2 py-1 rounded text-[11px] cursor-pointer hover:bg-accent hover:text-accent-foreground",
                      b === status?.branch && "font-semibold text-primary",
                    )}
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      {b === status?.branch && <Check className="h-3 w-3 text-primary shrink-0" />}
                      <span className="truncate">{b}</span>
                    </div>
                    {b !== status?.branch && !readOnly && (
                      <button
                        type="button"
                        onClick={(e) => handleDeleteBranch(b, e)}
                        className="text-muted-foreground hover:text-rose-400 p-0.5"
                        title="Delete branch"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {!readOnly && (
                <div className="border-t border-border mt-1 pt-1">
                  {creatingBranch ? (
                    <div className="flex items-center gap-1 p-1">
                      <input
                        type="text"
                        value={newBranchName}
                        onChange={(e) => setNewBranchName(e.target.value)}
                        placeholder="new-branch-name"
                        className="h-6 flex-1 rounded bg-background px-1.5 text-[11px] border border-border focus:outline-none focus:ring-1 focus:ring-primary font-mono"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleCreateBranch();
                          if (e.key === "Escape") setCreatingBranch(false);
                        }}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-[10px]"
                        onClick={handleCreateBranch}
                      >
                        Create
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1 text-[10px]"
                        onClick={() => setCreatingBranch(false)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreatingBranch(true)}
                      className="flex items-center gap-1 w-full px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded"
                    >
                      <Plus className="h-3 w-3" />
                      <span>New Branch...</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tab Switcher: Changes vs History */}
        <div className="flex border border-border/60 rounded p-0.5 bg-background">
          <button
            type="button"
            onClick={() => setActiveTab("changes")}
            className={cn(
              "flex-1 py-0.5 rounded text-[11px] font-medium text-center transition-colors",
              activeTab === "changes"
                ? "bg-muted text-foreground font-semibold shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Changes
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className={cn(
              "flex-1 py-0.5 rounded text-[11px] font-medium text-center transition-colors",
              activeTab === "history"
                ? "bg-muted text-foreground font-semibold shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            History
          </button>
        </div>
      </div>

      {/* Error alert banner */}
      {error && (
        <div className="px-3 py-1.5 bg-rose-500/10 border-b border-rose-500/20 text-rose-400 text-[11px] flex items-center justify-between shrink-0">
          <span className="truncate">{error}</span>
          <button type="button" onClick={() => setError(null)} className="ml-2 hover:text-rose-300">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === "changes" ? (
        <div className="flex-1 overflow-y-auto p-2 space-y-3">
          {/* Commit Message Box */}
          {!readOnly && (
            <div className="space-y-1.5">
              <textarea
                ref={commitTextareaRef}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleCommit();
                  }
                }}
                placeholder="Commit message (Cmd+Enter to commit)"
                rows={2}
                className="w-full resize-none rounded border border-border/80 bg-background p-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <Button
                size="sm"
                className="w-full h-7 text-xs font-medium"
                disabled={actionLoading || !commitMessage.trim() || !status?.staged.length}
                onClick={handleCommit}
              >
                {actionLoading ? (
                  <LoaderCircle className="h-3 w-3 animate-spin mr-1" />
                ) : (
                  <GitCommit className="h-3 w-3 mr-1" />
                )}
                Commit ({status?.staged.length || 0})
              </Button>
            </div>
          )}

          {/* Clean State */}
          {status && status.clean && (
            <div className="py-8 text-center text-muted-foreground">
              <Check className="h-6 w-6 mx-auto mb-1 text-emerald-400/80" />
              <p className="font-medium text-foreground">Working tree clean</p>
              <p className="text-[11px] mt-0.5">No changes to commit</p>
            </div>
          )}

          {/* Section: Staged Changes */}
          {status && status.staged.length > 0 && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                <div className="flex items-center gap-1">
                  <span>Staged Changes</span>
                  <span className="rounded-full bg-emerald-500/15 px-1 text-emerald-400 font-mono text-[9px]">
                    {status.staged.length}
                  </span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleUnstageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5"
                    title="Unstage all changes"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {status.staged.map((file) => (
                  <FileItemRow
                    key={file.path}
                    file={file}
                    readOnly={readOnly}
                    onOpenDiff={() => handleOpenFileDiff(file)}
                    onAction={() => handleUnstageFile(file.path)}
                    actionIcon={<Minus className="h-3 w-3 text-amber-400" />}
                    actionTooltip="Unstage change"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Section: Changes (Modified/Deleted unstaged) */}
          {status && status.unstaged.length > 0 && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                <div className="flex items-center gap-1">
                  <span>Changes</span>
                  <span className="rounded-full bg-amber-500/15 px-1 text-amber-400 font-mono text-[9px]">
                    {status.unstaged.length}
                  </span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleStageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5"
                    title="Stage all changes"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {status.unstaged.map((file) => (
                  <FileItemRow
                    key={file.path}
                    file={file}
                    readOnly={readOnly}
                    onOpenDiff={() => handleOpenFileDiff(file)}
                    onAction={() => handleStageFile(file.path)}
                    actionIcon={<Plus className="h-3 w-3 text-emerald-400" />}
                    actionTooltip="Stage change"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Section: Untracked */}
          {status && status.untracked.length > 0 && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                <div className="flex items-center gap-1">
                  <span>Untracked</span>
                  <span className="rounded-full bg-sky-500/15 px-1 text-sky-400 font-mono text-[9px]">
                    {status.untracked.length}
                  </span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleStageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5"
                    title="Stage all untracked files"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {status.untracked.map((file) => (
                  <FileItemRow
                    key={file.path}
                    file={file}
                    readOnly={readOnly}
                    onOpenDiff={() => handleOpenFileDiff(file)}
                    onAction={() => handleStageFile(file.path)}
                    actionIcon={<Plus className="h-3 w-3 text-emerald-400" />}
                    actionTooltip="Stage file"
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* History Tab */
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {historyLoading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin mr-1.5" />
              <span>Loading commits...</span>
            </div>
          ) : commits.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              <History className="h-6 w-6 mx-auto mb-1 opacity-50" />
              <p>No commits yet</p>
            </div>
          ) : (
            commits.map((commit) => {
              const isExpanded = expandedCommit === commit.hash;
              const details = commitDetails[commit.hash];
              return (
                <div
                  key={commit.hash}
                  className="rounded border border-border/40 bg-background/50 hover:bg-muted/30 transition-colors"
                >
                  {/* Commit row */}
                  <div
                    onClick={() => handleToggleCommit(commit.hash)}
                    className="p-2 cursor-pointer select-none"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-foreground truncate text-[11px]">
                        {commit.message}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground bg-muted px-1 rounded shrink-0">
                        {commit.shortHash}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-1">
                      <span className="truncate">{commit.author}</span>
                      <span>{new Date(commit.date).toLocaleDateString()}</span>
                    </div>
                  </div>

                  {/* Expanded changed files */}
                  {isExpanded && (
                    <div className="border-t border-border/40 p-1.5 bg-muted/15 space-y-1">
                      <div className="text-[10px] font-semibold text-muted-foreground uppercase px-1">
                        Changed Files
                      </div>
                      {!details ? (
                        <div className="py-2 text-center text-[10px] text-muted-foreground">
                          Loading files...
                        </div>
                      ) : details.length === 0 ? (
                        <div className="py-1 text-center text-[10px] text-muted-foreground">
                          No files changed
                        </div>
                      ) : (
                        details.map((f) => (
                          <div
                            key={f.path}
                            className="group flex items-center justify-between px-1.5 py-1 rounded hover:bg-muted/50 cursor-pointer"
                            onClick={() => handleOpenCommitFileDiff(commit.hash, f.path)}
                          >
                            <div className="flex items-center gap-1.5 truncate">
                              <FileIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate text-[11px]">{f.path}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <span
                                className={cn(
                                  "font-mono text-[9px] font-bold px-1 rounded",
                                  f.status === "added" && "text-emerald-400 bg-emerald-500/10",
                                  f.status === "modified" && "text-amber-400 bg-amber-500/10",
                                  f.status === "deleted" && "text-rose-400 bg-rose-500/10",
                                )}
                              >
                                {f.status === "added" ? "A" : f.status === "modified" ? "M" : "D"}
                              </span>
                              {!readOnly && f.status !== "deleted" && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRestoreFile(commit.hash, f.path);
                                  }}
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground hover:text-foreground"
                                  title={`Restore "${f.path}" to this commit`}
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function FileItemRow({
  file,
  readOnly,
  onOpenDiff,
  onAction,
  actionIcon,
  actionTooltip,
}: {
  file: GitFileStatus;
  readOnly: boolean;
  onOpenDiff: () => void;
  onAction: () => void;
  actionIcon: React.ReactNode;
  actionTooltip: string;
}) {
  const statusBadge = () => {
    switch (file.status) {
      case "added":
        return <span className="font-mono text-[9px] font-bold text-emerald-400">A</span>;
      case "modified":
        return <span className="font-mono text-[9px] font-bold text-amber-400">M</span>;
      case "deleted":
        return <span className="font-mono text-[9px] font-bold text-rose-400">D</span>;
      case "untracked":
        return <span className="font-mono text-[9px] font-bold text-sky-400">U</span>;
    }
  };

  return (
    <div
      onClick={onOpenDiff}
      className="group flex items-center justify-between px-2 py-1 rounded hover:bg-muted/60 cursor-pointer transition-colors"
    >
      <div className="flex items-center gap-1.5 truncate min-w-0 pr-1">
        <FileIcon path={file.path} className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate text-foreground text-[11px] font-mono">{file.path}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {statusBadge()}
        {!readOnly && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction();
            }}
            className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-opacity"
            title={actionTooltip}
          >
            {actionIcon}
          </button>
        )}
      </div>
    </div>
  );
}
