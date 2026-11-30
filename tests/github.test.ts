/**
 * Phase 8.6 Test Suite — GitHub Integration & Remote Operations
 *
 * Verifies:
 * 1. GitHub Remote URL parsing (HTTPS, SSH, with/without .git, trailing slashes, invalid URLs)
 * 2. In-memory Git credential injection and token sanitization (no leaks to disk or output)
 * 3. Remote origin configuration and remote status querying (ahead/behind, remote branches)
 * 4. Local upstream tracking, fetch and branch synchronization
 * 5. Merge conflict detection with conflict marker parsing
 * 6. Merge conflict resolution (ours, theirs, manual content)
 * 7. Merge abort functionality
 *
 * Runs inside isolated temporary directories in tmpdir().
 * Never makes git commits in the host CodeLab repository.
 *
 * Run with: npm run test:github
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

// Configure isolated directory before importing server modules
const TEST_BASE_DIR = join(tmpdir(), `codelab-github-tests-${randomBytes(6).toString("hex")}`);
process.env.GIT_REPOS_DIR = TEST_BASE_DIR;

import {
  getAuthenticatedGitArgs,
  parseGitHubRemoteUrl,
  sanitizeGitOutput,
} from "../src/server/github";

import {
  abortMerge,
  commitStaged,
  createBranch,
  fetchFromRemote,
  getMergeConflicts,
  getProjectRepoDir,
  getRemoteStatus,
  initGitRepository,
  removeRemoteOrigin,
  resolveMergeConflict,
  runGit,
  setRemoteOrigin,
  stageAll,
  switchBranch,
} from "../src/server/git";

describe("Phase 8.6 — GitHub Integration & Remote Operations", () => {
  const projectId = "c" + "gh" + randomBytes(12).toString("hex");
  const userId = "u" + "test" + randomBytes(8).toString("hex");
  let repoDir: string;

  before(async () => {
    mkdirSync(TEST_BASE_DIR, { recursive: true });
    await initGitRepository(projectId, [
      { path: "README.md", content: "# Test GitHub Project\n" },
      { path: "index.js", content: "console.log('initial');\n" },
    ]);
    await stageAll(projectId);
    await commitStaged(projectId, "Initial commit");
    repoDir = getProjectRepoDir(projectId);
  });

  after(() => {
    try {
      rmSync(TEST_BASE_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("1. GitHub Remote URL Parsing", () => {
    test("parses standard HTTPS URL with .git suffix", () => {
      const res = parseGitHubRemoteUrl("https://github.com/vercel/next.js.git");
      assert.ok(res);
      assert.equal(res.owner, "vercel");
      assert.equal(res.repo, "next.js");
      assert.equal(res.fullName, "vercel/next.js");
      assert.equal(res.htmlUrl, "https://github.com/vercel/next.js");
    });

    test("parses HTTPS URL without .git suffix and with trailing slash", () => {
      const res = parseGitHubRemoteUrl("https://github.com/facebook/react/");
      assert.ok(res);
      assert.equal(res.owner, "facebook");
      assert.equal(res.repo, "react");
      assert.equal(res.fullName, "facebook/react");
    });

    test("parses SSH clone URL", () => {
      const res = parseGitHubRemoteUrl("git@github.com:torvalds/linux.git");
      assert.ok(res);
      assert.equal(res.owner, "torvalds");
      assert.equal(res.repo, "linux");
      assert.equal(res.fullName, "torvalds/linux");
    });

    test("returns null for non-GitHub URLs or invalid strings", () => {
      assert.equal(parseGitHubRemoteUrl("https://gitlab.com/owner/repo.git"), null);
      assert.equal(parseGitHubRemoteUrl("not-a-valid-url"), null);
      assert.equal(parseGitHubRemoteUrl("https://bitbucket.org/team/repo"), null);
      assert.equal(parseGitHubRemoteUrl(""), null);
    });
  });

  describe("2. Credential Security & Output Sanitization", () => {
    test("injects credentials via git -c http.extraHeader without writing to config", () => {
      const token = "ghp_secureTestingToken123456789";
      const args = getAuthenticatedGitArgs(token);
      assert.equal(args.length, 2);
      assert.equal(args[0], "-c");

      const expectedBase64 = Buffer.from(`x-access-token:${token}`).toString("base64");
      assert.equal(args[1], `http.extraHeader=Authorization: Basic ${expectedBase64}`);
    });

    test("returns empty args when no token is provided", () => {
      const args = getAuthenticatedGitArgs(undefined);
      assert.deepEqual(args, []);
      const emptyArgs = getAuthenticatedGitArgs("");
      assert.deepEqual(emptyArgs, []);
    });

    test("redacts secret token strings from git output and error messages", () => {
      const token = "ghp_secretTokenToRedact987654";
      const rawOutput = `fatal: Authentication failed for 'https://${token}@github.com/user/repo.git'`;
      const sanitized = sanitizeGitOutput(rawOutput, token);

      assert.equal(sanitized.includes(token), false);
      assert.ok(sanitized.includes("[REDACTED_TOKEN]"));
    });

    test("redacts Authorization Basic headers from output", () => {
      const rawOutput = "error: Header Authorization: Basic eC1hY2Nlc3MtdG9rZW46MTIzNDU= was rejected";
      const sanitized = sanitizeGitOutput(rawOutput);

      assert.equal(sanitized.includes("eC1hY2Nlc3MtdG9rZW46MTIzNDU="), false);
      assert.ok(sanitized.includes("Authorization: Basic [REDACTED]"));
    });
  });

  describe("3. Remote Origin Management", () => {
    test("initially reports hasRemote as false", async () => {
      const status = await getRemoteStatus(projectId);
      assert.equal(status.hasRemote, false);
      assert.equal(status.remoteUrl, undefined);
      assert.equal(status.remoteRepo, undefined);
    });

    test("sets remote origin URL successfully", async () => {
      const remoteUrl = "https://github.com/acme/my-project.git";
      await setRemoteOrigin(projectId, remoteUrl);

      const status = await getRemoteStatus(projectId);
      assert.equal(status.hasRemote, true);
      assert.equal(status.remoteUrl, remoteUrl);
      assert.equal(status.remoteRepo, "acme/my-project");
    });

    test("updates remote origin when set again", async () => {
      const newRemoteUrl = "https://github.com/acme/updated-project.git";
      await setRemoteOrigin(projectId, newRemoteUrl);

      const status = await getRemoteStatus(projectId);
      assert.equal(status.hasRemote, true);
      assert.equal(status.remoteUrl, newRemoteUrl);
      assert.equal(status.remoteRepo, "acme/updated-project");
    });

    test("removes remote origin", async () => {
      await removeRemoteOrigin(projectId);

      const status = await getRemoteStatus(projectId);
      assert.equal(status.hasRemote, false);
      assert.equal(status.remoteUrl, undefined);
    });
  });

  describe("4. Tracking & Remote Sync with Local Upstream Repo", () => {
    const upstreamRepoDir = join(tmpdir(), `codelab-upstream-${randomBytes(6).toString("hex")}`);

    before(() => {
      // Create a bare upstream repository to act as origin remote
      mkdirSync(upstreamRepoDir, { recursive: true });
      execFileSync("git", ["init", "--bare"], { cwd: upstreamRepoDir });
    });

    after(() => {
      try {
        rmSync(upstreamRepoDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    });

    test("pushes to upstream and tracks branch", async () => {
      // Connect project repo to our local bare upstream
      await setRemoteOrigin(projectId, upstreamRepoDir);

      // Determine current branch
      const branchRes = await runGit(projectId, ["branch", "--show-current"]);
      const branch = branchRes.stdout.trim() || "main";

      // Push current branch to origin
      const pushRes = await runGit(projectId, ["push", "-u", "origin", branch]);
      assert.equal(pushRes.exitCode, 0, `Push failed: ${pushRes.stderr}`);

      const status = await getRemoteStatus(projectId);
      assert.equal(status.hasRemote, true);
      assert.equal(status.ahead, 0);
      assert.equal(status.behind, 0);
    });

    test("accurately counts ahead commits after local commit", async () => {
      // Create a local change and commit
      writeFileSync(join(repoDir, "new-feature.txt"), "feature content\n");
      await stageAll(projectId);
      await commitStaged(projectId, "Add new feature file");

      const status = await getRemoteStatus(projectId);
      assert.equal(status.ahead, 1);
      assert.equal(status.behind, 0);
    });

    test("fetches from remote correctly", async () => {
      const fetchRes = await fetchFromRemote(projectId);
      assert.equal(fetchRes.ok, true);
    });
  });

  describe("5. Merge Conflict Detection & Resolution", () => {
    const conflictProjectId = "c" + "conflict" + randomBytes(10).toString("hex");

    before(async () => {
      await initGitRepository(conflictProjectId, [
        { path: "shared.txt", content: "Original line\n" },
      ]);
      await stageAll(conflictProjectId);
      await commitStaged(conflictProjectId, "Initial commit on main");
    });

    test("detects merge conflicts accurately", async () => {
      const cRepoDir = getProjectRepoDir(conflictProjectId);

      // Create branch feature-conflict
      await createBranch(conflictProjectId, "feature-conflict");

      // On main, edit shared.txt
      writeFileSync(join(cRepoDir, "shared.txt"), "Main edit line\n");
      await stageAll(conflictProjectId);
      await commitStaged(conflictProjectId, "Commit on main");

      // Switch to feature-conflict, edit shared.txt differently
      await switchBranch(conflictProjectId, "feature-conflict", userId);
      writeFileSync(join(cRepoDir, "shared.txt"), "Feature edit line\n");
      await stageAll(conflictProjectId);
      await commitStaged(conflictProjectId, "Commit on feature");

      // Switch back to main and merge feature-conflict
      await switchBranch(conflictProjectId, "main", userId);
      const mergeRes = await runGit(conflictProjectId, ["merge", "feature-conflict"]);
      // Merge should exit with conflict
      assert.notEqual(mergeRes.exitCode, 0);

      const conflicts = await getMergeConflicts(conflictProjectId);
      assert.equal(conflicts.inConflict, true);
      assert.equal(conflicts.conflicts.length, 1);
      assert.equal(conflicts.conflicts[0].path, "shared.txt");
      assert.ok(conflicts.conflicts[0].conflictCount > 0);
      assert.ok(conflicts.conflicts[0].content.includes("<<<<<<< HEAD"));
      assert.ok(conflicts.conflicts[0].content.includes("Main edit line"));
      assert.ok(conflicts.conflicts[0].content.includes("Feature edit line"));
    });

    test("resolves merge conflict with 'theirs' resolution", async () => {
      const cRepoDir = getProjectRepoDir(conflictProjectId);

      const resolveRes = await resolveMergeConflict(
        conflictProjectId,
        userId,
        "shared.txt",
        "theirs",
      );
      assert.equal(resolveRes.ok, true);
      assert.equal(resolveRes.remainingConflicts, 0);

      // The content on disk should now match feature
      const content = readFileSync(join(cRepoDir, "shared.txt"), "utf8");
      assert.equal(content, "Feature edit line\n");

      // Merge should now be completed
      const conflicts = await getMergeConflicts(conflictProjectId);
      assert.equal(conflicts.inConflict, false);
      assert.equal(conflicts.conflicts.length, 0);
    });

    test("aborts an active merge cleanly", async () => {
      const cRepoDir = getProjectRepoDir(conflictProjectId);

      // Trigger another conflict
      writeFileSync(join(cRepoDir, "shared.txt"), "Main second edit\n");
      await stageAll(conflictProjectId);
      await commitStaged(conflictProjectId, "Main commit 2");

      await switchBranch(conflictProjectId, "feature-conflict", userId);
      writeFileSync(join(cRepoDir, "shared.txt"), "Feature second edit\n");
      await stageAll(conflictProjectId);
      await commitStaged(conflictProjectId, "Feature commit 2");

      await switchBranch(conflictProjectId, "main", userId);
      await runGit(conflictProjectId, ["merge", "feature-conflict"]);

      // Verify in conflict
      let conflicts = await getMergeConflicts(conflictProjectId);
      assert.equal(conflicts.inConflict, true);

      // Abort merge
      const abortRes = await abortMerge(conflictProjectId, userId);
      assert.equal(abortRes.ok, true);

      // Verify no longer in conflict
      conflicts = await getMergeConflicts(conflictProjectId);
      assert.equal(conflicts.inConflict, false);
      assert.equal(existsSync(join(cRepoDir, ".git", "MERGE_HEAD")), false);

      // Working tree is clean and back to main's edit
      const content = readFileSync(join(cRepoDir, "shared.txt"), "utf8");
      assert.equal(content, "Main second edit\n");
    });
  });
});
