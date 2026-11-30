"use server";

import { z } from "zod";
import { SetupRequiredError } from "../config";
import { AccessError, requireProjectAccess } from "../dal";
import {
  commitStaged,
  createBranch,
  deleteBranch,
  getCommitDetails,
  getCommitHistory,
  getFileDiff,
  getProjectGitStatus,
  initGitRepository,
  listBranches,
  restoreFileFromCommit,
  stageAll,
  stageFiles,
  switchBranch,
  unstageAll,
  unstageFiles,
  type FileDiffResult,
  type GitCommitItem,
  type GitStatusResult,
} from "../git";

function accessMessage(error: unknown): string {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again.";
    if (error.reason === "forbidden") return "You do not have permission to modify this repository (Viewer role is read-only).";
    return "Project not found.";
  }
  if (error instanceof Error) return error.message;
  return "An unexpected Git operation error occurred.";
}

const projectIdSchema = z.string().max(64);
const filePathSchema = z.string().min(1).max(500);
const branchNameSchema = z.string().min(1).max(100);

export async function getGitStatusAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  status?: GitStatusResult;
  error?: string;
}> {
  const parsed = projectIdSchema.safeParse(projectIdInput);
  if (!parsed.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data);
    const status = await getProjectGitStatus(projectId);
    return { ok: true, status };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function initGitRepoAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  branch?: string;
  error?: string;
}> {
  const parsed = projectIdSchema.safeParse(projectIdInput);
  if (!parsed.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data, { write: true });
    const res = await initGitRepository(projectId);
    if (!res.ok) {
      return { ok: false, error: res.error || "Failed to initialize Git repository." };
    }
    return { ok: true, branch: res.branch };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const stageFilesSchema = z.object({
  projectId: projectIdSchema,
  paths: z.array(filePathSchema).min(1),
});

export async function stageFilesAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = stageFilesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    await stageFiles(projectId, parsed.data.paths);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function stageAllAction(projectIdInput: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = projectIdSchema.safeParse(projectIdInput);
  if (!parsed.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data, { write: true });
    await stageAll(projectId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function unstageFilesAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = stageFilesSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    await unstageFiles(projectId, parsed.data.paths);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function unstageAllAction(projectIdInput: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = projectIdSchema.safeParse(projectIdInput);
  if (!parsed.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data, { write: true });
    await unstageAll(projectId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const commitSchema = z.object({
  projectId: projectIdSchema,
  message: z.string().min(1, "Commit message cannot be empty.").max(1000, "Commit message too long."),
});

export async function commitAction(input: unknown): Promise<{
  ok: boolean;
  commit?: { hash: string; shortHash: string; branch: string };
  error?: string;
}> {
  const parsed = commitSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid commit data." };
  }

  try {
    const { projectId, user } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const author = {
      name: user.name || "CodeLab User",
      email: user.email || "user@codelab.local",
    };
    const commit = await commitStaged(projectId, parsed.data.message, author);
    return { ok: true, commit };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const getFileDiffSchema = z.object({
  projectId: projectIdSchema,
  path: filePathSchema,
  staged: z.boolean().optional(),
  commitHash: z.string().regex(/^[a-f0-9]{7,40}$/i, "Invalid commit hash.").optional(),
});

export async function getFileDiffAction(input: unknown): Promise<{
  ok: boolean;
  diff?: FileDiffResult;
  error?: string;
}> {
  const parsed = getFileDiffSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid diff query." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId);
    const diff = await getFileDiff(projectId, {
      path: parsed.data.path,
      staged: parsed.data.staged,
      commitHash: parsed.data.commitHash,
    });
    return { ok: true, diff };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const historySchema = z.object({
  projectId: projectIdSchema,
  limit: z.number().int().min(1).max(100).optional(),
});

export async function getCommitHistoryAction(input: unknown): Promise<{
  ok: boolean;
  commits?: GitCommitItem[];
  error?: string;
}> {
  const parsed = historySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid history query." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId);
    const commits = await getCommitHistory(projectId, parsed.data.limit ?? 50);
    return { ok: true, commits };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const commitDetailsSchema = z.object({
  projectId: projectIdSchema,
  commitHash: z.string().regex(/^[a-f0-9]{7,40}$/i, "Invalid commit hash."),
});

export async function getCommitDetailsAction(input: unknown): Promise<{
  ok: boolean;
  details?: {
    commit: GitCommitItem;
    files: { path: string; status: "modified" | "added" | "deleted" }[];
  };
  error?: string;
}> {
  const parsed = commitDetailsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid commit query." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId);
    const details = await getCommitDetails(projectId, parsed.data.commitHash);
    return { ok: true, details };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function listBranchesAction(projectIdInput: unknown): Promise<{
  ok: boolean;
  current?: string;
  branches?: string[];
  error?: string;
}> {
  const parsed = projectIdSchema.safeParse(projectIdInput);
  if (!parsed.success) {
    return { ok: false, error: "Invalid project ID." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data);
    const result = await listBranches(projectId);
    return { ok: true, current: result.current, branches: result.branches };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const branchActionSchema = z.object({
  projectId: projectIdSchema,
  branchName: branchNameSchema,
});

export async function createBranchAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = branchActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid branch name." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    await createBranch(projectId, parsed.data.branchName);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function switchBranchAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = branchActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid branch name." };
  }

  try {
    const { projectId, user } = await requireProjectAccess(parsed.data.projectId, { write: true });
    await switchBranch(projectId, parsed.data.branchName, user.id);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

export async function deleteBranchAction(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = branchActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid branch name." };
  }

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    await deleteBranch(projectId, parsed.data.branchName);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}

const restoreFileSchema = z.object({
  projectId: projectIdSchema,
  filePath: filePathSchema,
  commitHash: z.string().regex(/^[a-f0-9]{7,40}$/i, "Invalid commit hash."),
});

export async function restoreFileAction(input: unknown): Promise<{
  ok: boolean;
  restored?: { content: string; version: number };
  error?: string;
}> {
  const parsed = restoreFileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid restore parameters." };
  }

  try {
    const { projectId, user } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const restored = await restoreFileFromCommit(
      projectId,
      parsed.data.filePath,
      parsed.data.commitHash,
      user.id,
    );
    return { ok: true, restored };
  } catch (error) {
    return { ok: false, error: accessMessage(error) };
  }
}
