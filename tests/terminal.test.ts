import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import WebSocket from "ws";
import {
  cleanupAllDevContainers,
  closeDevTerminalSession,
  createDevTerminalSession,
  ensureProjectDevContainer,
  getProjectDevContainerName,
  listProjectDevSessions,
  renameDevTerminalSession,
} from "../runner/dev-session";
import { isDockerAvailable } from "../runner/docker";
import { createRunnerServer } from "../runner/server";
import { signTerminalToken, verifyTerminalToken } from "../runner/token";
import type { DevTerminalServerMessage } from "../runner/types";
import {
  IGNORED_SYNC_DIRECTORIES,
  getProjectRepoDir,
  listFilesRecursively,
} from "../src/server/git";

const RUNNER_SECRET =
  process.env.RUNNER_SECRET || process.env.BETTER_AUTH_SECRET || "codelab-runner-dev-secret";

test("CodeLab Phase 8.5 — Full Terminal & Development Environment Test Suite", async (t) => {
  // Check Docker daemon availability
  const dockerStatus = await isDockerAvailable();
  if (!dockerStatus.ok) {
    t.skip(`Docker not available: ${dockerStatus.error}`);
    return;
  }

  const testProjectId = ("c" + "termtest" + Date.now().toString() + "000000000000").slice(0, 25);
  const testRepoDir = getProjectRepoDir(testProjectId);
  mkdirSync(testRepoDir, { recursive: true });

  t.after(async () => {
    try {
      await cleanupAllDevContainers();
    } catch {}
    try {
      if (existsSync(testRepoDir)) {
        rmSync(testRepoDir, { recursive: true, force: true });
      }
    } catch {}
  });

  // 1. Docker image and container provisioning
  await t.test("Container: ensureProjectDevContainer launches isolated container", async () => {
    const containerName = await ensureProjectDevContainer(testProjectId);
    assert.equal(containerName, getProjectDevContainerName(testProjectId));

    // Calling again returns the exact same running container
    const containerName2 = await ensureProjectDevContainer(testProjectId);
    assert.equal(containerName2, containerName);
  });

  // 2. Dev terminal session creation & listing
  await t.test("Sessions: create and list dev sessions within container", async () => {
    const session1 = await createDevTerminalSession({
      projectId: testProjectId,
      userId: "test-user",
      title: "Terminal 1",
    });
    assert.ok(session1.sessionId, "sessionId should be defined");
    assert.equal(session1.projectId, testProjectId);
    assert.equal(session1.title, "Terminal 1");

    const session2 = await createDevTerminalSession({
      projectId: testProjectId,
      userId: "test-user",
      title: "Dev Server",
    });
    assert.ok(session2.sessionId, "session2 should have its own sessionId");
    assert.notEqual(session1.sessionId, session2.sessionId);

    const list = listProjectDevSessions(testProjectId);
    assert.equal(list.length, 2);
    assert.ok(list.some((s) => s.sessionId === session1.sessionId));
    assert.ok(list.some((s) => s.sessionId === session2.sessionId));
  });

  // 3. Rename dev session
  await t.test("Sessions: rename terminal session", async () => {
    const list = listProjectDevSessions(testProjectId);
    const session = list[0];
    const renamed = renameDevTerminalSession(testProjectId, session.sessionId, "Renamed Bash");
    assert.ok(renamed);
    assert.equal(renamed.title, "Renamed Bash");

    const updatedList = listProjectDevSessions(testProjectId);
    const found = updatedList.find((s) => s.sessionId === session.sessionId);
    assert.equal(found?.title, "Renamed Bash");
  });

  // 4. Token validation: sign and verify with sessionId & canWrite
  await t.test("Security: token authentication with sessionId and write permissions", async () => {
    const list = listProjectDevSessions(testProjectId);
    const session = list[0];

    const token = signTerminalToken(
      {
        uid: "user-123",
        pid: testProjectId,
        sessionId: session.sessionId,
        canWrite: true,
        isProjectOwner: true,
        exp: Date.now() + 60000,
      },
      RUNNER_SECRET,
    );

    const verified = verifyTerminalToken(token, RUNNER_SECRET);
    assert.ok(verified);
    assert.equal(verified.sessionId, session.sessionId);
    assert.equal(verified.canWrite, true);
    assert.equal(verified.isProjectOwner, true);

    // Invalid token rejected
    const badToken = token.slice(0, -5) + "xxxxx";
    assert.equal(verifyTerminalToken(badToken, RUNNER_SECRET), null);

    // Expired token rejected
    const expiredToken = signTerminalToken(
      {
        uid: "user-123",
        pid: testProjectId,
        sessionId: session.sessionId,
        canWrite: true,
        exp: Date.now() - 1000,
      },
      RUNNER_SECRET,
    );
    assert.equal(verifyTerminalToken(expiredToken, RUNNER_SECRET), null);
  });

  // 5. HTTP endpoints & WebSocket interactive execution
  await t.test("Runner: HTTP endpoints and WebSocket interactive bash execution", async () => {
    const server = createRunnerServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      // 5a. HTTP create session endpoint
      const createRes = await fetch(`http://127.0.0.1:${port}/dev/session/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Runner-Secret": RUNNER_SECRET,
        },
        body: JSON.stringify({ projectId: testProjectId, title: "Test Shell" }),
      });
      assert.equal(createRes.status, 200);
      const createJson = (await createRes.json()) as { ok: boolean; session: { sessionId: string; title: string } };
      assert.equal(createJson.ok, true);
      assert.ok(createJson.session.sessionId);

      const sessionId = createJson.session.sessionId;

      // 5b. HTTP list sessions endpoint
      const listRes = await fetch(`http://127.0.0.1:${port}/dev/session/list?projectId=${testProjectId}`, {
        headers: { "X-Runner-Secret": RUNNER_SECRET },
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as { ok: boolean; sessions: { sessionId: string }[] };
      assert.equal(listJson.ok, true);
      assert.ok(listJson.sessions.some((s) => s.sessionId === sessionId));

      // 5c. WebSocket interactive bash communication
      const token = signTerminalToken(
        {
          uid: "test-user",
          pid: testProjectId,
          sessionId,
          canWrite: true,
          isProjectOwner: true,
          exp: Date.now() + 60000,
        },
        RUNNER_SECRET,
      );

      const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal?token=${token}&sessionId=${sessionId}`);

      let receivedOutput = "";
      const wsMessagePromise = new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Timed out waiting for output: ${receivedOutput}`)), 12000);

        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as DevTerminalServerMessage;
            if (msg.type === "stdout" || msg.type === "stderr") {
              receivedOutput += msg.data;
              if (receivedOutput.includes("HELLO_CODELAB_INTERACTIVE")) {
                clearTimeout(timeout);
                resolve();
              }
            }
          } catch {}
        });

        ws.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      await new Promise<void>((resolve) => ws.on("open", resolve));

      // Send resize
      ws.send(JSON.stringify({ type: "resize", cols: 100, rows: 30 }));

      // Wait a moment for shell initialization, then send command
      await new Promise((r) => setTimeout(r, 600));
      ws.send(JSON.stringify({ type: "stdin", data: "echo HELLO_CODELAB_INTERACTIVE\n" }));

      await wsMessagePromise;
      assert.ok(receivedOutput.includes("HELLO_CODELAB_INTERACTIVE"));

      ws.close();

      // 5d. Close session via HTTP
      const closeRes = await fetch(`http://127.0.0.1:${port}/dev/session/close`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Runner-Secret": RUNNER_SECRET,
        },
        body: JSON.stringify({ projectId: testProjectId, sessionId }),
      });
      assert.equal(closeRes.status, 200);
      const closeJson = (await closeRes.json()) as { ok: boolean };
      assert.equal(closeJson.ok, true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // 6. Filesystem persistence: commands run inside container mutate host working directory
  await t.test("Filesystem: container mounts project directory and mutates canonical tree", async () => {
    const session = await createDevTerminalSession({
      projectId: testProjectId,
      userId: "test-user",
      title: "FS Test",
    });
    const token = signTerminalToken(
      {
        uid: "test-user",
        pid: testProjectId,
        sessionId: session.sessionId,
        canWrite: true,
        exp: Date.now() + 60000,
      },
      RUNNER_SECRET,
    );

    const server = createRunnerServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal?token=${token}&sessionId=${session.sessionId}`);
      await new Promise<void>((resolve) => ws.on("open", resolve));

      // Write a file to /workspace inside container
      const uniqueString = `persistent-content-${Date.now()}`;
      ws.send(JSON.stringify({ type: "stdin", data: `echo "${uniqueString}" > created_in_container.txt\n` }));

      // Wait for file to appear on host disk
      const targetFilePath = join(testRepoDir, "created_in_container.txt");
      let found = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (existsSync(targetFilePath)) {
          const content = readFileSync(targetFilePath, "utf8");
          if (content.includes(uniqueString)) {
            found = true;
            break;
          }
        }
      }

      assert.equal(found, true, "File created in container should appear immediately on host disk");
      ws.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await closeDevTerminalSession(testProjectId, session.sessionId);
    }
  });

  // 7. Dependency directory exclusion from sync
  await t.test("Sync filter: node_modules and .git are ignored by listFilesRecursively", () => {
    // Create dummy node_modules and normal files
    mkdirSync(join(testRepoDir, "node_modules", "some-pkg"), { recursive: true });
    writeFileSync(join(testRepoDir, "node_modules", "some-pkg", "index.js"), "module.exports = {};");
    mkdirSync(join(testRepoDir, ".git", "objects"), { recursive: true });
    writeFileSync(join(testRepoDir, ".git", "HEAD"), "ref: refs/heads/main");
    mkdirSync(join(testRepoDir, "src"), { recursive: true });
    writeFileSync(join(testRepoDir, "src", "index.ts"), "console.log('hi');");
    writeFileSync(join(testRepoDir, "created_test.txt"), "hello world");

    const files = listFilesRecursively(testRepoDir);

    assert.ok(files.includes("src/index.ts"), "src/index.ts should be included");
    assert.ok(files.includes("created_test.txt"), "created_test.txt should be included");
    assert.equal(files.some((f) => f.includes("node_modules")), false, "node_modules must be excluded from sync");
    assert.equal(files.some((f) => f.includes(".git")), false, ".git must be excluded from sync");
    assert.ok(IGNORED_SYNC_DIRECTORIES.has("node_modules"));
    assert.ok(IGNORED_SYNC_DIRECTORIES.has(".next"));
    assert.ok(IGNORED_SYNC_DIRECTORIES.has(".venv"));
  });

  // 8. Session close cleanup
  await t.test("Cleanup: closing terminal session terminates process", async () => {
    const list = listProjectDevSessions(testProjectId);
    for (const s of list) {
      await closeDevTerminalSession(testProjectId, s.sessionId);
    }
    const emptyList = listProjectDevSessions(testProjectId);
    assert.equal(emptyList.length, 0);
  });
});
