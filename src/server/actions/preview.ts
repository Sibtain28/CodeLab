"use server";

import { z } from "zod";
import type { DevServerInfo } from "../../../runner/types";
import { SetupRequiredError } from "../config";
import { AccessError, requireProjectAccess } from "../dal";
import { syncDatabaseToDisk } from "../git";
import { ensureRunnerAvailable, RUNNER_URL } from "../runner-supervisor";

const RUNNER_SECRET =
  process.env.RUNNER_SECRET || process.env.BETTER_AUTH_SECRET || "codelab-runner-dev-secret";

function accessMessage(error: unknown): string {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again.";
    if (error.reason === "forbidden") {
      return "You do not have permission to manage the development server (Viewer role is read-only).";
    }
    return "Project not found.";
  }
  if (error instanceof Error) return error.message;
  return "An unexpected server error occurred.";
}

const projectIdSchema = z.string().max(64);

export async function startDevServerAction(
  projectIdInput: unknown,
  options?: { command?: string; port?: number },
): Promise<{
  ok: boolean;
  server?: DevServerInfo;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data, { write: true });

    // Sync database files to disk first so latest edits are available to dev server
    try {
      await syncDatabaseToDisk(projectId);
    } catch {
      // Non-fatal if DB sync encounters issue
    }

    const runnerReady = await ensureRunnerAvailable();
    if (!runnerReady.ok) {
      return { ok: false, error: runnerReady.error || "Development runner is unreachable." };
    }

    const runnerRes = await fetch(`${RUNNER_URL}/dev/server/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Runner-Secret": RUNNER_SECRET,
      },
      body: JSON.stringify({
        projectId,
        command: options?.command,
        port: options?.port,
      }),
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Runner responded with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; server: DevServerInfo; error?: string };
    if (!json.ok || !json.server) {
      return { ok: false, error: json.error || "Failed to start development server." };
    }

    return { ok: true, server: json.server };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function stopDevServerAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  server?: DevServerInfo;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data, { write: true });

    const runnerReady = await ensureRunnerAvailable();
    if (!runnerReady.ok) {
      return { ok: false, error: runnerReady.error || "Development runner is unreachable." };
    }

    const runnerRes = await fetch(`${RUNNER_URL}/dev/server/stop`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Runner-Secret": RUNNER_SECRET,
      },
      body: JSON.stringify({ projectId }),
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Runner responded with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; server: DevServerInfo; error?: string };
    if (!json.ok || !json.server) {
      return { ok: false, error: json.error || "Failed to stop development server." };
    }

    return { ok: true, server: json.server };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function restartDevServerAction(
  projectIdInput: unknown,
  options?: { command?: string; port?: number },
): Promise<{
  ok: boolean;
  server?: DevServerInfo;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data, { write: true });

    try {
      await syncDatabaseToDisk(projectId);
    } catch {
      // Non-fatal
    }

    const runnerReady = await ensureRunnerAvailable();
    if (!runnerReady.ok) {
      return { ok: false, error: runnerReady.error || "Development runner is unreachable." };
    }

    const runnerRes = await fetch(`${RUNNER_URL}/dev/server/restart`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Runner-Secret": RUNNER_SECRET,
      },
      body: JSON.stringify({
        projectId,
        command: options?.command,
        port: options?.port,
      }),
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Runner responded with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; server: DevServerInfo; error?: string };
    if (!json.ok || !json.server) {
      return { ok: false, error: json.error || "Failed to restart development server." };
    }

    return { ok: true, server: json.server };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function getDevServerStatusAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  server?: DevServerInfo;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data);

    const runnerReady = await ensureRunnerAvailable();
    if (!runnerReady.ok) {
      return { ok: false, error: runnerReady.error || "Development runner is unreachable." };
    }

    const runnerRes = await fetch(`${RUNNER_URL}/dev/server/status?projectId=${projectId}`, {
      method: "GET",
      headers: {
        "X-Runner-Secret": RUNNER_SECRET,
      },
      cache: "no-store",
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Runner responded with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; server: DevServerInfo; error?: string };
    if (!json.ok || !json.server) {
      return { ok: false, error: json.error || "Failed to get development server status." };
    }

    return { ok: true, server: json.server };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}
