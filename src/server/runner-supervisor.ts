import "server-only";

import { spawn } from "node:child_process";
import { join } from "node:path";

export const RUNNER_URL = process.env.RUNNER_URL || "http://127.0.0.1:4000";

const globalForRunner = globalThis as unknown as {
  __codelabRunnerStartPromise?: Promise<boolean> | null;
};

/**
 * Checks whether the development runner service is reachable via its /health endpoint.
 */
async function isRunnerHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${RUNNER_URL}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ensures the CodeLab development & execution runner (port 4000) is running.
 * If the runner is local and not currently reachable, spawns `tsx runner/index.ts`
 * automatically in the background and waits briefly for it to listen.
 */
export async function ensureRunnerAvailable(): Promise<{ ok: boolean; error?: string }> {
  if (await isRunnerHealthy()) {
    return { ok: true };
  }

  // Only auto-spawn if RUNNER_URL points to local loopback
  const isLocal =
    RUNNER_URL.includes("127.0.0.1") ||
    RUNNER_URL.includes("localhost") ||
    RUNNER_URL.includes("0.0.0.0");

  if (!isLocal) {
    return {
      ok: false,
      error: `Development runner at ${RUNNER_URL} is unreachable.`,
    };
  }

  // Coalesce concurrent startup calls
  if (!globalForRunner.__codelabRunnerStartPromise) {
    globalForRunner.__codelabRunnerStartPromise = (async () => {
      try {
        const cwd = process.cwd();
        const tsxBin = join(
          cwd,
          "node_modules",
          ".bin",
          process.platform === "win32" ? "tsx.cmd" : "tsx",
        );

        const runnerEntry = join(cwd, "runner", "index.ts");
        const parsedUrl = new URL(RUNNER_URL);
        const port = parsedUrl.port || "4000";

        const child = spawn(tsxBin, [runnerEntry], {
          cwd,
          detached: true,
          stdio: "ignore",
          env: {
            ...process.env,
            RUNNER_PORT: port,
            RUNNER_HOST: parsedUrl.hostname || "127.0.0.1",
          },
        });

        child.on("error", (err) => {
          console.error("[runner-supervisor] Failed to spawn runner:", err);
        });

        child.unref();

        // Poll /health for up to 6 seconds
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
          if (await isRunnerHealthy()) {
            return true;
          }
          await new Promise((r) => setTimeout(r, 250));
        }

        return false;
      } catch (err) {
        console.error("[runner-supervisor] Exception spawning runner:", err);
        return false;
      } finally {
        globalForRunner.__codelabRunnerStartPromise = null;
      }
    })();
  }

  const started = await globalForRunner.__codelabRunnerStartPromise;
  if (!started) {
    return {
      ok: false,
      error: `Development runner service at ${RUNNER_URL} failed to start automatically. Please run "npm run dev:all" or "npm run runner".`,
    };
  }

  return { ok: true };
}
