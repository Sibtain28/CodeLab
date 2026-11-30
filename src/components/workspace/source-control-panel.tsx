"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitFork,
  Globe,
  LoaderCircle,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Modal, ModalActions, inputClasses } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { ConnectGitHubModal, GitHubIcon } from "@/components/dashboard/github-dialogs";
import {
  abortMergeAction,
  commitAction,
  createBranchAction,
  deleteBranchAction,
  fetchRemoteAction,
  getCommitDetailsAction,
  getCommitHistoryAction,
  getFileDiffAction,
  getGitRemoteStatusAction,
  getGitStatusAction,
  getMergeConflictsAction,
  initGitRepoAction,
  listBranchesAction,
  pullRemoteAction,
  pushRemoteAction,
  resolveConflictAction,
  restoreFileAction,
  setRemoteOriginAction,
  stageAllAction,
  stageFilesAction,
  switchBranchAction,
  syncRemoteAction,
  unstageAllAction,
  unstageFilesAction,
} from "@/server/actions/git";
import type { GitCommitItem, GitFileStatus, GitRemoteStatus, GitStatusResult, MergeConflictDetail } from "@/server/git";
import { FileIcon } from "./file-icon";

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
  const [remoteStatus, setRemoteStatus] = useState<GitRemoteStatus | null>(null);
  const [conflicts, setConflicts] = useState<MergeConflictDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");

  // Branch switcher state
  const [branches, setBranches] = useState<string[]>([]);
  const [showBranchDropdown, setShowBranchDropdown] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [creatingBranch, setCreatingBranch] = useState(false);

  // Modals state
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [publishRemoteUrl, setPublishRemoteUrl] = useState("");
  const [publishing, setPublishing] = useState(false);

  // Commit history state
  const [commits, setCommits] = useState<GitCommitItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [commitDetails, setCommitDetails] = useState<
    Record<string, { path: string; status: "modified" | "added" | "deleted" }[]>
  >({});

  const commitTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Fetch status and remote info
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

      // Refresh remote status
      const remRes = await getGitRemoteStatusAction(projectId);
      if (remRes.ok && remRes.status) {
        setRemoteStatus(remRes.status);
        if (remRes.status.inMergeConflict) {
          const confRes = await getMergeConflictsAction(projectId);
          if (confRes.ok) setConflicts(confRes.conflicts);
        } else {
          setConflicts([]);
        }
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
    setInfoMessage(null);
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

  // Remote operations: Fetch, Pull, Push, Sync
  const handleFetch = async () => {
    if (!projectId || readOnly || actionLoading) return;
    setActionLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await fetchRemoteAction(projectId);
      if (res.ok) {
        setInfoMessage("Fetched latest changes from remote.");
        await refreshStatus();
      } else {
        setError(res.error || "Failed to fetch from remote.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handlePull = async () => {
    if (!projectId || readOnly || actionLoading) return;
    setActionLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await pullRemoteAction(projectId);
      if (res.ok) {
        setInfoMessage("Successfully pulled changes from remote.");
        await refreshStatus();
        onBranchSwitched?.();
      } else if (res.conflict) {
        setError("Merge conflicts detected during pull. Please resolve conflicts below.");
        await refreshStatus();
      } else {
        setError(res.error || "Failed to pull from remote.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handlePush = async () => {
    if (!projectId || readOnly || actionLoading) return;
    setActionLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await pushRemoteAction(projectId);
      if (res.ok) {
        setInfoMessage("Successfully pushed commits to remote.");
        await refreshStatus();
      } else {
        setError(res.error || "Failed to push to remote.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleSync = async () => {
    if (!projectId || readOnly || actionLoading) return;
    setActionLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await syncRemoteAction(projectId);
      if (res.ok) {
        setInfoMessage("Synchronized with remote successfully.");
        await refreshStatus();
        onBranchSwitched?.();
      } else if (res.conflict) {
        setError("Merge conflicts detected during sync. Please resolve conflicts below.");
        await refreshStatus();
      } else {
        setError(res.error || "Failed to sync with remote.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Conflict Resolution
  const handleResolveConflict = async (filePath: string, resolution: "current" | "incoming") => {
    if (!projectId || readOnly || actionLoading) return;
    setActionLoading(true);
    setError(null);
    try {
      const res = await resolveConflictAction({
        projectId,
        filePath,
        resolution,
      });
      if (res.ok) {
        await refreshStatus();
        onBranchSwitched?.();
      } else {
        setError(res.error || "Failed to resolve conflict.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleAbortMerge = async () => {
    if (!projectId || readOnly || actionLoading) return;
    if (!window.confirm("Abort the current merge? All merge conflict resolutions will be discarded.")) {
      return;
    }
    setActionLoading(true);
    setError(null);
    try {
      const res = await abortMergeAction(projectId);
      if (res.ok) {
        setInfoMessage("Merge aborted.");
        await refreshStatus();
        onBranchSwitched?.();
      } else {
        setError(res.error || "Failed to abort merge.");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Publish / Link Remote Origin
  const handlePublishRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !publishRemoteUrl.trim() || publishing) return;
    setPublishing(true);
    setError(null);
    try {
      const res = await setRemoteOriginAction(projectId, publishRemoteUrl.trim());
      if (res.ok) {
        setShowPublishModal(false);
        setPublishRemoteUrl("");
        await refreshStatus();
        // Attempt initial push
        await handlePush();
      } else {
        setError(res.error || "Failed to set remote repository.");
      }
    } finally {
      setPublishing(false);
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

  // Checkout remote branch as local tracking branch
  const handleCheckoutRemoteBranch = async (remoteBranchName: string) => {
    const localName = remoteBranchName.replace(/^origin\//, "");
    await handleSwitchBranch(localName);
  };

  // Create branch
  const handleCreateBranch = async () => {
    if (!projectId || readOnly || !newBranchName.trim()) return;
    setActionLoading(true);
    setError(null);
    try {
      const res = await createBranchAction({ projectId, branchName: newBranchName.trim() });
      if (res.ok) {
        const created = newBranchName.trim();
        setNewBranchName("");
        setCreatingBranch(false);
        await handleSwitchBranch(created);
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
    if (!window.confirm(`Delete branch "${branchName}"?`)) return;

    setActionLoading(true);
    setError(null);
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

  // Toggle commit expand
  const handleToggleExpandCommit = async (hash: string) => {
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
          Initialize a Git repository to track file changes, connect to GitHub, and collaborate with version control.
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
      {/* Top Header */}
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

      {/* Branch selector & Remote status */}
      <div className="px-3 py-2 border-b border-border/40 bg-muted/20 flex flex-col gap-2 shrink-0">
        {/* Branch dropdown */}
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
                  Local Branches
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

                {/* Remote Branches */}
                {remoteStatus?.remoteBranches && remoteStatus.remoteBranches.length > 0 && (
                  <>
                    <div className="border-t border-border mt-1 pt-1 px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase flex items-center gap-1">
                      <Globe className="h-3 w-3 text-muted-foreground" /> Remote Branches
                    </div>
                    {remoteStatus.remoteBranches.map((rb) => (
                      <div
                        key={rb}
                        onClick={() => handleCheckoutRemoteBranch(rb)}
                        className="flex items-center justify-between px-2 py-1 rounded text-[11px] cursor-pointer hover:bg-accent hover:text-accent-foreground text-muted-foreground"
                        title={`Checkout ${rb}`}
                      >
                        <span className="truncate font-mono">{rb}</span>
                      </div>
                    ))}
                  </>
                )}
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

        {/* Remote Origin & Sync Controls */}
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-background border border-border/60 text-[11px]">
          {remoteStatus?.hasRemote ? (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <GitHubIcon className="h-3.5 w-3.5 text-foreground shrink-0" />
                {remoteStatus.remoteRepo ? (
                  <a
                    href={`https://github.com/${remoteStatus.remoteRepo}`}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate font-mono text-[11px] font-medium text-foreground hover:underline flex items-center gap-1"
                    title={remoteStatus.remoteUrl}
                  >
                    <span className="truncate">{remoteStatus.remoteRepo}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
                  </a>
                ) : (
                  <span className="truncate font-mono text-[11px] text-foreground">{remoteStatus.remoteUrl}</span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0 ml-2">
                {/* Ahead / Behind count */}
                {(remoteStatus.ahead > 0 || remoteStatus.behind > 0) && (
                  <span className="flex items-center gap-1 text-[10px] font-mono px-1 py-0.5 rounded bg-muted/60 text-muted-foreground mr-1">
                    {remoteStatus.ahead > 0 && <span title={`${remoteStatus.ahead} commits ahead to push`}>↑{remoteStatus.ahead}</span>}
                    {remoteStatus.behind > 0 && <span title={`${remoteStatus.behind} commits behind to pull`}>↓{remoteStatus.behind}</span>}
                  </span>
                )}

                {/* Sync action */}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleSync}
                    disabled={actionLoading}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                    title="Sync (Pull then Push)"
                  >
                    <RotateCw className={cn("h-3 w-3", actionLoading && "animate-spin")} />
                    <span>Sync</span>
                  </button>
                )}

                {/* Fetch */}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleFetch}
                    disabled={actionLoading}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                    title="Fetch latest from remote"
                  >
                    <RefreshCw className={cn("h-3 w-3", actionLoading && "animate-spin")} />
                  </button>
                )}

                {/* Pull */}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handlePull}
                    disabled={actionLoading}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                    title="Pull latest changes"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                )}

                {/* Push */}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handlePush}
                    disabled={actionLoading}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                    title="Push commits to GitHub"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-1.5 text-muted-foreground text-[11px]">
                <GitHubIcon className="h-3.5 w-3.5 shrink-0" />
                <span>No remote repository</span>
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setShowPublishModal(true)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  <Plus className="h-3 w-3" />
                  <span>Connect GitHub</span>
                </button>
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

      {/* Notifications: Info & Error */}
      {infoMessage && (
        <div className="mx-3 mt-2 p-2 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[11px] flex items-center justify-between">
          <span>{infoMessage}</span>
          <button type="button" onClick={() => setInfoMessage(null)} className="p-0.5 hover:opacity-75">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {error && (
        <div className="mx-3 mt-2 p-2 rounded bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] flex items-center justify-between">
          <span className="truncate pr-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="p-0.5 hover:opacity-75 shrink-0">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Active Merge Conflict Banner & Resolution UI */}
      {remoteStatus?.inMergeConflict && (
        <div className="m-3 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11.5px] text-amber-600 dark:text-amber-400 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <TriangleAlert className="h-4 w-4 shrink-0 text-amber-500" />
              <span>Merge Conflicts ({conflicts.length})</span>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={handleAbortMerge}
                disabled={actionLoading}
                className="text-[10.5px] text-rose-500 hover:underline font-medium"
              >
                Abort Merge
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground leading-4">
            Resolve conflicts below or edit in the code editor, then commit to complete the merge.
          </p>

          <div className="mt-2 space-y-1.5">
            {conflicts.map((c) => (
              <div key={c.path} className="p-2 rounded bg-background border border-amber-500/20 text-foreground">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-medium truncate">{c.path}</span>
                  <span className="text-[10px] text-amber-500 font-semibold">{c.conflictCount} conflict(s)</span>
                </div>
                {!readOnly && (
                  <div className="flex items-center gap-1.5 mt-2">
                    <button
                      type="button"
                      onClick={() => handleResolveConflict(c.path, "current")}
                      disabled={actionLoading}
                      className="flex-1 py-1 px-1.5 rounded text-[10.5px] font-medium bg-muted hover:bg-muted/80 text-foreground border border-border"
                      title="Keep current local branch changes"
                    >
                      Accept Current (Ours)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolveConflict(c.path, "incoming")}
                      disabled={actionLoading}
                      className="flex-1 py-1 px-1.5 rounded text-[10.5px] font-medium bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20"
                      title="Accept incoming remote changes"
                    >
                      Accept Incoming (Theirs)
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Tab Views */}
      {activeTab === "changes" ? (
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
          {/* Commit Message Box */}
          {!readOnly && (
            <div className="p-2 rounded border border-border/60 bg-muted/15 space-y-2">
              <textarea
                ref={commitTextareaRef}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="Message (Cmd+Enter to commit)"
                className="w-full h-14 p-1.5 rounded bg-background border border-border/80 text-foreground text-xs resize-none focus:outline-none focus:ring-1 focus:ring-primary"
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleCommit();
                  }
                }}
              />
              <Button
                size="sm"
                variant="primary"
                className="w-full h-7 text-xs font-medium"
                disabled={actionLoading || !commitMessage.trim() || !status || status.staged.length === 0}
                onClick={handleCommit}
              >
                {actionLoading ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
                ) : (
                  <GitCommit className="h-3.5 w-3.5 mr-1.5" />
                )}
                Commit {status && status.staged.length > 0 ? `(${status.staged.length})` : ""}
              </Button>
            </div>
          )}

          {/* Staged Changes Accordion */}
          {status && status.staged.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">
                <span>Staged Changes ({status.staged.length})</span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleUnstageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5 rounded"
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
                    actionIcon={<Minus className="h-3 w-3" />}
                    actionTooltip="Unstage change"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Working Tree Changes Accordion */}
          {status && status.unstaged.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">
                <span>Changes ({status.unstaged.length})</span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleStageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5 rounded"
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
                    actionIcon={<Plus className="h-3 w-3" />}
                    actionTooltip="Stage change"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Untracked Files Accordion */}
          {status && status.untracked.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">
                <span>Untracked Files ({status.untracked.length})</span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={handleStageAll}
                    disabled={actionLoading}
                    className="hover:text-foreground p-0.5 rounded"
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
                    actionIcon={<Plus className="h-3 w-3" />}
                    actionTooltip="Stage untracked file"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Clean working tree message */}
          {status && status.clean && (
            <div className="py-8 text-center text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Working tree clean</p>
              <p className="mt-1 text-[11px]">No local changes detected.</p>
            </div>
          )}
        </div>
      ) : (
        /* History View */
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-2">
          {historyLoading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin mx-auto mb-2 text-primary" />
              Loading commit history...
            </div>
          ) : commits.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              No commit history found on this branch.
            </div>
          ) : (
            commits.map((commit) => {
              const isExpanded = expandedCommit === commit.hash;
              const details = commitDetails[commit.hash];

              return (
                <div
                  key={commit.hash}
                  className="rounded border border-border/60 bg-muted/15 overflow-hidden text-xs"
                >
                  <div
                    onClick={() => handleToggleExpandCommit(commit.hash)}
                    className="p-2 cursor-pointer hover:bg-muted/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="font-semibold text-foreground line-clamp-2">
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

      {/* Publish / Link Remote Modal */}
      <Modal
        open={showPublishModal}
        onClose={() => setShowPublishModal(false)}
        title="Connect to GitHub Repository"
        description="Link your project to a GitHub repository to push code, pull updates, and sync branches."
      >
        <form onSubmit={handlePublishRemote} className="space-y-4 pt-1">
          <Field label="GitHub Repository URL" htmlFor="publishRemoteUrl">
            <input
              id="publishRemoteUrl"
              type="text"
              placeholder="https://github.com/username/repository.git"
              value={publishRemoteUrl}
              onChange={(e) => setPublishRemoteUrl(e.target.value)}
              className={inputClasses}
              autoFocus
            />
          </Field>

          <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
            <span>Need to connect your GitHub account token?</span>
            <button
              type="button"
              onClick={() => {
                setShowPublishModal(false);
                setShowConnectModal(true);
              }}
              className="text-primary font-medium hover:underline"
            >
              Configure Token
            </button>
          </div>

          <ModalActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowPublishModal(false)}
              disabled={publishing}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={publishing || !publishRemoteUrl.trim()}
            >
              {publishing ? (
                <>
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  Linking...
                </>
              ) : (
                "Link & Push to Remote"
              )}
            </Button>
          </ModalActions>
        </form>
      </Modal>

      {/* Connect GitHub PAT Modal */}
      <ConnectGitHubModal
        open={showConnectModal}
        onClose={() => setShowConnectModal(false)}
        onConnected={refreshStatus}
      />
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
