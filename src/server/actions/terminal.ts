"use server";

import { z } from "zod";
import type { DevSessionInfo } from "../../../runner/types";
import { SetupRequiredError } from "../config";
import { AccessError, requireProjectAccess } from "../dal";
import { syncDatabaseToDisk, syncDiskToDatabase } from "../git";
import { ensureRunnerAvailable, RUNNER_URL } from "../runner-supervisor";
import { signTerminalToken } from "../terminal-token";

const RUNNER_SECRET =
  process.env.RUNNER_SECRET || process.env.BETTER_AUTH_SECRET || "codelab-runner-dev-secret";

function accessMessage(error: unknown): string {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again.";
    if (error.reason === "forbidden") {
      return "You do not have permission to use the interactive terminal (Viewer role is read-only).";
    }
    return "Project not found.";
  }
  if (error instanceof Error) return error.message;
  return "An unexpected terminal error occurred.";
}

const projectIdSchema = z.string().max(64);
const sessionIdSchema = z.string().min(1).max(128);
const titleSchema = z.string().trim().min(1).max(50);

export async function createTerminalSessionAction(
  projectIdInput: unknown,
  titleInput?: unknown,
): Promise<{
  ok: boolean;
  session?: DevSessionInfo;
  token?: string;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }
  const title = typeof titleInput === "string" ? titleInput.slice(0, 50) : undefined;

  try {
    const { user, projectId, role } = await requireProjectAccess(parsedPid.data, { write: true });

    // Sync database files to disk first so they are immediately visible in the container
    try {
      await syncDatabaseToDisk(projectId);
    } catch {
      // Non-fatal if DB sync encounters issue
    }

    const runnerReady = await ensureRunnerAvailable();
    if (!runnerReady.ok) {
      return {
        ok: false,
        error: runnerReady.error || `Development runner service is unreachable at ${RUNNER_URL}.`,
      };
    }

    let runnerRes: Response;
    try {
      runnerRes = await fetch(`${RUNNER_URL}/dev/session/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Runner-Secret": RUNNER_SECRET,
        },
        body: JSON.stringify({ projectId, userId: user.id, title }),
      });
    } catch {
      return {
        ok: false,
        error: `Development runner service is unreachable at ${RUNNER_URL}. Please start the runner using "npm run runner" or "npm run dev:all".`,
      };
    }

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Runner responded with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; session: DevSessionInfo; error?: string };
    if (!json.ok || !json.session) {
      return { ok: false, error: json.error || "Failed to create terminal session." };
    }

    const token = signTerminalToken(
      {
        uid: user.id,
        pid: projectId,
        sessionId: json.session.sessionId,
        isProjectOwner: role === "OWNER",
        canWrite: true,
        exp: Date.now() + 24 * 60 * 60 * 1000,
      },
      RUNNER_SECRET,
    );

    return { ok: true, session: json.session, token };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function listTerminalSessionsAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  sessions?: DevSessionInfo[];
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
      return { ok: true, sessions: [] };
    }

    const runnerRes = await fetch(
      `${RUNNER_URL}/dev/session/list?projectId=${encodeURIComponent(projectId)}`,
      {
        headers: {
          "X-Runner-Secret": RUNNER_SECRET,
        },
      },
    );

    if (!runnerRes.ok) {
      return { ok: true, sessions: [] };
    }

    const json = (await runnerRes.json()) as { ok: boolean; sessions?: DevSessionInfo[] };
    return { ok: true, sessions: json.sessions || [] };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function getTerminalSessionTokenAction(
  projectIdInput: unknown,
  sessionIdInput: unknown,
): Promise<{
  ok: boolean;
  token?: string;
  canWrite?: boolean;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  const parsedSid = sessionIdSchema.safeParse(sessionIdInput);
  if (!parsedPid.success || !parsedSid.success) {
    return { ok: false, error: "Invalid parameters." };
  }

  try {
    const { user, projectId, role } = await requireProjectAccess(parsedPid.data);
    const canWrite = role === "OWNER" || role === "EDITOR";

    const token = signTerminalToken(
      {
        uid: user.id,
        pid: projectId,
        sessionId: parsedSid.data,
        isProjectOwner: role === "OWNER",
        canWrite,
        exp: Date.now() + 24 * 60 * 60 * 1000,
      },
      RUNNER_SECRET,
    );

    return { ok: true, token, canWrite };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function closeTerminalSessionAction(
  projectIdInput: unknown,
  sessionIdInput: unknown,
): Promise<{
  ok: boolean;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  const parsedSid = sessionIdSchema.safeParse(sessionIdInput);
  if (!parsedPid.success || !parsedSid.success) {
    return { ok: false, error: "Invalid parameters." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data, { write: true });

    await ensureRunnerAvailable();

    const runnerRes = await fetch(`${RUNNER_URL}/dev/session/close`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Runner-Secret": RUNNER_SECRET,
      },
      body: JSON.stringify({ projectId, sessionId: parsedSid.data }),
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Failed with HTTP ${runnerRes.status}` };
    }

    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function renameTerminalSessionAction(
  projectIdInput: unknown,
  sessionIdInput: unknown,
  titleInput: unknown,
): Promise<{
  ok: boolean;
  session?: DevSessionInfo;
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  const parsedSid = sessionIdSchema.safeParse(sessionIdInput);
  const parsedTitle = titleSchema.safeParse(titleInput);
  if (!parsedPid.success || !parsedSid.success || !parsedTitle.success) {
    return { ok: false, error: "Invalid parameters." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsedPid.data, { write: true });

    await ensureRunnerAvailable();

    const runnerRes = await fetch(`${RUNNER_URL}/dev/session/rename`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Runner-Secret": RUNNER_SECRET,
      },
      body: JSON.stringify({
        projectId,
        sessionId: parsedSid.data,
        title: parsedTitle.data,
      }),
    });

    if (!runnerRes.ok) {
      const errJson = (await runnerRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: errJson.error || `Failed with HTTP ${runnerRes.status}` };
    }

    const json = (await runnerRes.json()) as { ok: boolean; session?: DevSessionInfo };
    return { ok: true, session: json.session };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function syncTerminalFilesystemAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  files?: { path: string; content: string }[];
  error?: string;
}> {
  const parsedPid = projectIdSchema.safeParse(projectIdInput);
  if (!parsedPid.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { user, projectId } = await requireProjectAccess(parsedPid.data, { write: true });
    const diskFiles = await syncDiskToDatabase(projectId, user.id);
    return { ok: true, files: diskFiles };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}
