const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase());
}

/**
 * Resolves the WebSocket base URL for the CodeLab runner service.
 *
 * - In production: uses `runnerWsUrl` (from server env `NEXT_PUBLIC_RUNNER_WS_URL` /
 *   `RUNNER_WS_URL` / `RUNNER_URL`), converting `https://` -> `wss://` and `http://` -> `ws://`.
 *   Returns `null` if no non-local runner URL is configured in production.
 * - In local development: falls back to `${wsProto}//${window.location.hostname}:4000`.
 */
export function resolveRunnerWsBaseUrl(runnerWsUrl?: string | null): string | null {
  const configured =
    runnerWsUrl?.trim() ||
    (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_RUNNER_WS_URL?.trim() : "") ||
    "";

  const onLoopbackPage =
    typeof window !== "undefined" ? isLoopbackHost(window.location.hostname || "localhost") : false;

  if (configured) {
    const normalized = configured
      .replace(/^https:\/\//i, "wss://")
      .replace(/^http:\/\//i, "ws://")
      .replace(/\/+$/, "");

    try {
      const parsed = new URL(normalized);
      if (isLoopbackHost(parsed.hostname) && !onLoopbackPage && typeof window !== "undefined") {
        return null;
      }
    } catch {
      // keep normalized if relative/unexpected
    }

    return normalized;
  }

  if (typeof window !== "undefined" && onLoopbackPage) {
    const host = window.location.hostname || "localhost";
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${host}:4000`;
  }

  return null;
}
