"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ExternalLink,
  Globe,
  LoaderCircle,
  Lock,
  RefreshCw,
  Search,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Modal, ModalActions, inputClasses } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { LANGUAGES, type Language } from "@/lib/projects";
import {
  connectGitHubAction,
  disconnectGitHubAction,
  getGitHubStatusAction,
  importGitHubRepositoryAction,
  listGitHubRepositoriesAction,
} from "@/server/actions/github";
import { signInWithGitHubAction } from "@/server/actions/auth";
import type { GitHubConnectionStatus, GitHubRepository } from "@/server/github";

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className ?? "h-4 w-4"}
    >
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

export function ImportGitHubDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import from GitHub"
      description="Clone and connect a repository from your GitHub account into a new CodeLab workspace."
    >
      <ImportGitHubDialogContent onClose={onClose} />
    </Modal>
  );
}

function ImportGitHubDialogContent({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"browse" | "url">("browse");
  const [status, setStatus] = useState<GitHubConnectionStatus | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [tokenInput, setTokenInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Repositories state (browse mode)
  const [repos, setRepos] = useState<GitHubRepository[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepository | null>(null);
  const [projectName, setProjectName] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState<Language>("TypeScript");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // URL import mode state
  const [urlInput, setUrlInput] = useState("");
  const [urlProjectName, setUrlProjectName] = useState("");
  const [urlLanguage, setUrlLanguage] = useState<Language>("TypeScript");
  const [urlVisibility, setUrlVisibility] = useState<"public" | "private">("public");
  const [urlImporting, setUrlImporting] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const fetchRepos = async () => {
    setReposLoading(true);
    try {
      const res = await listGitHubRepositoriesAction();
      if (res.ok && res.repositories) {
        setRepos(res.repositories);
      }
    } finally {
      setReposLoading(false);
    }
  };

  const fetchStatusAndRepos = async () => {
    setStatusLoading(true);
    setConnectError(null);
    try {
      const res = await getGitHubStatusAction();
      if (res.ok && res.status) {
        setStatus(res.status);
        if (res.oauthConfigured !== undefined) {
          setOauthConfigured(res.oauthConfigured);
        }
        if (res.status.connected) {
          fetchRepos();
        }
      }
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    getGitHubStatusAction().then((res) => {
      if (!active) return;
      if (res.ok && res.status) {
        setStatus(res.status);
        if (res.oauthConfigured !== undefined) {
          setOauthConfigured(res.oauthConfigured);
        }
        if (res.status.connected) {
          setReposLoading(true);
          listGitHubRepositoriesAction().then((repoRes) => {
            if (!active) return;
            if (repoRes.ok && repoRes.repositories) {
              setRepos(repoRes.repositories);
            }
            setReposLoading(false);
          });
        }
      }
      setStatusLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleOAuthConnect = async () => {
    if (oauthConnecting) return;
    setOauthConnecting(true);
    setConnectError(null);
    try {
      const res = await signInWithGitHubAction("/onboarding/github");
      if (res.ok && res.url) {
        window.location.href = res.url;
      } else {
        setConnectError(res.error || "GitHub OAuth is not configured or unavailable.");
      }
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Failed to initiate GitHub sign-in.");
    } finally {
      setOauthConnecting(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim() || connecting) return;
    setConnecting(true);
    setConnectError(null);

    try {
      const res = await connectGitHubAction(tokenInput.trim());
      if (res.ok) {
        setTokenInput("");
        await fetchStatusAndRepos();
      } else {
        setConnectError(res.error || "Failed to connect GitHub.");
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setStatusLoading(true);
    try {
      await disconnectGitHubAction();
      setStatus({ connected: false });
      setRepos([]);
      setSelectedRepo(null);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleSelectRepo = (repo: GitHubRepository) => {
    setSelectedRepo(repo);
    setProjectName(repo.name);

    // Auto-detect language
    if (repo.language) {
      const l = repo.language.toLowerCase();
      if (l.includes("py")) setSelectedLanguage("Python");
      else if (l.includes("go")) setSelectedLanguage("Go");
      else if (l.includes("rust")) setSelectedLanguage("Rust");
      else if (l.includes("script")) setSelectedLanguage("JavaScript");
      else setSelectedLanguage("TypeScript");
    }
  };

  const handleUrlChange = (value: string) => {
    setUrlInput(value);
    setUrlError(null);
    const trimmed = value.trim();
    // Parse repo name from URL e.g. https://github.com/vercel/next.js or vercel/next.js
    const match = trimmed.match(/(?:github\.com\/)?([^/]+)\/([^/#?]+?)(?:\.git)?$/i);
    if (match && match[2]) {
      const name = match[2];
      setUrlProjectName(name);
    }
  };

  const handleImport = async () => {
    if (!selectedRepo || importing) return;
    setImporting(true);
    setImportError(null);

    try {
      const res = await importGitHubRepositoryAction({
        cloneUrl: selectedRepo.cloneUrl,
        repoFullName: selectedRepo.fullName,
        projectName: projectName.trim() || selectedRepo.name,
        description: selectedRepo.description || undefined,
        language: selectedLanguage,
        visibility: selectedRepo.isPrivate ? "private" : "public",
      });

      if (res.ok && res.projectId) {
        onClose();
        router.push(`/workspace/${res.projectId}`);
      } else {
        setImportError(res.error || "Failed to import repository.");
      }
    } finally {
      setImporting(false);
    }
  };

  const handleUrlImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = urlInput.trim();
    if (!rawUrl || urlImporting) return;

    let normalizedUrl = rawUrl;
    let repoFullName = "";

    if (/^https?:\/\//i.test(rawUrl)) {
      normalizedUrl = rawUrl.endsWith(".git") ? rawUrl : `${rawUrl}.git`;
      const match = rawUrl.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
      repoFullName = match ? `${match[1]}/${match[2].replace(/\.git$/, "")}` : "imported-repo";
    } else if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(rawUrl)) {
      repoFullName = rawUrl;
      normalizedUrl = `https://github.com/${rawUrl}.git`;
    } else {
      setUrlError("Please enter a valid GitHub URL (e.g. https://github.com/owner/repo) or owner/repo.");
      return;
    }

    setUrlImporting(true);
    setUrlError(null);

    try {
      const pName = urlProjectName.trim() || repoFullName.split("/").pop() || "imported-project";
      const res = await importGitHubRepositoryAction({
        cloneUrl: normalizedUrl,
        repoFullName,
        projectName: pName,
        language: urlLanguage,
        visibility: urlVisibility,
      });

      if (res.ok && res.projectId) {
        onClose();
        router.push(`/workspace/${res.projectId}`);
      } else {
        setUrlError(res.error || "Failed to clone repository.");
      }
    } finally {
      setUrlImporting(false);
    }
  };

  const filteredRepos = repos.filter(
    (r) =>
      r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.fullName.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="space-y-4 pt-1">
      {/* Navigation tabs */}
      <div className="flex border-b border-line gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("browse")}
          className={cn(
            "pb-2 text-[12.5px] font-medium border-b-2 -mb-px transition-colors",
            activeTab === "browse"
              ? "border-accent text-accent font-semibold"
              : "border-transparent text-fg-subtle hover:text-fg",
          )}
        >
          Your Repositories {status?.connected && repos.length > 0 && `(${repos.length})`}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("url")}
          className={cn(
            "pb-2 text-[12.5px] font-medium border-b-2 -mb-px transition-colors",
            activeTab === "url"
              ? "border-accent text-accent font-semibold"
              : "border-transparent text-fg-subtle hover:text-fg",
          )}
        >
          Import by URL (Public/Private)
        </button>
      </div>

      {activeTab === "url" ? (
        /* Direct URL Import Tab */
        <form onSubmit={handleUrlImport} className="space-y-3.5">
          <div className="rounded-lg border border-line bg-canvas p-3 text-[12px] leading-5 text-fg-muted">
            <p className="font-medium text-fg mb-1 flex items-center gap-1.5">
              <Globe className="h-4 w-4 text-accent" /> Clone Any Repository
            </p>
            <p>
              Paste any GitHub repository URL to import it directly into a new CodeLab workspace. Public
              repositories clone instantly with no sign-in required.
            </p>
          </div>

          <Field
            label="GitHub Repository URL or owner/repo"
            htmlFor="github-url-input"
            error={urlError || undefined}
            hint="Example: https://github.com/facebook/react or vercel/next.js"
          >
            <input
              id="github-url-input"
              type="text"
              placeholder="https://github.com/owner/repository"
              value={urlInput}
              onChange={(e) => handleUrlChange(e.target.value)}
              className={inputClasses}
              disabled={urlImporting}
              autoFocus
            />
          </Field>

          <Field label="Project Name in CodeLab" htmlFor="github-url-project-name">
            <input
              id="github-url-project-name"
              type="text"
              placeholder="e.g. my-cool-project"
              value={urlProjectName}
              onChange={(e) => setUrlProjectName(e.target.value)}
              className={inputClasses}
              disabled={urlImporting}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Primary Language" htmlFor="github-url-language">
              <select
                id="github-url-language"
                value={urlLanguage}
                onChange={(e) => setUrlLanguage(e.target.value as Language)}
                className={inputClasses}
                disabled={urlImporting}
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Visibility" htmlFor="github-url-visibility">
              <select
                id="github-url-visibility"
                value={urlVisibility}
                onChange={(e) => setUrlVisibility(e.target.value as "public" | "private")}
                className={inputClasses}
                disabled={urlImporting}
              >
                <option value="private">Private (Only you)</option>
                <option value="public">Public</option>
              </select>
            </Field>
          </div>

          <ModalActions>
            <Button type="button" variant="secondary" onClick={onClose} disabled={urlImporting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={urlImporting || !urlInput.trim()}>
              {urlImporting ? (
                <>
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  Cloning & Importing...
                </>
              ) : (
                "Import Repository"
              )}
            </Button>
          </ModalActions>
        </form>
      ) : statusLoading ? (
        <div className="flex items-center justify-center py-12 text-fg-subtle text-[12.5px]">
          <LoaderCircle className="h-4 w-4 animate-spin mr-2 text-accent" />
          Checking GitHub connection...
        </div>
      ) : !status?.connected ? (
        /* Connect Form */
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-canvas p-3.5 text-[12px] leading-5 text-fg-muted">
            <p className="font-medium text-fg mb-1 flex items-center gap-1.5">
              <GitHubIcon className="h-4 w-4" /> Connect your GitHub Account
            </p>
            <p>
              Connect your account to view your repositories, clone private projects, and sync commits directly
              from CodeLab.
            </p>
          </div>

          {oauthConfigured && (
            <div className="space-y-2">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="w-full flex items-center justify-center gap-2 border border-line bg-panel hover:bg-hover text-fg font-medium shadow-xs"
                disabled={oauthConnecting}
                onClick={handleOAuthConnect}
              >
                {oauthConnecting ? (
                  <LoaderCircle className="h-4 w-4 animate-spin mr-1.5" />
                ) : (
                  <GitHubIcon className="h-4 w-4 text-fg" />
                )}
                <span>Continue with GitHub</span>
              </Button>
              <div className="relative my-2 flex items-center justify-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-line" />
                </div>
                <div className="relative bg-panel px-3 font-mono text-[10px] uppercase tracking-wider text-fg-subtle">
                  or connect with Personal Access Token
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleConnect} className="space-y-3.5">
            <Field
              label="Personal Access Token"
              htmlFor="github-token-input"
              error={connectError || undefined}
              hint={
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo,read:user&description=CodeLab%20IDE"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                >
                  Create Personal Access Token on GitHub (repo, read:user scopes) <ExternalLink className="h-3 w-3" />
                </a>
              }
            >
              <input
                id="github-token-input"
                type="password"
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxx or github_pat_..."
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                className={inputClasses}
                disabled={connecting}
                autoFocus={!oauthConfigured}
              />
            </Field>

            <ModalActions>
              <Button type="button" variant="secondary" onClick={onClose} disabled={connecting}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={connecting || !tokenInput.trim()}>
                {connecting ? (
                  <>
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    Connecting...
                  </>
                ) : (
                  "Connect with Token"
                )}
              </Button>
            </ModalActions>
          </form>
        </div>
      ) : (
          /* Connected: Repository List & Import Form */
          <div className="space-y-4">
            {/* User chip */}
            <div className="flex items-center justify-between rounded-md border border-line bg-canvas px-3 py-2 text-[12px]">
              <div className="flex items-center gap-2">
                {status.avatarUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={status.avatarUrl}
                    alt={status.username || "GitHub"}
                    className="h-5 w-5 rounded-full border border-line"
                  />
                )}
                <span className="font-medium text-fg">@{status.username}</span>
                <span className="rounded bg-accent/10 px-1.5 py-0.2 font-mono text-[10px] text-accent">Connected</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchRepos}
                  disabled={reposLoading}
                  className="text-fg-subtle hover:text-fg transition-colors"
                  title="Refresh repositories"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", reposLoading && "animate-spin")} />
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="flex items-center gap-1 text-[11px] text-danger/80 hover:text-danger hover:underline"
                >
                  <Unlink className="h-3 w-3" /> Disconnect
                </button>
              </div>
            </div>

            {!selectedRepo ? (
              /* Repositories Search & List */
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-fg-subtle" />
                  <input
                    type="text"
                    placeholder="Search your repositories..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className={cn(inputClasses, "pl-8 text-[12px]")}
                    autoFocus
                  />
                </div>

                <div className="max-h-60 overflow-y-auto rounded-md border border-line divide-y divide-line/60">
                  {reposLoading ? (
                    <div className="py-8 text-center text-fg-subtle text-[12px]">
                      <LoaderCircle className="h-4 w-4 animate-spin mx-auto mb-2 text-accent" />
                      Loading repositories...
                    </div>
                  ) : filteredRepos.length === 0 ? (
                    <div className="py-8 text-center text-fg-subtle text-[12px]">
                      No repositories found matching &ldquo;{searchQuery}&rdquo;.
                    </div>
                  ) : (
                    filteredRepos.map((r) => (
                      <div
                        key={r.id}
                        onClick={() => handleSelectRepo(r)}
                        className="group flex cursor-pointer items-center justify-between p-2.5 hover:bg-raised transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {r.isPrivate ? (
                              <Lock className="h-3 w-3 text-fg-subtle shrink-0" />
                            ) : (
                              <Globe className="h-3 w-3 text-fg-subtle shrink-0" />
                            )}
                            <span className="font-medium text-[12.5px] text-fg truncate">{r.name}</span>
                            {r.language && (
                              <span className="ml-1 rounded bg-raised px-1 py-0.2 font-mono text-[9.5px] text-fg-muted">
                                {r.language}
                              </span>
                            )}
                          </div>
                          {r.description && (
                            <p className="truncate text-[11px] text-fg-subtle mt-0.5">{r.description}</p>
                          )}
                        </div>
                        <Button size="sm" variant="secondary" className="shrink-0 ml-3 text-[11px] h-6 px-2">
                          Select
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              /* Selected Repository Configuration */
              <div className="space-y-3.5 rounded-lg border border-accent/30 bg-accent-soft/20 p-3.5">
                <div className="flex items-center justify-between border-b border-line/60 pb-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-accent font-medium">Selected Repository</p>
                    <p className="font-mono text-[13px] font-semibold text-fg truncate">{selectedRepo.fullName}</p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedRepo(null)} className="text-[11px]">
                    Change
                  </Button>
                </div>

                <Field label="Project Name" htmlFor="github-project-name">
                  <input
                    id="github-project-name"
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    className={inputClasses}
                  />
                </Field>

                <Field label="Primary Language" htmlFor="github-primary-language">
                  <select
                    id="github-primary-language"
                    value={selectedLanguage}
                    onChange={(e) => setSelectedLanguage(e.target.value as Language)}
                    className={inputClasses}
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>

                {importError && (
                  <p className="text-[11.5px] text-danger bg-danger/10 p-2 rounded border border-danger/20">
                    {importError}
                  </p>
                )}

                <ModalActions>
                  <Button type="button" variant="secondary" onClick={() => setSelectedRepo(null)} disabled={importing}>
                    Back
                  </Button>
                  <Button type="button" variant="primary" onClick={handleImport} disabled={importing}>
                    {importing ? (
                      <>
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        Cloning & Importing...
                      </>
                    ) : (
                      "Import to CodeLab"
                    )}
                  </Button>
                </ModalActions>
              </div>
            )}
          </div>
        )}
      </div>
  );
}

export function ConnectGitHubModal({
  open,
  onClose,
  onConnected,
}: {
  open: boolean;
  onClose: () => void;
  onConnected?: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connect GitHub Account"
      description="Connect your GitHub account to push, pull, and sync repositories directly within CodeLab."
    >
      <ConnectGitHubForm onClose={onClose} onConnected={onConnected} />
    </Modal>
  );
}

function ConnectGitHubForm({
  onClose,
  onConnected,
}: {
  onClose: () => void;
  onConnected?: () => void;
}) {
  const [tokenInput, setTokenInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOAuthConnect = async () => {
    if (oauthConnecting) return;
    setOauthConnecting(true);
    setError(null);
    try {
      const res = await signInWithGitHubAction("/profile");
      if (res.ok && res.url) {
        window.location.href = res.url;
      } else {
        setError(res.error || "GitHub OAuth is not configured in .env.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initiate GitHub sign-in.");
    } finally {
      setOauthConnecting(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim() || connecting) return;
    setConnecting(true);
    setError(null);

    try {
      const res = await connectGitHubAction(tokenInput.trim());
      if (res.ok) {
        setTokenInput("");
        onConnected?.();
        onClose();
      } else {
        setError(res.error || "Failed to connect to GitHub.");
      }
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="space-y-4 pt-1">
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="w-full flex items-center justify-center gap-2 border border-line bg-panel hover:bg-hover text-fg font-medium shadow-xs"
        disabled={oauthConnecting || connecting}
        onClick={handleOAuthConnect}
      >
        {oauthConnecting ? (
          <LoaderCircle className="h-4 w-4 animate-spin mr-1.5" />
        ) : (
          <GitHubIcon className="h-4 w-4 text-fg" />
        )}
        <span>Sign in with GitHub</span>
      </Button>

      <div className="relative my-1 flex items-center justify-center">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-line" />
        </div>
        <div className="relative bg-panel px-3 font-mono text-[10px] uppercase tracking-wider text-fg-subtle">
          or use a Personal Access Token
        </div>
      </div>

      <form onSubmit={handleConnect} className="space-y-4">
      <div className="rounded-lg border border-line bg-canvas p-3.5 text-[12px] leading-5 text-fg-muted">
        <p className="font-medium text-fg mb-1 flex items-center gap-1.5">
          <GitHubIcon className="h-4 w-4" /> Secure GitHub Authentication
        </p>
        <p>
          Generate a Personal Access Token on GitHub with <code className="font-mono text-accent">repo</code> scope.
          Your token is stored safely on the server and is never exposed to the client.
        </p>
        <a
          href="https://github.com/settings/tokens/new?scopes=repo,read:user&description=CodeLab%20IDE"
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
        >
          Create Personal Access Token on GitHub <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <Field label="Personal Access Token" htmlFor="github-modal-token-input" error={error || undefined}>
        <input
          id="github-modal-token-input"
          type="password"
          placeholder="ghp_xxxxxxxxxxxxxxxxxxxx or github_pat_..."
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          className={inputClasses}
          disabled={connecting}
          autoFocus
        />
      </Field>

      <ModalActions>
        <Button type="button" variant="secondary" onClick={onClose} disabled={connecting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={connecting || !tokenInput.trim()}>
          {connecting ? (
            <>
              <LoaderCircle className="h-3.5 w-3.5 animate-spin mr-1.5" />
              Connecting...
            </>
          ) : (
            "Connect GitHub"
          )}
        </Button>
      </ModalActions>
    </form>
    </div>
  );
}
