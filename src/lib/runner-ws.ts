/**
 * Resolves the WebSocket base URL for the CodeLab runner service.
 *
 * - In production (e.g. Vercel + Render/Fly/VPS), uses `runnerWsUrl` (derived
 *   from `NEXT_PUBLIC_RUNNER_WS_URL`, `RUNNER_WS_URL`, or `RUNNER_URL` with
 *   `http(s)://` converted to `ws(s)://`).
 * - In local development, falls back to `${wsProto}//${window.location.hostname}:4000`.
 */
export function resolveRunnerWsBaseUrl(runnerWsUrl?: string | null): string {
  const configured =
    runnerWsUrl?.trim() ||
    (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_RUNNER_WS_URL?.trim() : "") ||
    "";

  if (configured) {
    return configured
      .replace(/^https:\/\//i, "wss://")
      .replace(/^http:\/\//i, "ws://")
      .replace(/\/+$/, "");
  }

  if (typeof window !== "undefined") {
    const host = window.location.hostname || "localhost";
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${host}:4000`;
  }

  return "ws://127.0.0.1:4000";
}
