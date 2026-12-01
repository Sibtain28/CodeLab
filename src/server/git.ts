/**
 * Production-grade Git integration engine for CodeLab (Phase 8.4).
 *
 * Provides:
 * - Isolated per-project Git repositories on disk
 * - Concurrency control with per-project async mutex locks
 * - Safe process execution with argument arrays (no shell interpolation)
 * - Two-way synchronization between PostgreSQL database files and Git working trees
 * - Accurate status detection (staged, changes, untracked, deleted)
 * - Safe staging, unstaging, and committing with hook disabling
 * - Line-level diff extraction (original vs modified) for Monaco DiffEditor
 * - Commit history inspection and file restoration
 * - Branch management (list, create, switch, delete) with uncommitted change protection
 */

import { execFile } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { isValidFilePath, isProjectId } from "@/lib/projects";
import { getAuthenticatedGitArgs, parseGitHubRemoteUrl, sanitizeGitOutput } from "./github";

const execFileAsync = promisify(execFile);

export const GIT_BASE_DIR = process.env.GIT_REPOS_DIR
  ? resolve(process.env.GIT_REPOS_DIR)
  : join(process.cwd(), ".codelab-git-repos");

// Ensure base repository directory exists
try {
  mkdirSync(GIT_BASE_DIR, { recursive: true });
} catch {
  // directory may already exist
}

/** Per-project promise chain mutex lock to prevent concurrent Git operations. */
const projectLocks = new Map<string, Promise<unknown>>();

export function acquireProjectGitLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const currentLock = projectLocks.get(projectId) ?? Promise.resolve();

  let resolveResult!: (value: T | PromiseLike<T>) => void;
  let rejectResult!: (reason?: unknown) => void;
  const resultPromise = new Promise<T>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  const nextChain = currentLock
    .then(async () => {
      try {
        const res = await fn();
        resolveResult(res);
      } catch (err) {
        rejectResult(err);
      }
    })
    .catch(() => {});

  projectLocks.set(projectId, nextChain);
  nextChain.finally(() => {
    if (projectLocks.get(projectId) === nextChain) {
      projectLocks.delete(projectId);
    }
  });

  return resultPromise;
}

/**
 * Resolves and strictly validates the filesystem path for a project's Git repository.
 */
export function getProjectRepoDir(projectId: string): string {
  if (!isProjectId(projectId)) {
    throw new Error("Invalid project ID format.");
  }
  const targetDir = resolve(GIT_BASE_DIR, projectId);
  const baseDir = resolve(GIT_BASE_DIR);
  if (!targetDir.startsWith(baseDir)) {
    throw new Error("Invalid project repository path.");
  }
  return targetDir;
}

/**
 * Validates a file path to prevent directory traversal outside repository.
 */
export function resolveSafeRepoFilePath(repoDir: string, filePath: string): string {
  if (!isValidFilePath(filePath)) {
    throw new Error(`Invalid file path: ${filePath}`);
  }
  const resolved = resolve(repoDir, filePath);
  if (!resolved.startsWith(repoDir)) {
    throw new Error(`Path traversal attempt blocked: ${filePath}`);
  }
  return resolved;
}

/** Safe environment for application-controlled Git operations */
function getSafeGitEnv(): Record<string, string | undefined> {
  return {
    NODE_ENV: process.env.NODE_ENV ?? "development",
    PATH: process.env.PATH,
    HOME: tmpdir(),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_PARAMETERS: "'core.hooksPath=/dev/null'",
    GIT_AUTHOR_NAME: "CodeLab User",
    GIT_AUTHOR_EMAIL: "user@codelab.local",
    GIT_COMMITTER_NAME: "CodeLab User",
    GIT_COMMITTER_EMAIL: "user@codelab.local",
  };
}

/**
 * Runs a Git command inside a project's repository using safe argument arrays.
 */
export async function runGit(
  projectId: string,
  args: string[],
  options?: { cwd?: string; timeout?: number; env?: Record<string, string>; token?: string },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const repoDir = options?.cwd ?? getProjectRepoDir(projectId);
  const authArgs = options?.token ? getAuthenticatedGitArgs(options.token) : [];
  const fullArgs = [...authArgs, ...args];

  try {
    const { stdout, stderr } = await execFileAsync("git", fullArgs, {
      cwd: repoDir,
      timeout: options?.timeout ?? 30000,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...getSafeGitEnv(),
        ...options?.env,
      } as NodeJS.ProcessEnv,
    });

    return {
      stdout: sanitizeGitOutput(stdout.toString(), options?.token),
      stderr: sanitizeGitOutput(stderr.toString(), options?.token),
      exitCode: 0,
    };
  } catch (error: unknown) {
    const err = error as { stdout?: string | Buffer; stderr?: string | Buffer; code?: number; message?: string };
    const stdout = err.stdout ? sanitizeGitOutput(err.stdout.toString(), options?.token) : "";
    const stderr = err.stderr
      ? sanitizeGitOutput(err.stderr.toString(), options?.token)
      : sanitizeGitOutput(err.message ?? "Git command failed", options?.token);
    const exitCode = typeof err.code === "number" ? err.code : 1;
    return { stdout, stderr, exitCode };
  }
}

/** Checks whether Git is initialized in the project directory. */
export async function isGitInitialized(projectId: string): Promise<boolean> {
  const repoDir = getProjectRepoDir(projectId);
  return existsSync(join(repoDir, ".git"));
}

export const IGNORED_SYNC_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  ".next",
  "__pycache__",
  ".venv",
  "venv",
  ".pytest_cache",
  ".turbo",
  "dist",
  "build",
  "target",
  ".cache",
]);

export const IGNORED_SYNC_FILES = new Set([
  ".DS_Store",
  "Thumbs.db",
]);

export function isBinaryFile(filePath: string): boolean {
  try {
    const fd = openSync(filePath, "r");
    const buffer = Buffer.alloc(1024);
    const bytesRead = readSync(fd, buffer, 0, 1024, 0);
    closeSync(fd);
    for (let i = 0; i < bytesRead; i++) {
      if (buffer[i] === 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Recursively lists all file paths in a directory, ignoring `.git`, dependency/build directories, and binary files.
 */
export function listFilesRecursively(dir: string, baseDir: string = dir): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir);
  const files: string[] = [];

  for (const entry of entries) {
    if (IGNORED_SYNC_DIRECTORIES.has(entry)) continue;
    if (IGNORED_SYNC_FILES.has(entry)) continue;
    const fullPath = join(dir, entry);
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        files.push(...listFilesRecursively(fullPath, baseDir));
      } else if (stat.isFile()) {
        // Skip large files (>2MB) and compiled binary files from DB sync
        if (stat.size <= 2 * 1024 * 1024 && !isBinaryFile(fullPath)) {
          const relPath = relative(baseDir, fullPath).split(sep).join("/");
          if (isValidFilePath(relPath)) {
            files.push(relPath);
          }
        }
      }
    } catch {
      // ignore unreadable files
    }
  }

  return files;
}

/**
 * Synchronizes files from the PostgreSQL database onto the Git workspace disk.
 */
export async function syncDatabaseToDisk(
  projectId: string,
  files?: { path: string; content: string }[],
): Promise<void> {
  const repoDir = getProjectRepoDir(projectId);
  mkdirSync(repoDir, { recursive: true });

  let projectFiles = files;
  if (!projectFiles) {
    try {
      const { getDb } = await import("./db");
      projectFiles = await getDb().projectFile.findMany({
        where: { projectId },
        select: { path: true, content: true },
      });
    } catch {
      // Database not configured or unreachable; preserve existing disk files
      return;
    }
  }

  const expectedPaths = new Set<string>();

  for (const file of projectFiles) {
    if (!isValidFilePath(file.path)) continue;
    const filePath = resolveSafeRepoFilePath(repoDir, file.path);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, file.content, "utf8");
    expectedPaths.add(file.path);
  }

  // Remove files that were deleted in DB (preserving ignored dirs like node_modules).
  // Safety guard: never wipe a non-empty .git working tree if DB returned 0 files.
  if (projectFiles.length === 0 && existsSync(join(repoDir, ".git"))) {
    return;
  }

  const existingFiles = listFilesRecursively(repoDir);
  for (const existing of existingFiles) {
    if (!expectedPaths.has(existing)) {
      const fullPath = join(repoDir, existing);
      try {
        unlinkSync(fullPath);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Synchronizes files from the Git workspace disk back into PostgreSQL database
 * (e.g. after checking out another branch, reverting a commit, or running terminal commands).
 */
export async function syncDiskToDatabase(
  projectId: string,
  userId: string,
): Promise<{ path: string; content: string }[]> {
  const repoDir = getProjectRepoDir(projectId);
  if (!existsSync(repoDir)) return [];

  const diskPaths = listFilesRecursively(repoDir);
  const diskFiles: { path: string; content: string }[] = [];
  const validDiskPaths: string[] = [];

  for (const p of diskPaths) {
    const fullPath = join(repoDir, p);
    try {
      const content = readFileSync(fullPath, "utf8");
      // Postgres UTF-8 TEXT columns reject null bytes; skip any binary-like file
      if (content.includes("\0")) continue;
      diskFiles.push({ path: p, content });
      validDiskPaths.push(p);
    } catch {
      // Skip unreadable files
    }
  }

  try {
    const { getDb } = await import("./db");
    const db = getDb();

    const existing = await db.projectFile.findMany({
      where: { projectId },
      select: { path: true, content: true },
    });
    const existingMap = new Map(existing.map((f) => [f.path, f.content]));

    // 1. Delete files not present on disk
    const toDelete = existing.filter((f) => !validDiskPaths.includes(f.path)).map((f) => f.path);
    if (toDelete.length > 0) {
      await db.projectFile.deleteMany({
        where: { projectId, path: { in: toDelete } },
      });
    }

    // 2. Batch-create new files in chunks of 100
    const toCreate = diskFiles
      .filter((f) => !existingMap.has(f.path))
      .map((f) => ({
        projectId,
        path: f.path,
        content: f.content,
        updatedById: userId,
      }));

    for (let i = 0; i < toCreate.length; i += 100) {
      await db.projectFile.createMany({
        data: toCreate.slice(i, i + 100),
        skipDuplicates: true,
      });
    }

    // 3. Update only files whose content actually changed (in parallel batches of 20)
    const toUpdate = diskFiles.filter((f) => {
      const prev = existingMap.get(f.path);
      return prev !== undefined && prev !== f.content;
    });

    for (let i = 0; i < toUpdate.length; i += 20) {
      await Promise.all(
        toUpdate.slice(i, i + 20).map((file) =>
          db.projectFile.update({
            where: { projectId_path: { projectId, path: file.path } },
            data: {
              content: file.content,
              version: { increment: 1 },
              updatedById: userId,
            },
          }),
        ),
      );
    }

    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
  } catch (err) {
    // Only skip when DATABASE_URL is not configured (e.g. unit test environment)
    if (process.env.DATABASE_URL) {
      console.error("[syncDiskToDatabase] Failed to sync files to database:", err);
      throw err;
    }
  }

  return diskFiles;
}

/** Initializes a Git repository for a project without damaging files. */
export async function initGitRepository(
  projectId: string,
  initialFiles?: { path: string; content: string }[],
): Promise<{ ok: boolean; branch: string; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const repoDir = getProjectRepoDir(projectId);
    mkdirSync(repoDir, { recursive: true });

    // Sync current files to disk first so they are present in working tree
    await syncDatabaseToDisk(projectId, initialFiles);

    // Run git init -b main (or fallback if older git)
    const initRes = await runGit(projectId, ["init", "-b", "main"]);
    if (initRes.exitCode !== 0) {
      // Retry standard git init
      const fallbackInit = await runGit(projectId, ["init"]);
      if (fallbackInit.exitCode !== 0) {
        return { ok: false, branch: "main", error: fallbackInit.stderr };
      }
    }

    // Configure safe local repository identity
    await runGit(projectId, ["config", "user.name", "CodeLab User"]);
    await runGit(projectId, ["config", "user.email", "user@codelab.local"]);
    await runGit(projectId, ["config", "core.autocrlf", "false"]);

    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    const branch = branchRes.stdout.trim() || "main";

    return { ok: true, branch };
  });
}

export interface GitFileStatus {
  path: string;
  status: "modified" | "added" | "deleted" | "untracked";
  staged: boolean;
}

export interface GitStatusResult {
  initialized: boolean;
  branch: string;
  clean: boolean;
  staged: GitFileStatus[];
  unstaged: GitFileStatus[];
  untracked: GitFileStatus[];
  totalChanges: number;
}

/**
 * Computes repository status and changes grouped by staged, unstaged, and untracked.
 */
export async function getProjectGitStatus(projectId: string): Promise<GitStatusResult> {
  return await acquireProjectGitLock(projectId, async () => {
    const initialized = await isGitInitialized(projectId);
    if (!initialized) {
      return {
        initialized: false,
        branch: "main",
        clean: true,
        staged: [],
        unstaged: [],
        untracked: [],
        totalChanges: 0,
      };
    }

    // Ensure database files are flushed to disk working tree
    await syncDatabaseToDisk(projectId);

    // Get current branch
    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    let branch = branchRes.stdout.trim();
    if (!branch) {
      // Check if HEAD has commits or fallback to symbolic ref
      const symRes = await runGit(projectId, ["symbolic-ref", "--short", "HEAD"]);
      branch = symRes.stdout.trim() || "main";
    }

    // Run porcelain status
    const statusRes = await runGit(projectId, ["status", "--porcelain=v1", "-uall"]);
    if (statusRes.exitCode !== 0) {
      return {
        initialized: true,
        branch,
        clean: true,
        staged: [],
        unstaged: [],
        untracked: [],
        totalChanges: 0,
      };
    }

    const staged: GitFileStatus[] = [];
    const unstaged: GitFileStatus[] = [];
    const untracked: GitFileStatus[] = [];

    const lines = statusRes.stdout.split("\n");
    for (const rawLine of lines) {
      if (!rawLine || rawLine.length < 3) continue;

      const x = rawLine[0];
      const y = rawLine[1];
      let filePath = rawLine.slice(3).trim();

      // Handle renames "old -> new"
      if (filePath.includes(" -> ")) {
        filePath = filePath.split(" -> ")[1].trim();
      }
      // Strip quotes if git quoted special characters
      if (filePath.startsWith('"') && filePath.endsWith('"')) {
        filePath = filePath.slice(1, -1);
      }

      if (x === "?" && y === "?") {
        untracked.push({ path: filePath, status: "untracked", staged: false });
        continue;
      }

      // Staged changes (X column)
      if (x !== " " && x !== "?") {
        let status: GitFileStatus["status"] = "modified";
        if (x === "A") status = "added";
        else if (x === "D") status = "deleted";
        staged.push({ path: filePath, status, staged: true });
      }

      // Unstaged changes in working tree (Y column)
      if (y !== " " && y !== "?") {
        let status: GitFileStatus["status"] = "modified";
        if (y === "D") status = "deleted";
        unstaged.push({ path: filePath, status, staged: false });
      }
    }

    const totalChanges = staged.length + unstaged.length + untracked.length;

    return {
      initialized: true,
      branch,
      clean: totalChanges === 0,
      staged,
      unstaged,
      untracked,
      totalChanges,
    };
  });
}

/** Stages one or more files. */
export async function stageFiles(projectId: string, paths: string[]): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    await syncDatabaseToDisk(projectId);
    const validatedPaths: string[] = [];
    for (const p of paths) {
      if (isValidFilePath(p)) validatedPaths.push(p);
    }
    if (validatedPaths.length === 0) return;

    const res = await runGit(projectId, ["add", "--", ...validatedPaths]);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || "Failed to stage files.");
    }
  });
}

/** Stages all working tree changes. */
export async function stageAll(projectId: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    await syncDatabaseToDisk(projectId);
    const res = await runGit(projectId, ["add", "-A"]);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || "Failed to stage all changes.");
    }
  });
}

/** Unstages one or more files. */
export async function unstageFiles(projectId: string, paths: string[]): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const validatedPaths: string[] = [];
    for (const p of paths) {
      if (isValidFilePath(p)) validatedPaths.push(p);
    }
    if (validatedPaths.length === 0) return;

    // Try git restore --staged first, fallback to git reset HEAD, then git rm --cached
    const res = await runGit(projectId, ["restore", "--staged", "--", ...validatedPaths]);
    if (res.exitCode !== 0) {
      const resetRes = await runGit(projectId, ["reset", "HEAD", "--", ...validatedPaths]);
      if (resetRes.exitCode !== 0) {
        await runGit(projectId, ["rm", "--cached", "-r", "--", ...validatedPaths]);
      }
    }
  });
}

/** Unstages all changes. */
export async function unstageAll(projectId: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const res = await runGit(projectId, ["restore", "--staged", "."]);
    if (res.exitCode !== 0) {
      const resetRes = await runGit(projectId, ["reset", "HEAD"]);
      if (resetRes.exitCode !== 0) {
        await runGit(projectId, ["rm", "--cached", "-r", "."]);
      }
    }
  });
}

/** Commits staged changes with a user-provided message. */
export async function commitStaged(
  projectId: string,
  message: string,
  author?: { name: string; email: string },
): Promise<{ hash: string; shortHash: string; branch: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const trimmed = message.trim();
    if (!trimmed) {
      throw new Error("Commit message cannot be empty.");
    }

    // Verify changes are staged
    const diffRes = await runGit(projectId, ["diff", "--cached", "--quiet"]);
    if (diffRes.exitCode === 0) {
      throw new Error("No changes are staged to commit.");
    }

    const commitArgs = ["commit", "-m", trimmed, "--no-verify"];
    if (author?.name) {
      commitArgs.push(`--author=${author.name} <${author.email || "user@codelab.local"}>`);
    }

    const commitRes = await runGit(projectId, commitArgs);
    if (commitRes.exitCode !== 0) {
      throw new Error(commitRes.stderr || "Failed to commit changes.");
    }

    const revRes = await runGit(projectId, ["rev-parse", "HEAD"]);
    const hash = revRes.stdout.trim();
    const shortHash = hash.slice(0, 7);

    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    const branch = branchRes.stdout.trim() || "main";

    return { hash, shortHash, branch };
  });
}

export interface FileDiffResult {
  path: string;
  original: string;
  modified: string;
  diffText: string;
}

/**
 * Computes original and modified contents plus unified diff text for a file.
 */
export async function getFileDiff(
  projectId: string,
  options: { path: string; staged?: boolean; commitHash?: string },
): Promise<FileDiffResult> {
  return await acquireProjectGitLock(projectId, async () => {
    const { path: filePath, staged, commitHash } = options;
    const repoDir = getProjectRepoDir(projectId);
    const fullPath = resolveSafeRepoFilePath(repoDir, filePath);

    let original = "";
    let modified = "";
    let diffText = "";

    if (commitHash) {
      // Historical commit diff: show hash~1:path vs hash:path
      const origRes = await runGit(projectId, ["show", `${commitHash}~1:${filePath}`]);
      if (origRes.exitCode === 0) original = origRes.stdout;

      const modRes = await runGit(projectId, ["show", `${commitHash}:${filePath}`]);
      if (modRes.exitCode === 0) modified = modRes.stdout;

      const diffRes = await runGit(projectId, ["diff", `${commitHash}~1`, commitHash, "--", filePath]);
      diffText = diffRes.stdout;
    } else if (staged) {
      // Staged diff: HEAD:path vs :path (index)
      const origRes = await runGit(projectId, ["show", `HEAD:${filePath}`]);
      if (origRes.exitCode === 0) original = origRes.stdout;

      const modRes = await runGit(projectId, ["show", `:${filePath}`]);
      if (modRes.exitCode === 0) modified = modRes.stdout;

      const diffRes = await runGit(projectId, ["diff", "--cached", "--", filePath]);
      diffText = diffRes.stdout;
    } else {
      // Unstaged working tree diff: index/HEAD:path vs disk file
      const origRes = await runGit(projectId, ["show", `:${filePath}`]);
      if (origRes.exitCode === 0) {
        original = origRes.stdout;
      } else {
        const headRes = await runGit(projectId, ["show", `HEAD:${filePath}`]);
        if (headRes.exitCode === 0) original = headRes.stdout;
      }

      if (existsSync(fullPath)) {
        try {
          modified = readFileSync(fullPath, "utf8");
        } catch {
          modified = "";
        }
      }

      const diffRes = await runGit(projectId, ["diff", "--", filePath]);
      diffText = diffRes.stdout;
    }

    return { path: filePath, original, modified, diffText };
  });
}

export interface GitCommitItem {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  date: string;
  message: string;
}

/** Lists recent commit history for the project. */
export async function getCommitHistory(projectId: string, limit = 50): Promise<GitCommitItem[]> {
  return await acquireProjectGitLock(projectId, async () => {
    const initialized = await isGitInitialized(projectId);
    if (!initialized) return [];

    // Verify HEAD exists (has commits)
    const revCheck = await runGit(projectId, ["rev-parse", "--verify", "HEAD"]);
    if (revCheck.exitCode !== 0) {
      return [];
    }

    const logRes = await runGit(projectId, [
      "log",
      `-n${Math.min(limit, 100)}`,
      "--pretty=format:%H%x00%h%x00%an%x00%ae%x00%at%x00%s",
    ]);

    if (logRes.exitCode !== 0 || !logRes.stdout.trim()) {
      return [];
    }

    const items: GitCommitItem[] = [];
    const entries = logRes.stdout.split("\n");

    for (const line of entries) {
      if (!line) continue;
      const parts = line.split("\0");
      if (parts.length >= 6) {
        const timestamp = parseInt(parts[4], 10);
        items.push({
          hash: parts[0],
          shortHash: parts[1],
          author: parts[2],
          email: parts[3],
          date: isNaN(timestamp) ? new Date().toISOString() : new Date(timestamp * 1000).toISOString(),
          message: parts[5],
        });
      }
    }

    return items;
  });
}

/** Gets details and changed files for a specific commit. */
export async function getCommitDetails(
  projectId: string,
  commitHash: string,
): Promise<{
  commit: GitCommitItem;
  files: { path: string; status: "modified" | "added" | "deleted" }[];
}> {
  return await acquireProjectGitLock(projectId, async () => {
    // Validate commitHash format
    if (!/^[a-f0-9]{7,40}$/i.test(commitHash)) {
      throw new Error("Invalid commit hash format.");
    }

    const showRes = await runGit(projectId, [
      "show",
      "--name-status",
      "--pretty=format:%H%x00%h%x00%an%x00%ae%x00%at%x00%s",
      commitHash,
    ]);

    if (showRes.exitCode !== 0) {
      throw new Error("Commit not found.");
    }

    const [header, ...fileLines] = showRes.stdout.split("\n");
    const parts = header.split("\0");
    const timestamp = parseInt(parts[4], 10);

    const commit: GitCommitItem = {
      hash: parts[0],
      shortHash: parts[1] || parts[0].slice(0, 7),
      author: parts[2],
      email: parts[3],
      date: isNaN(timestamp) ? new Date().toISOString() : new Date(timestamp * 1000).toISOString(),
      message: parts[5] || "",
    };

    const files: { path: string; status: "modified" | "added" | "deleted" }[] = [];
    for (const line of fileLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = /^([MADR])\s+(.+)$/.exec(trimmed);
      if (match) {
        let status: "modified" | "added" | "deleted" = "modified";
        if (match[1] === "A") status = "added";
        else if (match[1] === "D") status = "deleted";
        files.push({ path: match[2].trim(), status });
      }
    }

    return { commit, files };
  });
}

/** Restores a specific file from a previous commit. */
export async function restoreFileFromCommit(
  projectId: string,
  filePath: string,
  commitHash: string,
  userId: string,
): Promise<{ content: string; version: number }> {
  return await acquireProjectGitLock(projectId, async () => {
    if (!/^[a-f0-9]{7,40}$/i.test(commitHash)) {
      throw new Error("Invalid commit hash.");
    }
    const repoDir = getProjectRepoDir(projectId);
    const targetFile = resolveSafeRepoFilePath(repoDir, filePath);

    const showRes = await runGit(projectId, ["show", `${commitHash}:${filePath}`]);
    if (showRes.exitCode !== 0) {
      throw new Error(`File "${filePath}" did not exist in commit ${commitHash.slice(0, 7)}.`);
    }

    const restoredContent = showRes.stdout;

    // Write to disk
    mkdirSync(dirname(targetFile), { recursive: true });
    writeFileSync(targetFile, restoredContent, "utf8");

    // Persist to database if available
    try {
      const { getDb } = await import("./db");
      const db = getDb();
      const updated = await db.projectFile.upsert({
        where: { projectId_path: { projectId, path: filePath } },
        create: {
          projectId,
          path: filePath,
          content: restoredContent,
          updatedById: userId,
        },
        update: {
          content: restoredContent,
          version: { increment: 1 },
          updatedById: userId,
        },
        select: { version: true },
      });

      await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
      return { content: restoredContent, version: updated.version };
    } catch {
      return { content: restoredContent, version: 1 };
    }
  });
}

/** Lists all local branches in the repository. */
export async function listBranches(
  projectId: string,
): Promise<{ current: string; branches: string[] }> {
  return await acquireProjectGitLock(projectId, async () => {
    const initialized = await isGitInitialized(projectId);
    if (!initialized) {
      return { current: "main", branches: ["main"] };
    }

    const branchRes = await runGit(projectId, ["branch", "--list", "--format=%(refname:short)%09%(HEAD)"]);
    if (branchRes.exitCode !== 0 || !branchRes.stdout.trim()) {
      return { current: "main", branches: ["main"] };
    }

    const branches: string[] = [];
    let current = "main";

    const lines = branchRes.stdout.split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      const [name, head] = line.split("\t");
      const branchName = name.trim();
      if (branchName) {
        branches.push(branchName);
        if (head?.trim() === "*") {
          current = branchName;
        }
      }
    }

    if (branches.length === 0) branches.push("main");

    return { current, branches };
  });
}

const BRANCH_NAME_REGEX = /^(?!\/)(?!.*\/\/)[\w.-]+(?:\/[\w.-]+)*$/;

/** Creates a new local branch. */
export async function createBranch(projectId: string, branchName: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const name = branchName.trim();
    if (!name || !BRANCH_NAME_REGEX.test(name) || name.includes("..")) {
      throw new Error("Invalid branch name format.");
    }

    const res = await runGit(projectId, ["branch", "--", name]);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || "Failed to create branch.");
    }
  });
}

/**
 * Switches to a local branch, verifying working tree is clean first,
 * and synchronizes the editor database with the newly checked-out branch.
 */
export async function switchBranch(
  projectId: string,
  branchName: string,
  userId: string,
): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const name = branchName.trim();
    if (!name || name.startsWith("-") || !BRANCH_NAME_REGEX.test(name) || name.includes("..")) {
      throw new Error("Invalid branch name format.");
    }

    // Verify working tree is clean
    const statusRes = await runGit(projectId, ["status", "--porcelain=v1"]);
    if (statusRes.stdout.trim()) {
      throw new Error(
        "Cannot switch branch: working tree has uncommitted changes. Please commit or stash changes before switching.",
      );
    }

    // Checkout target branch
    const checkoutRes = await runGit(projectId, ["checkout", name]);
    if (checkoutRes.exitCode !== 0) {
      throw new Error(checkoutRes.stderr || `Failed to switch to branch "${name}".`);
    }

    // Synchronize disk files back into PostgreSQL database
    await syncDiskToDatabase(projectId, userId);
  });
}

/** Deletes a local branch, preventing deletion of the currently active branch. */
export async function deleteBranch(projectId: string, branchName: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const name = branchName.trim();
    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    const current = branchRes.stdout.trim();

    if (name === current) {
      throw new Error("Cannot delete the currently checked-out branch.");
    }

    const res = await runGit(projectId, ["branch", "-D", "--", name]);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || `Failed to delete branch "${name}".`);
    }
  });
}

export interface GitRemoteStatus {
  hasRemote: boolean;
  remoteUrl?: string;
  remoteRepo?: string;
  currentBranch: string;
  upstreamBranch?: string;
  ahead: number;
  behind: number;
  remoteBranches: string[];
  inMergeConflict: boolean;
  conflictingFiles: string[];
}

export interface MergeConflictDetail {
  path: string;
  content: string;
  conflictCount: number;
}

/**
 * Returns remote connection status, ahead/behind counters, remote branches, and active merge conflicts.
 */
export async function getRemoteStatus(projectId: string): Promise<GitRemoteStatus> {
  const repoDir = getProjectRepoDir(projectId);
  if (!existsSync(join(repoDir, ".git"))) {
    return {
      hasRemote: false,
      currentBranch: "main",
      ahead: 0,
      behind: 0,
      remoteBranches: [],
      inMergeConflict: false,
      conflictingFiles: [],
    };
  }

  // Current branch
  const branchRes = await runGit(projectId, ["branch", "--show-current"]);
  const currentBranch = branchRes.stdout.trim() || "main";

  // Remote URL
  const remoteRes = await runGit(projectId, ["remote", "get-url", "origin"]);
  const hasRemote = remoteRes.exitCode === 0 && !!remoteRes.stdout.trim();
  const remoteUrl = hasRemote ? remoteRes.stdout.trim() : undefined;
  const parsed = remoteUrl ? parseGitHubRemoteUrl(remoteUrl) : null;
  const remoteRepo = parsed?.fullName;

  // Remote branches
  let remoteBranches: string[] = [];
  if (hasRemote) {
    const rBranchRes = await runGit(projectId, ["branch", "-r"]);
    if (rBranchRes.exitCode === 0) {
      remoteBranches = rBranchRes.stdout
        .split("\n")
        .map((b) => b.trim())
        .filter((b) => b && !b.includes("->"));
    }
  }

  // Ahead / behind comparison
  let ahead = 0;
  let behind = 0;
  let upstreamBranch: string | undefined = undefined;

  if (hasRemote) {
    const upstreamName = `origin/${currentBranch}`;
    const verifyRes = await runGit(projectId, ["rev-parse", "--verify", "--quiet", upstreamName]);
    if (verifyRes.exitCode === 0) {
      upstreamBranch = upstreamName;
      const countRes = await runGit(projectId, ["rev-list", "--left-right", "--count", `HEAD...${upstreamName}`]);
      if (countRes.exitCode === 0) {
        const parts = countRes.stdout.trim().split(/\s+/);
        if (parts.length >= 2) {
          ahead = parseInt(parts[0], 10) || 0;
          behind = parseInt(parts[1], 10) || 0;
        }
      }
    }
  }

  // Check if in merge conflict
  const inMergeConflict = existsSync(join(repoDir, ".git", "MERGE_HEAD"));
  let conflictingFiles: string[] = [];
  if (inMergeConflict) {
    const conflictRes = await runGit(projectId, ["diff", "--name-only", "--diff-filter=U"]);
    if (conflictRes.exitCode === 0) {
      conflictingFiles = conflictRes.stdout.split("\n").map((f) => f.trim()).filter(Boolean);
    }
  }

  return {
    hasRemote,
    remoteUrl,
    remoteRepo,
    currentBranch,
    upstreamBranch,
    ahead,
    behind,
    remoteBranches,
    inMergeConflict,
    conflictingFiles,
  };
}

/** Configures or updates the remote origin URL for a project. */
export async function setRemoteOrigin(projectId: string, remoteUrl: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const url = remoteUrl.trim();
    if (!url) throw new Error("Remote URL cannot be empty.");

    const checkRes = await runGit(projectId, ["remote", "get-url", "origin"]);
    if (checkRes.exitCode === 0) {
      const res = await runGit(projectId, ["remote", "set-url", "origin", url]);
      if (res.exitCode !== 0) throw new Error(res.stderr || "Failed to update remote origin.");
    } else {
      const res = await runGit(projectId, ["remote", "add", "origin", url]);
      if (res.exitCode !== 0) throw new Error(res.stderr || "Failed to add remote origin.");
    }
  });
}

/** Removes the remote origin from a project. */
export async function removeRemoteOrigin(projectId: string): Promise<void> {
  await acquireProjectGitLock(projectId, async () => {
    const res = await runGit(projectId, ["remote", "remove", "origin"]);
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || "Failed to remove remote origin.");
    }
  });
}

/** Fetches latest refs from the remote repository. */
export async function fetchFromRemote(
  projectId: string,
  options?: { token?: string; remote?: string },
): Promise<{ ok: boolean; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const remote = options?.remote || "origin";
    const res = await runGit(projectId, ["fetch", "--prune", remote], { token: options?.token });
    if (res.exitCode !== 0) {
      return { ok: false, error: res.stderr || `Failed to fetch from ${remote}.` };
    }
    return { ok: true };
  });
}

/** Pulls changes from the remote repository with conflict detection and database synchronization. */
export async function pullFromRemote(
  projectId: string,
  userId: string,
  options?: { token?: string; remote?: string; branch?: string },
): Promise<{ ok: boolean; conflict?: boolean; conflicts?: string[]; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const remote = options?.remote || "origin";

    // Get current branch
    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    const currentBranch = branchRes.stdout.trim() || "main";
    const targetBranch = options?.branch || currentBranch;

    // Run git pull
    const res = await runGit(projectId, ["pull", remote, targetBranch], { token: options?.token });

    const repoDir = getProjectRepoDir(projectId);
    const inMergeConflict = existsSync(join(repoDir, ".git", "MERGE_HEAD"));

    if (inMergeConflict) {
      const conflictRes = await runGit(projectId, ["diff", "--name-only", "--diff-filter=U"]);
      const conflicts = conflictRes.stdout.split("\n").map((f) => f.trim()).filter(Boolean);

      // Sync disk to database so the user sees conflict markers in the editor
      await syncDiskToDatabase(projectId, userId);

      return {
        ok: false,
        conflict: true,
        conflicts,
        error: "Merge conflicts detected. Please resolve conflicts.",
      };
    }

    if (res.exitCode !== 0) {
      return { ok: false, error: res.stderr || `Failed to pull from ${remote}.` };
    }

    // Synchronize new pulled files back into database
    await syncDiskToDatabase(projectId, userId);

    return { ok: true };
  });
}

/** Pushes local commits to the remote repository. */
export async function pushToRemote(
  projectId: string,
  options?: { token?: string; remote?: string; branch?: string; force?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const remote = options?.remote || "origin";
    const branchRes = await runGit(projectId, ["branch", "--show-current"]);
    const currentBranch = branchRes.stdout.trim() || "main";
    const targetBranch = options?.branch || currentBranch;

    const pushArgs = ["push", "-u", remote, targetBranch];
    if (options?.force) {
      pushArgs.push("--force");
    }

    const res = await runGit(projectId, pushArgs, { token: options?.token });
    if (res.exitCode !== 0) {
      let errMsg = res.stderr || `Failed to push to ${remote}.`;
      if (errMsg.includes("fetch first") || errMsg.includes("non-fast-forward")) {
        errMsg = "Updates were rejected because the remote contains work you do not have locally. Please Pull before pushing.";
      }
      return { ok: false, error: errMsg };
    }

    return { ok: true };
  });
}

/** Returns all conflicting files and their conflict markers if a merge is active. */
export async function getMergeConflicts(projectId: string): Promise<{
  inConflict: boolean;
  conflicts: MergeConflictDetail[];
}> {
  const repoDir = getProjectRepoDir(projectId);
  if (!existsSync(join(repoDir, ".git", "MERGE_HEAD"))) {
    return { inConflict: false, conflicts: [] };
  }

  const conflictRes = await runGit(projectId, ["diff", "--name-only", "--diff-filter=U"]);
  const files = conflictRes.stdout.split("\n").map((f) => f.trim()).filter(Boolean);

  const conflicts: MergeConflictDetail[] = [];
  for (const filePath of files) {
    try {
      const fullPath = join(repoDir, filePath);
      if (existsSync(fullPath)) {
        const content = readFileSync(fullPath, "utf8");
        const count = (content.match(/<<<<<<< /g) || []).length;
        conflicts.push({
          path: filePath,
          content,
          conflictCount: count,
        });
      }
    } catch {
      // ignore
    }
  }

  return { inConflict: true, conflicts };
}

/** Resolves a merge conflict for a specific file using either side or custom content. */
export async function resolveMergeConflict(
  projectId: string,
  userId: string,
  filePath: string,
  resolution: "current" | "incoming" | "ours" | "theirs" | "manual",
  customContent?: string,
): Promise<{ ok: boolean; remainingConflicts: number; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const repoDir = getProjectRepoDir(projectId);
    const safePath = resolveSafeRepoFilePath(repoDir, filePath);

    if (resolution === "current" || resolution === "ours") {
      const res = await runGit(projectId, ["checkout", "--ours", "--", filePath]);
      if (res.exitCode !== 0) {
        return { ok: false, remainingConflicts: -1, error: res.stderr };
      }
      await runGit(projectId, ["add", "--", filePath]);
    } else if (resolution === "incoming" || resolution === "theirs") {
      const res = await runGit(projectId, ["checkout", "--theirs", "--", filePath]);
      if (res.exitCode !== 0) {
        return { ok: false, remainingConflicts: -1, error: res.stderr };
      }
      await runGit(projectId, ["add", "--", filePath]);
    } else if (resolution === "manual") {
      if (typeof customContent === "string") {
        writeFileSync(safePath, customContent, "utf8");
      }
      await runGit(projectId, ["add", "--", filePath]);
    }

    // Flush to DB
    await syncDiskToDatabase(projectId, userId);

    // Check remaining conflicts
    const conflictRes = await runGit(projectId, ["diff", "--name-only", "--diff-filter=U"]);
    const remaining = conflictRes.stdout.split("\n").map((f) => f.trim()).filter(Boolean);

    // If 0 remaining, auto-complete the merge commit if in MERGE_HEAD
    if (remaining.length === 0 && existsSync(join(repoDir, ".git", "MERGE_HEAD"))) {
      await runGit(projectId, ["commit", "--no-edit"]);
      await syncDiskToDatabase(projectId, userId);
    }

    return { ok: true, remainingConflicts: remaining.length };
  });
}

/** Aborts an active merge and returns working tree to previous HEAD. */
export async function abortMerge(projectId: string, userId: string): Promise<{ ok: boolean; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const repoDir = getProjectRepoDir(projectId);
    if (!existsSync(join(repoDir, ".git", "MERGE_HEAD"))) {
      return { ok: true };
    }

    const res = await runGit(projectId, ["merge", "--abort"]);
    if (res.exitCode !== 0) {
      return { ok: false, error: res.stderr || "Failed to abort merge." };
    }

    await syncDiskToDatabase(projectId, userId);
    return { ok: true };
  });
}

/** Clones a GitHub repository directly into the project repository folder. */
export async function cloneGitHubRepository(
  projectId: string,
  cloneUrl: string,
  userId: string,
  token?: string,
): Promise<{ ok: boolean; error?: string }> {
  return await acquireProjectGitLock(projectId, async () => {
    const repoDir = getProjectRepoDir(projectId);
    mkdirSync(repoDir, { recursive: true });

    // Clean destination if anything exists
    const entries = readdirSync(repoDir);
    for (const e of entries) {
      rmSync(join(repoDir, e), { recursive: true, force: true });
    }

    const authArgs = token ? getAuthenticatedGitArgs(token) : [];
    const cloneArgs = [...authArgs, "clone", "--depth", "50", cloneUrl, "."];

    try {
      await execFileAsync("git", cloneArgs, {
        cwd: repoDir,
        timeout: 60000,
        env: {
          ...getSafeGitEnv(),
        } as NodeJS.ProcessEnv,
      });

      // Configure local git identity
      await runGit(projectId, ["config", "user.name", "CodeLab User"]);
      await runGit(projectId, ["config", "user.email", "user@codelab.local"]);

      // Synchronize cloned files into database
      await syncDiskToDatabase(projectId, userId);

      return { ok: true };
    } catch (err: unknown) {
      const error = err as { stderr?: string | Buffer; message?: string };
      const msg = error.stderr ? error.stderr.toString() : error.message || "Clone failed.";
      return { ok: false, error: sanitizeGitOutput(msg, token) };
    }
  });
}
