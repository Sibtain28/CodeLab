import "server-only";

import { spawn } from "node:child_process";
import { join } from "node:path";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "0.0.0.0", "::1", "[::1]"]);

export function isProductionEnvironment(): boolean {
  return process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
}

export function isLocalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return (
      rawUrl.includes("127.0.0.1") ||
      rawUrl.includes("localhost") ||
      rawUrl.includes("0.0.0.0")
    );
  }
}

/**
 * Resolves the configured runner HTTP base URL.
 * In production, returns "" if RUNNER_URL is unset rather than silently falling back to 127.0.0.1:4000.
 */
export function getRunnerUrl(): string {
  const configured = process.env.RUNNER_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return isProductionEnvironment() ? "" : "http://127.0.0.1:4000";
}

export const RUNNER_URL = getRunnerUrl();

const globalForRunner = globalThis as unknown as {
  __codelabRunnerStartPromise?: Promise<boolean> | null;
};

/**
 * Checks whether the development runner service is reachable via its /health endpoint.
 */
async function isRunnerHealthy(runnerUrl: string): Promise<boolean> {
  if (!runnerUrl) return false;
  try {
    const res = await fetch(`${runnerUrl}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ensures the CodeLab development & execution runner is available.
 * - In production: validates RUNNER_URL is configured and non-local (never spawns localhost).
 * - In local development: auto-spawns `tsx runner/index.ts` on 127.0.0.1:4000 if not running.
 */
export async function ensureRunnerAvailable(): Promise<{ ok: boolean; error?: string }> {
  const runnerUrl = getRunnerUrl();
  const isProd = isProductionEnvironment();

  if (!runnerUrl) {
    return {
      ok: false,
      error:
        "RUNNER_URL is not configured in production. Deploy the CodeLab runner on a Docker-capable Linux host and set RUNNER_URL and RUNNER_SECRET in Vercel.",
    };
  }

  const local = isLocalUrl(runnerUrl);
  if (isProd && local) {
    return {
      ok: false,
      error: `RUNNER_URL (${runnerUrl}) points to localhost in production. Set RUNNER_URL in Vercel to your hosted runner service URL.`,
    };
  }

  if (await isRunnerHealthy(runnerUrl)) {
    return { ok: true };
  }

  if (!local) {
    return {
      ok: false,
      error: `Hosted development runner at ${runnerUrl} is unreachable. Verify the runner service is running and accessible.`,
    };
  }

  // Local development only: auto-spawn runner/index.ts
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
        const parsedUrl = new URL(runnerUrl);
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
          if (await isRunnerHealthy(runnerUrl)) {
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
      error: `Development runner service at ${runnerUrl} failed to start automatically. Please run "npm run dev:all" or "npm run runner".`,
    };
  }

  return { ok: true };
}
