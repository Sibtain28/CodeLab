import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import type { DevSessionInfo, DevTerminalClientMessage, DevTerminalServerMessage } from "./types";

const execFileAsync = promisify(execFile);

export const GIT_BASE_DIR = process.env.GIT_REPOS_DIR
  ? resolve(process.env.GIT_REPOS_DIR)
  : join(process.cwd(), ".codelab-git-repos");

const IDLE_CONTAINER_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes idle timeout

export interface DevSession {
  sessionId: string;
  projectId: string;
  userId: string;
  title: string;
  createdAt: number;
  lastActiveAt: number;
  child: ChildProcess;
  containerName: string;
  sockets: Set<WebSocket>;
  ownerSocket?: WebSocket;
  historyBuffer: string[];
}

const devSessions = new Map<string, DevSession>();
const projectContainers = new Map<string, { containerName: string; idleTimer?: NodeJS.Timeout }>();

export function sanitizeProjectId(projectId: string): string {
  return (projectId || "").replace(/[^a-zA-Z0-9_-]/g, "");
}

export function getProjectDevContainerName(projectId: string): string {
  const safeId = sanitizeProjectId(projectId);
  return `codelab-dev-${safeId}`;
}

export function getProjectDevRepoDir(projectId: string): string {
  const safe = sanitizeProjectId(projectId);
  if (!safe) {
    throw new Error("Invalid project ID.");
  }
  const baseDir = process.env.GIT_REPOS_DIR
    ? resolve(process.env.GIT_REPOS_DIR)
    : GIT_BASE_DIR;
  const targetDir = resolve(baseDir, safe);
  if (!targetDir.startsWith(resolve(baseDir))) {
    throw new Error("Invalid project repository path traversal.");
  }
  mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

/**
 * Checks if the dev environment docker image is available, falling back to node:22-alpine.
 */
let cachedDevImage: string | null = null;
export async function getDevImage(): Promise<string> {
  if (cachedDevImage) return cachedDevImage;
  try {
    const { stdout } = await execFileAsync("docker", ["images", "-q", "codelab-dev-env:latest"]);
    if (stdout.trim()) {
      cachedDevImage = "codelab-dev-env:latest";
      return cachedDevImage;
    }
  } catch {
    // Docker check failed or image not found
  }
  cachedDevImage = "node:22-alpine";
  return cachedDevImage;
}

/**
 * Ensures the project has a running, persistent development container.
 */
export async function ensureProjectDevContainer(projectId: string): Promise<string> {
  const safeId = sanitizeProjectId(projectId);
  const containerName = `codelab-dev-${safeId}`;

  // Clear any existing idle stop timer
  const existing = projectContainers.get(projectId);
  if (existing?.idleTimer) {
    clearTimeout(existing.idleTimer);
    existing.idleTimer = undefined;
  }

  // Verify Docker is accessible before attempting container actions
  try {
    await execFileAsync("docker", ["version"], { timeout: 4000 });
  } catch {
    throw new Error(
      "Docker daemon is not running or accessible. Please ensure Docker is running to use the development terminal.",
    );
  }

  // Check if container exists and is running (with loopback port bindings, writable /home/developer, and >=2GB memory)
  try {
    const { stdout } = await execFileAsync("docker", [
      "inspect",
      "-f",
      "{{.State.Running}} {{.HostConfig.Memory}} {{json .HostConfig.PortBindings}} {{json .HostConfig.Tmpfs}}",
      containerName,
    ]);
    const trimmed = stdout.trim();
    const parts = trimmed.split(" ");
    const isRunning = parts[0] === "true";
    const memoryBytes = Number(parts[1] || "0");
    const hasPortBindings = trimmed.includes("3000/tcp");
    const hasWritableHome = trimmed.includes("uid=1000") && trimmed.includes("size=1g");
    const hasEnoughMemory = memoryBytes >= 2 * 1024 * 1024 * 1024;
    if (hasPortBindings && hasWritableHome && hasEnoughMemory) {
      if (isRunning) {
        projectContainers.set(projectId, { containerName });
        return containerName;
      }
      // Container exists but stopped: start it
      await execFileAsync("docker", ["start", containerName]);
      projectContainers.set(projectId, { containerName });
      return containerName;
    }
    // Legacy container without preview port bindings, writable /home/developer, or 2GB memory: recreate cleanly
    await execFileAsync("docker", ["rm", "-f", containerName]).catch(() => {});
  } catch {
    // Container does not exist, create it
  }

  const repoDir = getProjectDevRepoDir(projectId);
  const devImage = await getDevImage();

  // Remove any stale stopped container with this name
  try {
    await execFileAsync("docker", ["rm", "-f", containerName]);
  } catch {
    // ignore
  }

  // Bind common development server ports strictly to host loopback ephemeral ports
  // so macOS/Windows Docker VMs can proxy traffic securely via `docker port` without exposing 0.0.0.0.
  const previewPorts = [3000, 3001, 3002, 3003, 5173, 5174, 5000, 8000, 8080, 4200, 8888];
  const portArgs = previewPorts.flatMap((p) => ["-p", `127.0.0.1::${p}`]);

  // Launch hardened persistent container with sleep / tail as PID 1
  const dockerArgs = [
    "run",
    "-d",
    "--name",
    containerName,
    "--security-opt",
    "no-new-privileges:true",
    "--memory",
    "2g",
    "--memory-swap",
    "3g",
    "--cpus",
    "2",
    "--pids-limit",
    "256",
    ...portArgs,
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=512m",
    "--tmpfs",
    "/home/developer:rw,nosuid,uid=1000,gid=1000,mode=0755,size=1g",
    "-v",
    `${repoDir}:/workspace:rw`,
    "-w",
    "/workspace",
    "-u",
    "1000:1000",
    devImage,
    "tail",
    "-f",
    "/dev/null",
  ];

  await execFileAsync("docker", dockerArgs);
  projectContainers.set(projectId, { containerName });
  return containerName;
}

/**
 * Creates a new interactive shell session inside the project's development container.
 */
export async function createDevTerminalSession(params: {
  projectId: string;
  userId: string;
  sessionId?: string;
  title?: string;
  cols?: number;
  rows?: number;
}): Promise<DevSession> {
  const { projectId, userId, cols = 80, rows = 24 } = params;
  const sessionId = params.sessionId || `term_${randomBytes(8).toString("hex")}`;
  const title = params.title || "bash";

  const containerName = await ensureProjectDevContainer(projectId);

  // Use pty-bridge.py if python3 is available for true PTY allocation
  const ptyBridgePath = join(__dirname, "pty-bridge.py");
  const hasPtyBridge = existsSync(ptyBridgePath);

  let child: ChildProcess;

  const dockerExecArgs = [
    "exec",
    "-i",
    ...(hasPtyBridge ? ["-t"] : []),
    "-u",
    "1000:1000",
    "-w",
    "/workspace",
    "-e",
    "TERM=xterm-256color",
    "-e",
    "HOME=/home/developer",
    "-e",
    "npm_config_cache=/home/developer/.npm",
    "-e",
    "PORT=3001",
    "-e",
    `COLUMNS=${cols}`,
    "-e",
    `LINES=${rows}`,
    "-e",
    "PS1=\\[\\033[32m\\]codelab\\[\\033[0m\\]:\\[\\033[34m\\]\\w\\[\\033[0m\\]$ ",
    containerName,
    "/bin/sh",
    "-c",
    "if command -v node >/dev/null 2>&1; then export PORT=$(node -e 'const net=require(\"net\");(async()=>{for(let p=3001;p<=3020;p++){const ok=await new Promise(r=>{const s=net.createServer();s.once(\"error\",()=>r(false));s.listen(p,\"0.0.0.0\",()=>s.close(()=>r(true)));});if(ok){console.log(p);return;}}console.log(3001);})();'); fi; if command -v bash >/dev/null 2>&1; then exec bash --norc -i; else exec sh -i; fi",
  ];

  if (hasPtyBridge) {
    child = spawn("python3", [ptyBridgePath, "docker", ...dockerExecArgs], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, COLUMNS: String(cols), LINES: String(rows) },
    });
  } else {
    child = spawn("docker", dockerExecArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, COLUMNS: String(cols), LINES: String(rows) },
    });
  }

  const session: DevSession = {
    sessionId,
    projectId,
    userId,
    title,
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    child,
    containerName,
    sockets: new Set(),
    historyBuffer: [],
  };

  devSessions.set(sessionId, session);

  // Stream output to history buffer and attached WebSockets
  const handleOutput = (data: Buffer | string) => {
    const text = typeof data === "string" ? data : data.toString("utf8");
    session.lastActiveAt = Date.now();

    // Cap history buffer
    if (session.historyBuffer.length < 2000) {
      session.historyBuffer.push(text);
    } else {
      session.historyBuffer.shift();
      session.historyBuffer.push(text);
    }

    const msg: DevTerminalServerMessage = { type: "stdout", data: text };
    const serialized = JSON.stringify(msg);

    for (const socket of session.sockets) {
      if (socket.readyState === 1) {
        socket.send(serialized);
      }
    }
  };

  child.stdout?.on("data", handleOutput);
  child.stderr?.on("data", handleOutput);

  child.on("error", (err) => {
    const errorText = `\r\n\x1b[31m[Terminal Process Error: ${err.message}]\x1b[0m\r\n`;
    const msg: DevTerminalServerMessage = { type: "stderr", data: errorText };
    for (const socket of session.sockets) {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(msg));
      }
    }
    devSessions.delete(sessionId);
    checkProjectIdle(projectId);
  });

  child.on("close", (exitCode) => {
    const msg: DevTerminalServerMessage = { type: "exit", exitCode: exitCode ?? 0 };
    const serialized = JSON.stringify(msg);

    for (const socket of session.sockets) {
      if (socket.readyState === 1) {
        socket.send(serialized);
      }
    }

    devSessions.delete(sessionId);
    checkProjectIdle(projectId);
  });

  return session;
}

/**
 * Attaches a WebSocket to an active development terminal session.
 */
export function attachDevTerminalSocket(
  sessionId: string,
  ws: WebSocket,
  options?: { userId?: string; isProjectOwner?: boolean },
): { ok: boolean; error?: string; session?: DevSession } {
  const session = devSessions.get(sessionId);
  if (!session) {
    return { ok: false, error: "Terminal session not found or already closed." };
  }

  const isOwner = Boolean(
    options?.isProjectOwner || (options?.userId && session.userId && options.userId === session.userId),
  );
  const mode: "owner" | "observer" = isOwner ? "owner" : "observer";

  session.sockets.add(ws);
  if (isOwner) {
    session.ownerSocket = ws;
  }

  // Send session metadata
  const metaMsg: DevTerminalServerMessage = {
    type: "session",
    sessionId: session.sessionId,
    title: session.title,
    mode,
  };
  ws.send(JSON.stringify(metaMsg));

  // Replay history buffer
  for (const chunk of session.historyBuffer) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "stdout", data: chunk }));
    }
  }

  // Listen to client messages
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8")) as DevTerminalClientMessage;
      if (msg.type === "stdin") {
        if (mode === "observer") return; // Read-only observers cannot type
        session.lastActiveAt = Date.now();
        session.child.stdin?.write(msg.data);
      } else if (msg.type === "signal") {
        if (mode === "observer") return;
        if (msg.signal === "SIGINT") {
          // Send Ctrl+C sequence or kill signal
          session.child.stdin?.write("\x03");
          session.child.kill("SIGINT");
        } else if (msg.signal === "SIGTERM") {
          session.child.kill("SIGTERM");
        }
      } else if (msg.type === "resize") {
        // Send ANSI window resize command: \x1b[8;<rows>;<cols>t
        const resizeSeq = `\x1b[8;${msg.rows};${msg.cols}t`;
        session.child.stdin?.write(resizeSeq);
      } else if (msg.type === "rename") {
        session.title = msg.title;
        // Broadcast new title
        const renameMsg: DevTerminalServerMessage = {
          type: "session",
          sessionId: session.sessionId,
          title: session.title,
          mode,
        };
        for (const s of session.sockets) {
          if (s.readyState === 1) s.send(JSON.stringify(renameMsg));
        }
      }
    } catch {
      // ignore malformed client message
    }
  });

  ws.on("close", () => {
    session.sockets.delete(ws);
    if (session.ownerSocket === ws) {
      session.ownerSocket = undefined;
    }
  });

  return { ok: true, session };
}

export function getDevSession(sessionId: string): DevSession | undefined {
  return devSessions.get(sessionId);
}

export function listProjectDevSessions(projectId: string): DevSessionInfo[] {
  const result: DevSessionInfo[] = [];
  for (const session of devSessions.values()) {
    if (session.projectId === projectId) {
      result.push({
        sessionId: session.sessionId,
        projectId: session.projectId,
        title: session.title,
        createdAt: session.createdAt,
      });
    }
  }
  return result;
}

export function renameDevTerminalSession(arg1: string, arg2: string, arg3?: string): DevSessionInfo | null {
  const sessionId = arg3 ? arg2 : arg1;
  const title = arg3 ? arg3 : arg2;
  const session = devSessions.get(sessionId);
  if (!session) return null;
  session.title = title.trim();
  return {
    sessionId: session.sessionId,
    projectId: session.projectId,
    title: session.title,
    createdAt: session.createdAt,
  };
}

export function closeDevTerminalSession(arg1: string, arg2?: string): boolean {
  const sessionId = arg2 || arg1;
  const session = devSessions.get(sessionId);
  if (!session) return false;

  try {
    session.child.kill("SIGKILL");
  } catch {
    // ignore
  }

  for (const socket of session.sockets) {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify({ type: "exit", exitCode: 0 }));
      socket.close(1000, "Session closed");
    }
  }

  devSessions.delete(sessionId);
  checkProjectIdle(session.projectId);
  return true;
}

function checkProjectIdle(projectId: string) {
  const activeForProject = listProjectDevSessions(projectId);
  if (activeForProject.length === 0) {
    const existing = projectContainers.get(projectId);
    if (existing && !existing.idleTimer) {
      existing.idleTimer = setTimeout(async () => {
        try {
          await execFileAsync("docker", ["stop", existing.containerName]);
        } catch {
          // ignore
        }
        projectContainers.delete(projectId);
      }, IDLE_CONTAINER_TIMEOUT_MS);
    }
  }
}

export async function cleanupAllDevContainers(): Promise<void> {
  for (const session of devSessions.values()) {
    try {
      session.child.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
  devSessions.clear();

  for (const [, entry] of projectContainers) {
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    try {
      await execFileAsync("docker", ["stop", entry.containerName]);
    } catch {
      // ignore
    }
  }
  projectContainers.clear();
}
