"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  ChevronRight,
  Globe,
  LoaderCircle,
  Lock,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { GitHubIcon } from "@/components/dashboard/github-dialogs";
import { Button } from "@/components/ui/button";
import { Field, inputClasses } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { LANGUAGES, type Language } from "@/lib/projects";
import {
  importGitHubRepositoryAction,
  listGitHubRepositoriesAction,
} from "@/server/actions/github";
import type { GitHubConnectionStatus, GitHubRepository } from "@/server/github";

interface GitHubOnboardingViewProps {
  user: { id: string; name: string; email: string };
  initialStatus: GitHubConnectionStatus;
}

export function GitHubOnboardingView({ user, initialStatus }: GitHubOnboardingViewProps) {
  const router = useRouter();
  const [repos, setRepos] = useState<GitHubRepository[]>([]);
  const [reposLoading, setReposLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepository | null>(null);
  const [projectName, setProjectName] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState<Language>("TypeScript");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const fetchRepos = useCallback(() => {
    setReposLoading(true);
    setError(null);
    listGitHubRepositoriesAction()
      .then((res) => {
        if (res.ok && res.repositories) {
          setRepos(res.repositories);
        } else {
          setError(res.error || "Failed to load GitHub repositories.");
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load repositories.");
      })
      .finally(() => {
        setReposLoading(false);
      });
  }, []);

  useEffect(() => {
    let active = true;
    listGitHubRepositoriesAction()
      .then((res) => {
        if (!active) return;
        if (res.ok && res.repositories) {
          setRepos(res.repositories);
        } else {
          setError(res.error || "Failed to load GitHub repositories.");
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load repositories.");
      })
      .finally(() => {
        if (active) setReposLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleSelectRepo = (repo: GitHubRepository) => {
    setSelectedRepo(repo);
    setProjectName(repo.name);

    if (repo.language) {
      const l = repo.language.toLowerCase();
      if (l.includes("py")) setSelectedLanguage("Python");
      else if (l.includes("go")) setSelectedLanguage("Go");
      else if (l.includes("rust")) setSelectedLanguage("Rust");
      else if (l.includes("script")) setSelectedLanguage("JavaScript");
      else setSelectedLanguage("TypeScript");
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
        router.push(`/workspace/${res.projectId}`);
      } else {
        setImportError(res.error || "Failed to import repository.");
      }
    } finally {
      setImporting(false);
    }
  };

  const filteredRepos = repos.filter(
    (r) =>
      r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.fullName.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Top Header Card */}
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-6 shadow-card sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            {initialStatus.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={initialStatus.avatarUrl}
                alt={initialStatus.username || "GitHub"}
                className="h-14 w-14 rounded-full border-2 border-accent/40 shadow-xs"
              />
            ) : (
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-raised text-fg">
                <GitHubIcon className="h-7 w-7" />
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[19px] font-semibold text-fg">
                  Welcome to CodeLab{initialStatus.username ? `, @${initialStatus.username}` : user.name ? `, ${user.name}` : ""}!
                </h1>
                <span className="rounded bg-accent/10 px-2 py-0.5 font-mono text-[10.5px] text-accent">
                  GitHub Connected
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-fg-subtle">
                Choose a repository from your GitHub account to import and start editing in CodeLab.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 py-1.5 text-[12.5px] font-medium text-fg-subtle hover:text-fg hover:bg-hover transition-colors"
            >
              Skip to Dashboard <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Main Workspace Creation Box */}
        <div className="rounded-xl border border-line bg-panel p-6 shadow-card">
          {!selectedRepo ? (
            /* Repository List Selection View */
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-[15px] font-semibold text-fg">Your GitHub Repositories</h2>
                  <p className="text-[12.5px] text-fg-subtle">
                    {reposLoading ? "Loading repositories..." : `${repos.length} repositories available`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      type="text"
                      placeholder="Filter repositories..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className={cn(inputClasses, "pl-8 text-[12.5px]")}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={fetchRepos}
                    disabled={reposLoading}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line hover:bg-hover text-fg-subtle hover:text-fg transition-colors"
                    title="Refresh repositories"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", reposLoading && "animate-spin")} />
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-lg bg-danger/10 p-3 text-[12.5px] text-danger border border-danger/20">
                  {error}
                </div>
              )}

              {/* Repositories List */}
              <div className="max-h-[500px] overflow-y-auto rounded-lg border border-line divide-y divide-line/60">
                {reposLoading ? (
                  <div className="flex flex-col items-center justify-center py-16 text-fg-subtle text-[12.5px]">
                    <LoaderCircle className="h-5 w-5 animate-spin mb-2 text-accent" />
                    Fetching your repositories from GitHub...
                  </div>
                ) : filteredRepos.length === 0 ? (
                  <div className="py-12 text-center text-fg-subtle text-[12.5px]">
                    {searchQuery
                      ? `No repositories found matching "${searchQuery}".`
                      : "No repositories found for your GitHub account."}
                  </div>
                ) : (
                  filteredRepos.map((r) => (
                    <div
                      key={r.id}
                      onClick={() => handleSelectRepo(r)}
                      className="group flex cursor-pointer items-center justify-between p-3.5 hover:bg-raised transition-colors"
                    >
                      <div className="min-w-0 flex-1 pr-4">
                        <div className="flex items-center gap-2">
                          {r.isPrivate ? (
                            <span className="flex items-center gap-1 rounded bg-raised px-1.5 py-0.5 text-[10px] font-medium text-fg-subtle">
                              <Lock className="h-3 w-3" /> Private
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 rounded bg-raised px-1.5 py-0.5 text-[10px] font-medium text-fg-subtle">
                              <Globe className="h-3 w-3" /> Public
                            </span>
                          )}
                          <span className="font-semibold text-[13.5px] text-fg truncate group-hover:text-accent transition-colors">
                            {r.fullName}
                          </span>
                          {r.language && (
                            <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent">
                              {r.language}
                            </span>
                          )}
                        </div>
                        {r.description && (
                          <p className="mt-1 text-[12px] text-fg-subtle line-clamp-1">{r.description}</p>
                        )}
                      </div>
                      <Button size="sm" variant="secondary" className="shrink-0 text-[12px]">
                        Select <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            /* Selected Repository Import Configuration */
            <div className="space-y-6">
              <div className="flex items-center justify-between border-b border-line pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[12px] font-medium text-accent">Selected Repository</span>
                    {selectedRepo.isPrivate ? (
                      <span className="rounded bg-raised px-1.5 py-0.2 text-[10px] text-fg-subtle flex items-center gap-1">
                        <Lock className="h-2.5 w-2.5" /> Private
                      </span>
                    ) : (
                      <span className="rounded bg-raised px-1.5 py-0.2 text-[10px] text-fg-subtle flex items-center gap-1">
                        <Globe className="h-2.5 w-2.5" /> Public
                      </span>
                    )}
                  </div>
                  <h2 className="text-[18px] font-semibold text-fg mt-0.5">{selectedRepo.fullName}</h2>
                  {selectedRepo.description && (
                    <p className="text-[12.5px] text-fg-subtle mt-0.5">{selectedRepo.description}</p>
                  )}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSelectedRepo(null)}>
                  Change repository
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Project Name in CodeLab" htmlFor="import-project-name">
                  <input
                    id="import-project-name"
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    className={inputClasses}
                    disabled={importing}
                  />
                </Field>

                <Field label="Primary Runtime / Language" htmlFor="import-language">
                  <select
                    id="import-language"
                    value={selectedLanguage}
                    onChange={(e) => setSelectedLanguage(e.target.value as Language)}
                    className={inputClasses}
                    disabled={importing}
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {importError && (
                <div className="rounded-lg bg-danger/10 p-3 text-[12.5px] text-danger border border-danger/20">
                  {importError}
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-line">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setSelectedRepo(null)}
                  disabled={importing}
                >
                  Back to repositories
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleImport}
                  disabled={importing}
                  className="px-5"
                >
                  {importing ? (
                    <>
                      <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
                      Cloning & Creating Workspace...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4 mr-1.5" />
                      Import to CodeLab & Open Workspace
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
