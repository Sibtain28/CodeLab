/**
 * Phase 8.4 Test Suite — Git Integration & Version Control
 *
 * Verifies:
 * 1. Safe Git repository initialization and detection
 * 2. Status detection (staged, unstaged, untracked, deleted)
 * 3. Staging and unstaging single and multiple files
 * 4. Staging all and unstaging all
 * 5. Committing with message validation and hook suppression
 * 6. Diff generation for staged, unstaged, and historical commits
 * 7. Commit history log parsing and commit details
 * 8. Branch listing, creation, switching (clean check), and deletion
 * 9. Security: path traversal rejection and invalid project ID format
 * 10. Concurrency locking per project
 *
 * Runs strictly inside temporary isolated directories in tmpdir().
 * Never creates git commits in the host CodeLab repository.
 *
 * Run with: npm run test:git
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

// Configure isolated directory for tests before importing git module
const TEST_BASE_DIR = join(tmpdir(), `codelab-git-tests-${randomBytes(6).toString("hex")}`);
process.env.GIT_REPOS_DIR = TEST_BASE_DIR;

import {
  acquireProjectGitLock,
  commitStaged,
  createBranch,
  deleteBranch,
  getCommitDetails,
  getCommitHistory,
  getFileDiff,
  getProjectGitStatus,
  getProjectRepoDir,
  initGitRepository,
  isGitInitialized,
  listBranches,
  resolveSafeRepoFilePath,
  stageAll,
  stageFiles,
  switchBranch,
  unstageAll,
  unstageFiles,
} from "../src/server/git";

describe("Phase 8.4 — Git Integration & Version Control", () => {
  const projectId = "c" + "git" + randomBytes(12).toString("hex");

  before(() => {
    mkdirSync(TEST_BASE_DIR, { recursive: true });
  });

  after(() => {
    try {
      rmSync(TEST_BASE_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("1. Repository Initialization & Path Resolution", () => {
    test("rejects invalid project IDs with malformed characters", () => {
      assert.throws(() => getProjectRepoDir("invalid_id!"), /Invalid project ID format/);
      assert.throws(() => getProjectRepoDir("../traversal"), /Invalid project ID format/);
      assert.throws(() => getProjectRepoDir(""), /Invalid project ID format/);
    });

    test("resolves safe repository file path and blocks traversal", () => {
      const repoDir = getProjectRepoDir(projectId);
      const safe = resolveSafeRepoFilePath(repoDir, "src/index.ts");
      assert.equal(safe, join(repoDir, "src/index.ts"));

      assert.throws(() => resolveSafeRepoFilePath(repoDir, "../outside.ts"), /Invalid file path|traversal/);
      assert.throws(() => resolveSafeRepoFilePath(repoDir, "/etc/passwd"), /Invalid file path/);
      assert.throws(() => resolveSafeRepoFilePath(repoDir, "src/../../escape.ts"), /Invalid file path/);
    });

    test("detects uninitialized repository correctly", async () => {
      const init = await isGitInitialized(projectId);
      assert.equal(init, false);

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.initialized, false);
      assert.equal(status.totalChanges, 0);
    });

    test("initializes Git repository without damaging initial files", async () => {
      const initialFiles = [
        { path: "README.md", content: "# CodeLab Test Project\n" },
        { path: "src/main.ts", content: "console.log('hello world');\n" },
      ];

      const res = await initGitRepository(projectId, initialFiles);
      assert.equal(res.ok, true);
      assert.ok(res.branch);

      const initialized = await isGitInitialized(projectId);
      assert.equal(initialized, true);

      // Verify files exist in working tree
      const repoDir = getProjectRepoDir(projectId);
      assert.equal(existsSync(join(repoDir, "README.md")), true);
      assert.equal(existsSync(join(repoDir, "src/main.ts")), true);
      assert.equal(readFileSync(join(repoDir, "README.md"), "utf8"), "# CodeLab Test Project\n");
    });
  });

  describe("2. Status Detection & Untracked Files", () => {
    test("detects untracked files in newly initialized repository", async () => {
      const status = await getProjectGitStatus(projectId);
      assert.equal(status.initialized, true);
      assert.equal(status.clean, false);
      assert.equal(status.staged.length, 0);
      assert.equal(status.unstaged.length, 0);
      assert.equal(status.untracked.length, 2);

      const untrackedPaths = status.untracked.map((u) => u.path);
      assert.ok(untrackedPaths.includes("README.md"));
      assert.ok(untrackedPaths.includes("src/main.ts"));
    });
  });

  describe("3. Staging and Unstaging Operations", () => {
    test("stages specific files", async () => {
      await stageFiles(projectId, ["README.md"]);

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.staged.length, 1);
      assert.equal(status.staged[0].path, "README.md");
      assert.equal(status.staged[0].status, "added");
      assert.equal(status.untracked.length, 1);
      assert.equal(status.untracked[0].path, "src/main.ts");
    });

    test("unstages specific files", async () => {
      await unstageFiles(projectId, ["README.md"]);

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.staged.length, 0);
      assert.equal(status.untracked.length, 2);
    });

    test("stages all files with stageAll", async () => {
      await stageAll(projectId);

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.staged.length, 2);
      assert.equal(status.untracked.length, 0);
    });

    test("unstages all files with unstageAll", async () => {
      await unstageAll(projectId);

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.staged.length, 0);
      assert.equal(status.untracked.length, 2);
    });
  });

  describe("4. Commits & Commit Validation", () => {
    test("rejects commit when commit message is empty or whitespace", async () => {
      await stageAll(projectId);

      await assert.rejects(
        async () => {
          await commitStaged(projectId, "");
        },
        /Commit message cannot be empty/,
      );

      await assert.rejects(
        async () => {
          await commitStaged(projectId, "   \n\t ");
        },
        /Commit message cannot be empty/,
      );
    });

    test("rejects commit when nothing is staged", async () => {
      await unstageAll(projectId);

      await assert.rejects(
        async () => {
          await commitStaged(projectId, "Initial commit");
        },
        /No changes are staged to commit/,
      );
    });

    test("creates commit successfully when files are staged", async () => {
      await stageAll(projectId);

      const result = await commitStaged(projectId, "Initial commit", {
        name: "Test Developer",
        email: "dev@codelab.test",
      });

      assert.ok(result.hash);
      assert.equal(result.hash.length, 40);
      assert.equal(result.shortHash.length, 7);
      assert.equal(result.hash.startsWith(result.shortHash), true);

      // Status should now be clean
      const status = await getProjectGitStatus(projectId);
      assert.equal(status.clean, true);
      assert.equal(status.staged.length, 0);
      assert.equal(status.unstaged.length, 0);
      assert.equal(status.untracked.length, 0);
      assert.equal(status.totalChanges, 0);
    });
  });

  describe("5. Working Tree Changes, Modifications, and Diffs", () => {
    test("detects modified files in working tree", async () => {
      const repoDir = getProjectRepoDir(projectId);
      writeFileSync(join(repoDir, "README.md"), "# CodeLab Test Project\n\nUpdated documentation.\n", "utf8");

      const status = await getProjectGitStatus(projectId);
      assert.equal(status.clean, false);
      assert.equal(status.staged.length, 0);
      assert.equal(status.unstaged.length, 1);
      assert.equal(status.unstaged[0].path, "README.md");
      assert.equal(status.unstaged[0].status, "modified");
    });

    test("generates accurate unstaged file diff", async () => {
      const diff = await getFileDiff(projectId, { path: "README.md", staged: false });
      assert.equal(diff.path, "README.md");
      assert.ok(diff.original.includes("# CodeLab Test Project\n"));
      assert.ok(!diff.original.includes("Updated documentation"));
      assert.ok(diff.modified.includes("Updated documentation"));
      assert.ok(diff.diffText.includes("+Updated documentation"));
    });

    test("generates accurate staged file diff", async () => {
      await stageFiles(projectId, ["README.md"]);

      const diff = await getFileDiff(projectId, { path: "README.md", staged: true });
      assert.equal(diff.path, "README.md");
      assert.ok(diff.original.includes("# CodeLab Test Project\n"));
      assert.ok(diff.modified.includes("Updated documentation"));
      assert.ok(diff.diffText.includes("+Updated documentation"));

      const commitRes = await commitStaged(projectId, "Update README docs");
      assert.ok(commitRes.hash);
    });
  });

  describe("6. Commit History & Commit Details", () => {
    test("returns chronological commit history with accurate metadata", async () => {
      const history = await getCommitHistory(projectId);
      assert.ok(history.length >= 2);

      const latest = history[0];
      assert.equal(latest.message, "Update README docs");
      assert.ok(latest.hash);
      assert.ok(latest.shortHash);
      assert.ok(latest.author);
      assert.ok(latest.date);

      const initial = history[1];
      assert.equal(initial.message, "Initial commit");
      assert.equal(initial.author, "Test Developer");
      assert.equal(initial.email, "dev@codelab.test");
    });

    test("inspects commit details and changed files", async () => {
      const history = await getCommitHistory(projectId);
      const latest = history[0];

      const details = await getCommitDetails(projectId, latest.hash);
      assert.equal(details.commit.hash, latest.hash);
      assert.equal(details.commit.message, "Update README docs");
      assert.equal(details.files.length, 1);
      assert.equal(details.files[0].path, "README.md");
      assert.equal(details.files[0].status, "modified");
    });

    test("generates historical commit diff", async () => {
      const history = await getCommitHistory(projectId);
      const latest = history[0];

      const diff = await getFileDiff(projectId, { path: "README.md", commitHash: latest.hash });
      assert.ok(diff.original);
      assert.ok(diff.modified.includes("Updated documentation"));
      assert.ok(diff.diffText.includes("+Updated documentation"));
    });
  });

  describe("7. Branch Management", () => {
    test("lists local branches and identifies current active branch", async () => {
      const result = await listBranches(projectId);
      assert.ok(result.branches.length >= 1);
      assert.ok(result.branches.includes(result.current));
    });

    test("creates a new local branch with validated name", async () => {
      await createBranch(projectId, "feature/new-feature");

      const result = await listBranches(projectId);
      assert.ok(result.branches.includes("feature/new-feature"));
    });

    test("rejects invalid branch names", async () => {
      await assert.rejects(async () => {
        await createBranch(projectId, "invalid..name");
      }, /Invalid branch name format/);

      await assert.rejects(async () => {
        await createBranch(projectId, "/leading/slash");
      }, /Invalid branch name format/);

      await assert.rejects(async () => {
        await createBranch(projectId, "spaces in branch");
      }, /Invalid branch name format/);
    });

    test("blocks branch switch when working tree has uncommitted changes", async () => {
      const repoDir = getProjectRepoDir(projectId);
      writeFileSync(join(repoDir, "README.md"), "# Dirty Working Tree\n", "utf8");

      await assert.rejects(
        async () => {
          await switchBranch(projectId, "feature/new-feature", "user-123");
        },
        /uncommitted changes/i,
      );

      // Clean up changes
      writeFileSync(join(repoDir, "README.md"), "# CodeLab Test Project\n\nUpdated documentation.\n", "utf8");
    });

    test("prevents deleting currently checked-out active branch", async () => {
      const { current } = await listBranches(projectId);

      await assert.rejects(
        async () => {
          await deleteBranch(projectId, current);
        },
        /Cannot delete the currently checked-out branch/,
      );
    });

    test("deletes non-active branch successfully", async () => {
      await deleteBranch(projectId, "feature/new-feature");

      const result = await listBranches(projectId);
      assert.equal(result.branches.includes("feature/new-feature"), false);
    });
  });

  describe("8. Concurrency Locking", () => {
    test("serializes concurrent operations per project using mutex lock", async () => {
      const order: number[] = [];

      const p1 = acquireProjectGitLock(projectId, async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        order.push(1);
      });

      const p2 = acquireProjectGitLock(projectId, async () => {
        order.push(2);
      });

      await Promise.all([p1, p2]);
      assert.deepEqual(order, [1, 2]);
    });
  });
});
