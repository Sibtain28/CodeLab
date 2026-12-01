"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  ChevronRight,
  Code2,
  ExternalLink,
  FolderGit2,
  Link2,
  LoaderCircle,
  MapPin,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { GitHubIcon } from "@/components/dashboard/github-dialogs";
import { ConnectGitHubModal } from "@/components/dashboard/github-dialogs";
import { Button } from "@/components/ui/button";
import { inputClasses } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import type { ProjectSummary } from "@/lib/projects";
import { importGitHubRepositoryAction } from "@/server/actions/github";
import { signInWithGitHubAction } from "@/server/actions/auth";
import type { DetailedGitHubProfile, GitHubRepository } from "@/server/github";

interface UserProfileViewProps {
  user: { id: string; name: string; email: string };
  profile: DetailedGitHubProfile;
  repositories: GitHubRepository[];
  projects: ProjectSummary[];
}

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Go: "#00ADD8",
  Rust: "#dea584",
  "C++": "#f34b7d",
  HTML: "#e34c26",
  CSS: "#563d7c",
};

export function UserProfileView({
  user,
  profile,
  repositories,
  projects,
}: UserProfileViewProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"overview" | "repositories" | "projects">("overview");
  const [repoSearch, setRepoSearch] = useState("");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [importingRepoId, setImportingRepoId] = useState<number | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleGitHubSignIn = async () => {
    if (oauthLoading) return;
    setOauthLoading(true);
    setOauthError(null);
    try {
      const res = await signInWithGitHubAction("/profile");
      if (res.ok && res.url) {
        window.location.href = res.url;
      } else {
        // Fallback to opening the connect modal (which supports PAT or shows OAuth details)
        setOauthError(res.error || "GitHub OAuth is not configured.");
        setConnectModalOpen(true);
      }
    } catch (err) {
      setOauthError(err instanceof Error ? err.message : "Failed to start GitHub sign-in.");
    } finally {
      setOauthLoading(false);
    }
  };

  const displayName = profile.name || user.name || "CodeLab User";
  const username = profile.username || user.email.split("@")[0];
  const avatarUrl = profile.avatarUrl || `https://avatar.vercel.sh/${encodeURIComponent(username)}`;

  const handleQuickImport = async (repo: GitHubRepository) => {
    if (importingRepoId) return;
    setImportingRepoId(repo.id);
    setImportError(null);

    try {
      const res = await importGitHubRepositoryAction({
        cloneUrl: repo.cloneUrl,
        repoFullName: repo.fullName,
        projectName: repo.name,
        description: repo.description || undefined,
        language: repo.language?.toLowerCase().includes("py")
          ? "Python"
          : repo.language?.toLowerCase().includes("go")
            ? "Go"
            : repo.language?.toLowerCase().includes("rust")
              ? "Rust"
              : repo.language?.toLowerCase().includes("script")
                ? "JavaScript"
                : "TypeScript",
        visibility: repo.isPrivate ? "private" : "public",
      });

      if (res.ok && res.projectId) {
        router.push(`/workspace/${res.projectId}`);
      } else {
        setImportError(res.error || "Failed to import repository.");
      }
    } finally {
      setImportingRepoId(null);
    }
  };

  const filteredRepositories = repositories.filter((r) => {
    const matchesSearch =
      r.name.toLowerCase().includes(repoSearch.toLowerCase()) ||
      r.fullName.toLowerCase().includes(repoSearch.toLowerCase()) ||
      (r.description && r.description.toLowerCase().includes(repoSearch.toLowerCase()));
    const matchesLang = langFilter === "all" || r.language === langFilter;
    return matchesSearch && matchesLang;
  });

  const availableLanguages = Array.from(
    new Set(repositories.map((r) => r.language).filter(Boolean) as string[]),
  );

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-panel px-4 sm:px-8">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-fg-subtle hover:text-fg transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Dashboard</span>
          </Link>
          <span className="text-line">/</span>
          <span className="text-[13px] font-semibold text-fg">{displayName}</span>
        </div>

        <div className="flex items-center gap-2">
          {profile.connected ? (
            <a
              href={profile.htmlUrl || `https://github.com/${username}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-[12px] font-medium text-fg hover:bg-hover transition-colors shadow-xs"
            >
              <GitHubIcon className="h-3.5 w-3.5" />
              <span>GitHub Profile</span>
              <ExternalLink className="h-3 w-3 text-fg-subtle" />
            </a>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={oauthLoading}
              onClick={handleGitHubSignIn}
              className="text-[12px]"
            >
              {oauthLoading ? (
                <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitHubIcon className="mr-1.5 h-3.5 w-3.5" />
              )}
              Sign in with GitHub
            </Button>
          )}
        </div>
      </header>

      {/* Profile Page Content */}
      <main className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[296px_minmax(0,1fr)]">
          {/* Left Column: GitHub-Style User Profile Card */}
          <aside className="space-y-4">
            {/* Avatar */}
            <div className="relative mx-auto w-48 sm:w-64 lg:w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={avatarUrl}
                alt={displayName}
                className="aspect-square w-full rounded-full border-2 border-line bg-panel object-cover shadow-card"
              />
              {profile.connected && (
                <div
                  className="absolute bottom-2 right-2 rounded-full border-2 border-panel bg-canvas p-1.5 text-fg shadow-xs"
                  title="Verified GitHub Account"
                >
                  <GitHubIcon className="h-5 w-5" />
                </div>
              )}
            </div>

            {/* Names & Username */}
            <div className="pt-1">
              <h1 className="text-[24px] font-bold leading-tight tracking-tight text-fg">{displayName}</h1>
              <p className="text-[18px] font-light text-fg-subtle">
                {profile.username ? `@${profile.username}` : user.email}
              </p>
            </div>

            {/* Bio */}
            {profile.bio && (
              <p className="text-[14px] leading-relaxed text-fg break-words">{profile.bio}</p>
            )}

            {/* Action Button */}
            {!profile.connected ? (
              <div className="space-y-2">
                <Button
                  variant="primary"
                  size="sm"
                  className="w-full"
                  disabled={oauthLoading}
                  onClick={handleGitHubSignIn}
                >
                  {oauthLoading ? (
                    <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitHubIcon className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Sign in with GitHub
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => setConnectModalOpen(true)}
                >
                  Connect with Token
                </Button>
                {oauthError && (
                  <p className="rounded-md bg-danger/[0.06] p-2 text-[11px] leading-relaxed text-danger ring-1 ring-inset ring-danger/20">
                    {oauthError}
                  </p>
                )}
              </div>
            ) : (
              <a
                href={profile.htmlUrl || `https://github.com/${username}`}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-panel py-1.5 text-[12.5px] font-medium text-fg shadow-xs hover:bg-hover transition-colors"
              >
                View on GitHub <ExternalLink className="h-3 w-3 text-fg-subtle" />
              </a>
            )}

            {/* Followers / Following Stats */}
            {profile.connected && (profile.followers !== undefined || profile.following !== undefined) && (
              <div className="flex items-center gap-1.5 text-[12.5px] text-fg-subtle pt-1">
                <Users className="h-4 w-4 shrink-0 text-fg-muted" />
                <span className="font-semibold text-fg">{profile.followers ?? 0}</span>
                <span>followers</span>
                <span>·</span>
                <span className="font-semibold text-fg">{profile.following ?? 0}</span>
                <span>following</span>
              </div>
            )}

            {/* Metadata list */}
            <div className="space-y-2 pt-2 border-t border-line text-[13px] text-fg-subtle">
              {profile.company && (
                <div className="flex items-center gap-2 truncate">
                  <span className="text-fg-muted font-medium">🏢</span>
                  <span className="truncate">{profile.company}</span>
                </div>
              )}
              {profile.location && (
                <div className="flex items-center gap-2 truncate">
                  <MapPin className="h-3.5 w-3.5 text-fg-muted shrink-0" />
                  <span className="truncate">{profile.location}</span>
                </div>
              )}
              {profile.blog && (
                <div className="flex items-center gap-2 truncate">
                  <Link2 className="h-3.5 w-3.5 text-fg-muted shrink-0" />
                  <a
                    href={profile.blog.startsWith("http") ? profile.blog : `https://${profile.blog}`}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate text-accent hover:underline"
                  >
                    {profile.blog}
                  </a>
                </div>
              )}
              {profile.twitterUsername && (
                <div className="flex items-center gap-2 truncate">
                  <span className="text-fg-muted font-mono font-bold text-[12px]">𝕏</span>
                  <a
                    href={`https://twitter.com/${profile.twitterUsername}`}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate hover:text-fg hover:underline"
                  >
                    @{profile.twitterUsername}
                  </a>
                </div>
              )}
              {profile.createdAt && (
                <div className="flex items-center gap-2 truncate text-[12px]">
                  <Calendar className="h-3.5 w-3.5 text-fg-muted shrink-0" />
                  <span>Joined GitHub {new Date(profile.createdAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })}</span>
                </div>
              )}
            </div>
          </aside>

          {/* Right Column: Tab Navigation and Repositories / Projects */}
          <section className="space-y-6">
            {/* Tabs */}
            <div className="flex items-center gap-1 border-b border-line pb-0 text-[13.5px]">
              <button
                type="button"
                onClick={() => setActiveTab("overview")}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 font-medium border-b-2 transition-colors",
                  activeTab === "overview"
                    ? "border-accent text-fg font-semibold"
                    : "border-transparent text-fg-subtle hover:text-fg",
                )}
              >
                <BookOpen className="h-4 w-4" />
                <span>Overview</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("repositories")}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 font-medium border-b-2 transition-colors",
                  activeTab === "repositories"
                    ? "border-accent text-fg font-semibold"
                    : "border-transparent text-fg-subtle hover:text-fg",
                )}
              >
                <FolderGit2 className="h-4 w-4" />
                <span>Repositories</span>
                <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[11px] text-fg-muted">
                  {repositories.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("projects")}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 font-medium border-b-2 transition-colors",
                  activeTab === "projects"
                    ? "border-accent text-fg font-semibold"
                    : "border-transparent text-fg-subtle hover:text-fg",
                )}
              >
                <Code2 className="h-4 w-4" />
                <span>CodeLab Projects</span>
                <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[11px] text-fg-muted">
                  {projects.length}
                </span>
              </button>
            </div>

            {importError && (
              <div className="rounded-lg bg-danger/10 p-3 text-[12.5px] text-danger border border-danger/20">
                {importError}
              </div>
            )}

            {/* TAB 1: OVERVIEW */}
            {activeTab === "overview" && (
              <div className="space-y-6">
                {/* Popular Repositories */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-[14px] font-semibold text-fg">Popular Repositories</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("repositories")}
                      className="text-[12px] font-medium text-accent hover:underline"
                    >
                      View all {repositories.length}
                    </button>
                  </div>

                  {repositories.length === 0 ? (
                    <div className="rounded-xl border border-line bg-panel p-8 text-center text-fg-subtle text-[13px]">
                      {!profile.connected ? (
                        <div className="space-y-3">
                          <p>Sign in with GitHub to view your GitHub profile and showcase your repositories here.</p>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <Button size="sm" disabled={oauthLoading} onClick={handleGitHubSignIn}>
                              {oauthLoading ? (
                                <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <GitHubIcon className="mr-1.5 h-3.5 w-3.5" />
                              )}
                              Sign in with GitHub
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setConnectModalOpen(true)}>
                              Connect with Token
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p>No repositories found for this account.</p>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {repositories.slice(0, 6).map((repo) => (
                        <div
                          key={repo.id}
                          className="flex flex-col justify-between rounded-xl border border-line bg-panel p-4 hover:border-line-strong transition-all shadow-card"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-[13.5px] text-accent truncate">
                                {repo.name}
                              </span>
                              <span className="rounded-full border border-line px-1.5 py-0.5 text-[10px] font-medium text-fg-subtle">
                                {repo.isPrivate ? "Private" : "Public"}
                              </span>
                            </div>

                            {repo.description && (
                              <p className="mt-1 text-[12px] leading-relaxed text-fg-subtle line-clamp-2">
                                {repo.description}
                              </p>
                            )}
                          </div>

                          <div className="mt-4 flex items-center justify-between pt-2 border-t border-line/60">
                            <div className="flex items-center gap-3 text-[11px] text-fg-subtle">
                              {repo.language && (
                                <span className="flex items-center gap-1.5">
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{
                                      backgroundColor:
                                        LANGUAGE_COLORS[repo.language] || "#8b949e",
                                    }}
                                  />
                                  <span>{repo.language}</span>
                                </span>
                              )}
                              <span>
                                Updated {new Date(repo.updatedAt).toLocaleDateString()}
                              </span>
                            </div>

                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleQuickImport(repo)}
                              disabled={importingRepoId === repo.id}
                              className="text-[11px] h-7 px-2"
                            >
                              {importingRepoId === repo.id ? (
                                <LoaderCircle className="h-3 w-3 animate-spin mr-1" />
                              ) : (
                                <Plus className="h-3 w-3 mr-1" />
                              )}
                              Import
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* CodeLab Projects Preview */}
                <div className="pt-4 border-t border-line">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-[14px] font-semibold text-fg">Active CodeLab Workspaces</h2>
                    <Link href="/dashboard" className="text-[12px] font-medium text-accent hover:underline">
                      View in Dashboard
                    </Link>
                  </div>

                  {projects.length === 0 ? (
                    <div className="rounded-xl border border-line bg-panel p-6 text-center text-[13px] text-fg-subtle">
                      No active workspaces yet.
                    </div>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      {projects.slice(0, 3).map((p) => (
                        <Link
                          key={p.id}
                          href={`/workspace/${p.id}`}
                          className="group rounded-lg border border-line bg-panel p-3.5 hover:border-accent transition-all shadow-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[13px] text-fg group-hover:text-accent truncate">
                              {p.name}
                            </span>
                            <span className="font-mono text-[10px] text-fg-subtle">{p.language}</span>
                          </div>
                          {p.description && (
                            <p className="mt-1 text-[11.5px] text-fg-subtle truncate">{p.description}</p>
                          )}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: REPOSITORIES LIST */}
            {activeTab === "repositories" && (
              <div className="space-y-4">
                {/* Search & Filter Bar */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      type="text"
                      placeholder="Find a repository..."
                      value={repoSearch}
                      onChange={(e) => setRepoSearch(e.target.value)}
                      className={cn(inputClasses, "pl-8 text-[12.5px]")}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={langFilter}
                      onChange={(e) => setLangFilter(e.target.value)}
                      className={cn(inputClasses, "w-36 text-[12px]")}
                    >
                      <option value="all">All Languages</option>
                      {availableLanguages.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Repositories Full List */}
                <div className="rounded-xl border border-line divide-y divide-line/70 overflow-hidden bg-panel shadow-card">
                  {filteredRepositories.length === 0 ? (
                    <div className="py-12 text-center text-fg-subtle text-[13px]">
                      No repositories match your criteria.
                    </div>
                  ) : (
                    filteredRepositories.map((repo) => (
                      <div
                        key={repo.id}
                        className="flex items-center justify-between p-4 hover:bg-raised transition-colors"
                      >
                        <div className="min-w-0 flex-1 pr-4">
                          <div className="flex items-center gap-2">
                            <a
                              href={repo.htmlUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-[14px] text-accent hover:underline truncate"
                            >
                              {repo.name}
                            </a>
                            <span className="rounded-full border border-line px-2 py-0.2 text-[10px] font-medium text-fg-subtle">
                              {repo.isPrivate ? "Private" : "Public"}
                            </span>
                          </div>

                          {repo.description && (
                            <p className="mt-1 text-[12.5px] text-fg-subtle line-clamp-1">
                              {repo.description}
                            </p>
                          )}

                          <div className="mt-2 flex items-center gap-4 text-[11px] text-fg-subtle">
                            {repo.language && (
                              <span className="flex items-center gap-1.5">
                                <span
                                  className="h-2.5 w-2.5 rounded-full"
                                  style={{
                                    backgroundColor:
                                      LANGUAGE_COLORS[repo.language] || "#8b949e",
                                  }}
                                />
                                <span>{repo.language}</span>
                              </span>
                            )}
                            <span>Updated on {new Date(repo.updatedAt).toLocaleDateString()}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleQuickImport(repo)}
                            disabled={importingRepoId === repo.id}
                            className="text-[12px]"
                          >
                            {importingRepoId === repo.id ? (
                              <>
                                <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                Importing...
                              </>
                            ) : (
                              <>
                                <Plus className="mr-1.5 h-3.5 w-3.5" />
                                Import to CodeLab
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: CODELAB PROJECTS */}
            {activeTab === "projects" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-fg">Your CodeLab Workspaces</h2>
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-1 text-[12px] text-accent font-medium hover:underline"
                  >
                    Open Dashboard <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <div className="rounded-xl border border-line divide-y divide-line/70 overflow-hidden bg-panel shadow-card">
                  {projects.length === 0 ? (
                    <div className="py-12 text-center text-fg-subtle text-[13px]">
                      No workspaces created yet.
                    </div>
                  ) : (
                    projects.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between p-4 hover:bg-raised transition-colors"
                      >
                        <div className="min-w-0 flex-1 pr-4">
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/workspace/${p.id}`}
                              className="font-semibold text-[14px] text-fg hover:text-accent transition-colors truncate"
                            >
                              {p.name}
                            </Link>
                            <span className="rounded bg-accent/10 px-1.5 py-0.2 font-mono text-[10px] text-accent">
                              {p.language}
                            </span>
                            {p.role && (
                              <span className="rounded bg-raised px-1.5 py-0.2 text-[10.5px] text-fg-subtle">
                                {p.role}
                              </span>
                            )}
                          </div>
                          {p.description && (
                            <p className="mt-1 text-[12px] text-fg-subtle truncate">{p.description}</p>
                          )}
                        </div>

                        <Link
                          href={`/workspace/${p.id}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-[12px] font-medium text-fg hover:bg-hover transition-colors shadow-xs"
                        >
                          <span>Open</span>
                          <ChevronRight className="h-3.5 w-3.5 text-fg-subtle" />
                        </Link>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Connect GitHub Modal */}
      <ConnectGitHubModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        onConnected={() => router.refresh()}
      />
    </div>
  );
}
