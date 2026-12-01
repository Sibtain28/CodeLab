"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultFramework, LANGUAGES, type Language, VISIBILITIES } from "@/lib/projects";
import { SetupRequiredError } from "../config";
import { AccessError, getCurrentUser } from "../dal";
import { getDb } from "../db";
import { cloneGitHubRepository } from "../git";
import {
  connectGitHubWithToken,
  disconnectGitHub,
  getDetailedGitHubProfile,
  getGitHubAccount,
  getGitHubConnectionStatus,
  listGitHubRepositories,
  type DetailedGitHubProfile,
  type GitHubConnectionStatus,
  type GitHubRepository,
} from "../github";
import { visibilityToDb } from "../projects";

function accessMessage(error: unknown): string {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again.";
    if (error.reason === "forbidden") return "You do not have permission for this action.";
    return "Not found.";
  }
  if (error instanceof Error) return error.message;
  return "An unexpected error occurred.";
}

export async function getGitHubStatusAction(): Promise<{
  ok: boolean;
  status?: GitHubConnectionStatus;
  oauthConfigured?: boolean;
  error?: string;
}> {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const status = await getGitHubConnectionStatus(user.id);
    const oauthConfigured = Boolean(
      process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim(),
    );
    return { ok: true, status, oauthConfigured };
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}

export async function getDetailedGitHubProfileAction(): Promise<{
  ok: boolean;
  profile?: DetailedGitHubProfile;
  error?: string;
}> {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const profile = await getDetailedGitHubProfile(user.id);
    return { ok: true, profile };
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}

const tokenSchema = z.string().trim().min(1, "Please enter a token.");

export async function connectGitHubAction(tokenInput: unknown): Promise<{
  ok: boolean;
  username?: string;
  avatarUrl?: string;
  error?: string;
}> {
  const parsed = tokenSchema.safeParse(tokenInput);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message };
  }

  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const res = await connectGitHubWithToken(user.id, parsed.data);
    if (!res.ok || !res.user) {
      return { ok: false, error: res.error || "Failed to connect to GitHub." };
    }

    revalidatePath("/dashboard");
    return {
      ok: true,
      username: res.user.login,
      avatarUrl: res.user.avatar_url,
    };
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}

export async function disconnectGitHubAction(): Promise<{
  ok: boolean;
  error?: string;
}> {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const res = await disconnectGitHub(user.id);
    revalidatePath("/dashboard");
    return res;
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}

export async function listGitHubRepositoriesAction(): Promise<{
  ok: boolean;
  repositories?: GitHubRepository[];
  error?: string;
}> {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const res = await listGitHubRepositories(user.id);
    return res;
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}

const importSchema = z.object({
  cloneUrl: z.string().url("Invalid repository URL."),
  repoFullName: z.string().min(1),
  projectName: z.string().trim().optional(),
  description: z.string().trim().optional(),
  language: z.enum(LANGUAGES).optional(),
  visibility: z.enum(VISIBILITIES).optional(),
});

function detectLanguage(repoLanguage: string | null | undefined): Language {
  if (!repoLanguage) return "TypeScript";
  const lower = repoLanguage.toLowerCase();
  if (lower.includes("type")) return "TypeScript";
  if (lower.includes("java") && !lower.includes("script")) return "TypeScript";
  if (lower.includes("script")) return "JavaScript";
  if (lower.includes("py")) return "Python";
  if (lower.includes("go")) return "Go";
  if (lower.includes("rust")) return "Rust";
  return "TypeScript";
}

function sanitizeSlug(name: string): string {
  let base = name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base.length < 3) {
    base = base ? `${base}-repo` : "imported-repo";
  }
  base = base.slice(0, 40).replace(/-+$/, "");
  if (base.length < 3) {
    base = "imported-repo";
  }
  return base;
}

export async function importGitHubRepositoryAction(input: unknown): Promise<{
  ok: boolean;
  projectId?: string;
  error?: string;
}> {
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message };
  }

  try {
    const user = await getCurrentUser();
    if (!user) throw new AccessError("unauthenticated");

    const account = await getGitHubAccount(user.id);
    const token = account?.accessToken || undefined;

    const { cloneUrl, repoFullName, description } = parsed.data;
    const repoName = repoFullName.split("/").pop() || "imported-project";
    const rawName = parsed.data.projectName || repoName;
    const slugName = sanitizeSlug(rawName);

    const language = parsed.data.language || detectLanguage(null);
    const visibility = parsed.data.visibility || "private";

    const db = getDb();

    // Check name collision for user's owned projects
    let finalName = slugName;
    const existing = await db.project.findUnique({
      where: { ownerId_name: { ownerId: user.id, name: finalName } },
    });
    if (existing) {
      const prefix = slugName.replace(/-+$/, "").slice(0, 32).replace(/-+$/, "");
      finalName = `${prefix}-${Date.now().toString().slice(-4)}`;
    }

    // Create project container in DB
    const project = await db.project.create({
      data: {
        name: finalName,
        description: description || `Imported from GitHub: ${repoFullName}`,
        language,
        framework: defaultFramework[language] || "",
        visibility: visibilityToDb[visibility],
        ownerId: user.id,
        members: {
          create: {
            userId: user.id,
            role: "OWNER",
          },
        },
      },
      select: { id: true },
    });

    // Clone into project repo folder
    const cloneRes = await cloneGitHubRepository(project.id, cloneUrl, user.id, token);
    if (!cloneRes.ok) {
      // Clean up project on clone failure
      await db.project.delete({ where: { id: project.id } }).catch(() => {});
      const rawError = cloneRes.error || "";
      if (
        rawError.includes("could not read Username") ||
        rawError.includes("Authentication failed") ||
        rawError.includes("Repository not found") ||
        rawError.includes("403") ||
        rawError.includes("401")
      ) {
        return {
          ok: false,
          error:
            "Could not access repository. If this repository is private, please connect your GitHub account with 'repo' scope. If it is public, verify the URL is correct.",
        };
      }
      return { ok: false, error: cloneRes.error || "Failed to clone GitHub repository." };
    }

    revalidatePath("/dashboard");
    return { ok: true, projectId: project.id };
  } catch (err) {
    return { ok: false, error: accessMessage(err) };
  }
}
