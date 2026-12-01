import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  ensureProjectDevContainer,
  getProjectDevContainerName,
  getProjectDevRepoDir,
  sanitizeProjectId,
} from "./dev-session";
import type { DevServerInfo, DevServerStatus } from "./types";

const execFileAsync = promisify(execFile);

interface ManagedDevServer {
  projectId: string;
  status: DevServerStatus;
  port: number;
  command: string;
  detectedPorts: number[];
  startedAt?: number;
  error?: string;
  logs: string[];
  child?: ChildProcess;
  checkTimer?: NodeJS.Timeout;
}

const managedServers = new Map<string, ManagedDevServer>();
const MAX_LOG_LINES = 300;

/**
 * Auto-detects the web development command and default port based on project files.
 */
export function detectProjectDevCommand(projectId: string): { command: string; port: number } {
  try {
    const repoDir = getProjectDevRepoDir(projectId);
    const pkgPath = join(repoDir, "package.json");

    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        const scripts = pkg.scripts || {};

        if (scripts.dev) {
          const isVite = typeof scripts.dev === "string" && scripts.dev.includes("vite");
          return { command: "npm run dev", port: isVite ? 5173 : 3000 };
        }
        if (scripts.start) {
          return { command: "npm start", port: 3000 };
        }
        if (scripts.serve) {
          return { command: "npm run serve", port: 3000 };
        }
      } catch {
        // Fall back to default
      }
    }

    // Static website: index.html present
    if (existsSync(join(repoDir, "index.html"))) {
      return { command: "python3 -m http.server 3000 --bind 0.0.0.0", port: 3000 };
    }

    // Python web app: app.py or main.py
    if (existsSync(join(repoDir, "app.py"))) {
      return { command: "python3 app.py", port: 5000 };
    }
    if (existsSync(join(repoDir, "main.py"))) {
      return { command: "python3 main.py", port: 8000 };
    }
  } catch {
    // Ignore errors in file reading
  }

  return { command: "npm run dev", port: 3000 };
}

/**
 * Parses ports from container stdout / stderr log lines.
 */
function extractPortsFromText(text: string): number[] {
  const ports = new Set<number>();
  // Match patterns like "localhost:3000", "0.0.0.0:5173", "port 8080", "http://...:3000"
  const regexes = [
    /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|port)[:\s]+(\d{3,5})/gi,
    /http:\/\/[^\s:]+:(\d{3,5})/gi,
    /serving\s+(?:on|at)\s+.*?:(\d{3,5})/gi,
  ];

  for (const regex of regexes) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const p = parseInt(match[1], 10);
      if (p > 80 && p < 65535) {
        ports.add(p);
      }
    }
  }

  return Array.from(ports);
}

/**
 * Checks if a TCP port is open and listening inside the Docker container.
 */
export async function isPortListeningInContainer(
  containerName: string,
  port: number,
): Promise<boolean> {
  try {
    // Test loopback TCP port inside container without requiring Python
    const probeCmd = `if command -v python3 >/dev/null 2>&1; then python3 -c "import socket,sys; s=socket.socket(); s.settimeout(0.5); res=s.connect_ex(('127.0.0.1', ${port})); s.close(); sys.exit(0 if res==0 else 1)"; elif command -v node >/dev/null 2>&1; then node -e "const s=require('net').connect(${port},'127.0.0.1'); s.on('connect',()=>process.exit(0)); s.on('error',()=>process.exit(1)); setTimeout(()=>process.exit(1),500);"; else nc -z 127.0.0.1 ${port}; fi`;
    await execFileAsync("docker", ["exec", containerName, "/bin/sh", "-c", probeCmd]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects all open listening TCP ports in the container.
 */
export async function detectListeningPorts(containerName: string): Promise<number[]> {
  try {
    // Run ss or netstat inside container
    const { stdout } = await execFileAsync("docker", [
      "exec",
      containerName,
      "/bin/sh",
      "-c",
      "cat /proc/net/tcp /proc/net/tcp6 2>/dev/null",
    ]);

    const ports = new Set<number>();
    const lines = stdout.split("\n");
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      // State '0A' in /proc/net/tcp is TCP_LISTEN
      if (parts.length >= 4 && parts[3] === "0A") {
        const localAddr = parts[1];
        const hexPort = localAddr.split(":")[1];
        if (hexPort) {
          const port = parseInt(hexPort, 16);
          if (port > 80 && port < 65535) {
            ports.add(port);
          }
        }
      }
    }
    return Array.from(ports);
  } catch {
    return [];
  }
}

/**
 * Starts the development server for a project inside its persistent container.
 */
export async function startDevServer(
  projectId: string,
  options?: { command?: string; port?: number },
): Promise<DevServerInfo> {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) {
    throw new Error("Invalid project ID.");
  }

  // If already running or starting, stop it first to restart cleanly
  const existing = managedServers.get(projectId);
  if (existing?.child) {
    await stopDevServer(projectId);
  }

  const containerName = await ensureProjectDevContainer(projectId);
  const detected = detectProjectDevCommand(projectId);
  const command = (options?.command || detected.command).trim();
  const port = options?.port || detected.port;

  const server: ManagedDevServer = {
    projectId,
    status: "starting",
    port,
    command,
    detectedPorts: [port],
    startedAt: Date.now(),
    logs: [`[CodeLab] Starting development server: ${command} on port ${port}...`],
  };
  managedServers.set(projectId, server);

  // Spawn command inside container via docker exec (fallback gracefully from /bin/bash to /bin/sh)
  const shellCmd = `if [ -x /bin/bash ]; then exec /bin/bash -lc "${command.replace(/"/g, '\\"')}"; else exec /bin/sh -lc "${command.replace(/"/g, '\\"')}"; fi`;
  const child = spawn("docker", [
    "exec",
    "-i",
    "-u",
    "1000:1000",
    "-w",
    "/workspace",
    "-e",
    "HOME=/home/developer",
    "-e",
    "npm_config_cache=/home/developer/.npm",
    "-e",
    `PORT=${port}`,
    "-e",
    "HOST=0.0.0.0",
    "-e",
    "BROWSER=none",
    "-e",
    "CI=true",
    containerName,
    "/bin/sh",
    "-c",
    shellCmd,
  ]);

  server.child = child;

  const appendLog = (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    for (const line of lines) {
      server.logs.push(line);
      if (server.logs.length > MAX_LOG_LINES) {
        server.logs.shift();
      }
    }

    // Check for detected port in output
    const extracted = extractPortsFromText(text);
    for (const ep of extracted) {
      if (!server.detectedPorts.includes(ep)) {
        server.detectedPorts.push(ep);
        // If port was 3000 default but output says 5173 (Vite), update port!
        if (server.status === "starting" && (server.port === 3000 || server.port === 8080)) {
          server.port = ep;
        }
      }
    }
  };

  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);

  child.on("error", (err) => {
    server.status = "error";
    server.error = err.message;
    server.logs.push(`[CodeLab] Error launching server: ${err.message}`);
    if (server.checkTimer) clearInterval(server.checkTimer);
  });

  child.on("exit", (code, signal) => {
    if (server.checkTimer) clearInterval(server.checkTimer);
    if (server.status !== "stopped") {
      if (code !== 0 && code !== null) {
        server.status = "error";
        server.error = `Process exited with code ${code}`;
        server.logs.push(`[CodeLab] Server exited unexpectedly with code ${code}.`);
      } else {
        server.status = "stopped";
        server.logs.push(`[CodeLab] Server stopped (${signal || "exit 0"}).`);
      }
    }
  });

  // Start periodic readiness checks
  let checks = 0;
  server.checkTimer = setInterval(async () => {
    checks++;
    if (server.status !== "starting") {
      if (server.checkTimer) clearInterval(server.checkTimer);
      return;
    }

    // Try primary port
    const isListening = await isPortListeningInContainer(containerName, server.port);
    if (isListening) {
      server.status = "running";
      server.logs.push(`[CodeLab] Development server is ready and listening on port ${server.port}!`);
      if (server.checkTimer) clearInterval(server.checkTimer);
      return;
    }

    // Also check any other detected ports
    for (const altPort of server.detectedPorts) {
      if (altPort !== server.port) {
        const altListening = await isPortListeningInContainer(containerName, altPort);
        if (altListening) {
          server.port = altPort;
          server.status = "running";
          server.logs.push(`[CodeLab] Development server is ready and listening on port ${altPort}!`);
          if (server.checkTimer) clearInterval(server.checkTimer);
          return;
        }
      }
    }

    // Timeout after 60 seconds of waiting
    if (checks >= 60) {
      if (server.checkTimer) clearInterval(server.checkTimer);
      if (server.status === "starting") {
        server.status = "error";
        server.error = `Server started but port ${server.port} did not respond within 60 seconds.`;
        server.logs.push(`[CodeLab] Timeout: port ${server.port} not responding.`);
      }
    }
  }, 1000);

  return getDevServerStatus(projectId);
}

/**
 * Stops the running development server for a project.
 */
export async function stopDevServer(projectId: string): Promise<DevServerInfo> {
  const server = managedServers.get(projectId);
  if (!server) {
    return {
      projectId,
      status: "stopped",
      port: 3000,
      command: "",
      detectedPorts: [],
      logs: [],
    };
  }

  if (server.checkTimer) {
    clearInterval(server.checkTimer);
    server.checkTimer = undefined;
  }

  server.status = "stopped";

  if (server.child) {
    try {
      server.child.kill("SIGTERM");
      setTimeout(() => {
        try {
          server.child?.kill("SIGKILL");
        } catch {}
      }, 1500);
    } catch {}
    server.child = undefined;
  }

  // Also clean up any orphan processes inside the container listening on that port
  try {
    const containerName = getProjectDevContainerName(projectId);
    const killScript = `fuser -k ${server.port}/tcp 2>/dev/null || pkill -f "${server.command.split(" ")[0]}" 2>/dev/null || true`;
    await execFileAsync("docker", ["exec", containerName, "/bin/sh", "-c", killScript]);
  } catch {
    // Ignore cleanup errors
  }

  server.logs.push("[CodeLab] Server stopped by user.");
  return getDevServerStatus(projectId);
}

/**
 * Restarts the development server for a project.
 */
export async function restartDevServer(
  projectId: string,
  options?: { command?: string; port?: number },
): Promise<DevServerInfo> {
  const existing = managedServers.get(projectId);
  const command = options?.command || existing?.command;
  const port = options?.port || existing?.port;

  await stopDevServer(projectId);
  await new Promise((r) => setTimeout(r, 600));
  return await startDevServer(projectId, { command, port });
}

/**
 * Returns the current status of the project's development server.
 */
export function getDevServerStatus(projectId: string): DevServerInfo {
  const server = managedServers.get(projectId);
  if (!server) {
    const detected = detectProjectDevCommand(projectId);
    return {
      projectId,
      status: "stopped",
      port: detected.port,
      command: detected.command,
      detectedPorts: [detected.port],
      logs: [],
    };
  }

  return {
    projectId: server.projectId,
    status: server.status,
    port: server.port,
    command: server.command,
    detectedPorts: server.detectedPorts,
    startedAt: server.startedAt,
    error: server.error,
    logs: [...server.logs],
  };
}

/**
 * Checks live status and syncs any background listening ports.
 */
export async function checkAndSyncDevServerStatus(projectId: string): Promise<DevServerInfo> {
  const current = getDevServerStatus(projectId);
  try {
    const containerName = getProjectDevContainerName(projectId);
    const openPorts = await detectListeningPorts(containerName);

    if (openPorts.length > 0) {
      const webPorts = openPorts.filter((p) => p !== 4000 && p !== 1234);
      for (const p of webPorts) {
        if (!current.detectedPorts.includes(p)) {
          current.detectedPorts.push(p);
        }
      }

      if (webPorts.length > 0) {
        const preferredPorts = [3001, 3002, 3003, 5173, 5174, 8080, 8000, 5000, 4200];
        const non3000Ports = webPorts.filter((p) => p !== 3000);
        const candidates = non3000Ports.length > 0 ? non3000Ports : webPorts;
        const matchedPort =
          candidates.includes(current.port) && current.port !== 3000
            ? current.port
            : preferredPorts.find((p) => candidates.includes(p)) ?? candidates[0];

        if (current.status !== "running" || current.port !== matchedPort) {
          current.port = matchedPort;
          current.status = "running";
          const server = managedServers.get(projectId);
          if (server) {
            server.port = matchedPort;
            server.status = "running";
          }
        }
      }
    } else if (current.status === "running") {
      // Check if current port is still listening
      const stillOpen = await isPortListeningInContainer(containerName, current.port);
      if (!stillOpen) {
        current.status = "stopped";
        const server = managedServers.get(projectId);
        if (server) {
          server.status = "stopped";
        }
      }
    }
  } catch {
    // Docker check failed or container not ready
  }

  return current;
}
