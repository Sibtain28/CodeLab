import "server-only";

import { getDb } from "./db";

export interface GitHubUser {
  login: string;
  id: number;
  avatar_url: string;
  name: string | null;
  html_url: string;
}

export interface GitHubRepository {
  id: number;
  name: string;
  fullName: string;
  description: string | null;
  isPrivate: boolean;
  defaultBranch: string;
  cloneUrl: string;
  htmlUrl: string;
  updatedAt: string;
  language: string | null;
}

export interface GitHubConnectionStatus {
  connected: boolean;
  username?: string;
  avatarUrl?: string;
  htmlUrl?: string;
}

export interface DetailedGitHubProfile {
  connected: boolean;
  username?: string;
  name?: string | null;
  bio?: string | null;
  avatarUrl?: string;
  htmlUrl?: string;
  company?: string | null;
  location?: string | null;
  blog?: string | null;
  twitterUsername?: string | null;
  publicRepos?: number;
  followers?: number;
  following?: number;
  createdAt?: string;
}

const GITHUB_API_BASE = "https://api.github.com";

/**
 * Retrieves the stored GitHub account for a user from PostgreSQL.
 */
export async function getGitHubAccount(userId: string) {
  try {
    const db = getDb();
    const account = await db.account.findFirst({
      where: {
        userId,
        providerId: "github",
      },
      select: {
        id: true,
        accountId: true,
        accessToken: true,
        scope: true,
        createdAt: true,
      },
    });

    return account;
  } catch {
    return null;
  }
}

/**
 * Returns safe public GitHub connection information (no access tokens).
 */
export async function getGitHubConnectionStatus(userId: string): Promise<GitHubConnectionStatus> {
  const account = await getGitHubAccount(userId);
  if (!account || !account.accessToken) {
    return { connected: false };
  }

  return {
    connected: true,
    username: account.accountId,
    avatarUrl: `https://github.com/${encodeURIComponent(account.accountId)}.png`,
    htmlUrl: `https://github.com/${encodeURIComponent(account.accountId)}`,
  };
}

/**
 * Retrieves the full public GitHub profile for a user from the GitHub REST API.
 */
export async function getDetailedGitHubProfile(userId: string): Promise<DetailedGitHubProfile> {
  const account = await getGitHubAccount(userId);
  if (!account || !account.accessToken) {
    return { connected: false };
  }

  try {
    const res = await fetch(`${GITHUB_API_BASE}/user`, {
      headers: {
        Authorization: `Bearer ${account.accessToken}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "CodeLab-Cloud-IDE",
      },
      next: { revalidate: 60 },
    });

    if (!res.ok) {
      return {
        connected: true,
        username: account.accountId,
        avatarUrl: `https://github.com/${encodeURIComponent(account.accountId)}.png`,
        htmlUrl: `https://github.com/${encodeURIComponent(account.accountId)}`,
      };
    }

    const data = (await res.json()) as {
      login: string;
      name: string | null;
      bio: string | null;
      avatar_url: string;
      html_url: string;
      company: string | null;
      location: string | null;
      blog: string | null;
      twitter_username: string | null;
      public_repos: number;
      followers: number;
      following: number;
      created_at: string;
    };

    return {
      connected: true,
      username: data.login,
      name: data.name,
      bio: data.bio,
      avatarUrl: data.avatar_url,
      htmlUrl: data.html_url,
      company: data.company,
      location: data.location,
      blog: data.blog,
      twitterUsername: data.twitter_username,
      publicRepos: data.public_repos,
      followers: data.followers,
      following: data.following,
      createdAt: data.created_at,
    };
  } catch {
    return {
      connected: true,
      username: account.accountId,
      avatarUrl: `https://github.com/${encodeURIComponent(account.accountId)}.png`,
      htmlUrl: `https://github.com/${encodeURIComponent(account.accountId)}`,
    };
  }
}

/**
 * Validates a GitHub Personal Access Token (classic or fine-grained) and stores it securely.
 */
export async function connectGitHubWithToken(
  userId: string,
  rawToken: string,
): Promise<{ ok: boolean; user?: GitHubUser; error?: string }> {
  const token = rawToken.trim();
  if (!token) {
    return { ok: false, error: "Please enter a valid GitHub token." };
  }

  try {
    const res = await fetch(`${GITHUB_API_BASE}/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "CodeLab-Cloud-IDE",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      if (res.status === 401) {
        return { ok: false, error: "Invalid or expired GitHub token. Please verify your token." };
      }
      return { ok: false, error: `GitHub API returned error ${res.status}: ${res.statusText}` };
    }

    const githubUser = (await res.json()) as GitHubUser;
    const db = getDb();

    // Check if user already has a github account record
    const existing = await db.account.findFirst({
      where: { userId, providerId: "github" },
    });

    if (existing) {
      await db.account.update({
        where: { id: existing.id },
        data: {
          accountId: githubUser.login,
          accessToken: token,
          scope: "repo,read:user",
          updatedAt: new Date(),
        },
      });
    } else {
      const accountIdGen = `gh_${userId.slice(0, 16)}_${Date.now()}`;
      await db.account.create({
        data: {
          id: accountIdGen,
          userId,
          providerId: "github",
          accountId: githubUser.login,
          accessToken: token,
          scope: "repo,read:user",
        },
      });
    }

    return { ok: true, user: githubUser };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Failed to connect to GitHub." };
  }
}

/**
 * Disconnects GitHub from the user's CodeLab account.
 */
export async function disconnectGitHub(userId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = getDb();
    await db.account.deleteMany({
      where: {
        userId,
        providerId: "github",
      },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Failed to disconnect GitHub." };
  }
}

/**
 * Lists repositories accessible to the connected GitHub account.
 */
export async function listGitHubRepositories(userId: string): Promise<{
  ok: boolean;
  repositories?: GitHubRepository[];
  error?: string;
}> {
  const account = await getGitHubAccount(userId);
  if (!account || !account.accessToken) {
    return { ok: false, error: "GitHub account is not connected. Please connect your GitHub account first." };
  }

  try {
    const res = await fetch(
      `${GITHUB_API_BASE}/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator`,
      {
        headers: {
          Authorization: `Bearer ${account.accessToken}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "CodeLab-Cloud-IDE",
        },
        cache: "no-store",
      },
    );

    if (!res.ok) {
      if (res.status === 401) {
        return { ok: false, error: "GitHub authorization expired. Please reconnect your GitHub account." };
      }
      return { ok: false, error: `GitHub API error: ${res.statusText}` };
    }

    const reposData = (await res.json()) as Array<{
      id: number;
      name: string;
      full_name: string;
      description: string | null;
      private: boolean;
      default_branch: string;
      clone_url: string;
      html_url: string;
      updated_at: string;
      language: string | null;
    }>;

    const repositories: GitHubRepository[] = reposData.map((r) => ({
      id: r.id,
      name: r.name,
      fullName: r.full_name,
      description: r.description,
      isPrivate: r.private,
      defaultBranch: r.default_branch || "main",
      cloneUrl: r.clone_url,
      htmlUrl: r.html_url,
      updatedAt: r.updated_at,
      language: r.language,
    }));

    return { ok: true, repositories };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Failed to list GitHub repositories." };
  }
}

/**
 * Creates a new repository on GitHub on behalf of the user.
 */
export async function createGitHubRepository(
  userId: string,
  params: { name: string; description?: string; isPrivate?: boolean },
): Promise<{ ok: boolean; repo?: GitHubRepository; error?: string }> {
  const account = await getGitHubAccount(userId);
  if (!account || !account.accessToken) {
    return { ok: false, error: "GitHub account is not connected." };
  }

  try {
    const res = await fetch(`${GITHUB_API_BASE}/user/repos`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${account.accessToken}`,
        Accept: "application/vnd.github.v3+json",
        "Content-Type": "application/json",
        "User-Agent": "CodeLab-Cloud-IDE",
      },
      body: JSON.stringify({
        name: params.name,
        description: params.description || "Created with CodeLab IDE",
        private: params.isPrivate ?? true,
        auto_init: false,
      }),
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      return { ok: false, error: errData.message || `Failed to create GitHub repository (${res.status})` };
    }

    const data = (await res.json()) as {
      id: number;
      name: string;
      full_name: string;
      description: string | null;
      private: boolean;
      default_branch: string;
      clone_url: string;
      html_url: string;
      updated_at: string;
      language: string | null;
    };

    return {
      ok: true,
      repo: {
        id: data.id,
        name: data.name,
        fullName: data.full_name,
        description: data.description,
        isPrivate: data.private,
        defaultBranch: data.default_branch || "main",
        cloneUrl: data.clone_url,
        htmlUrl: data.html_url,
        updatedAt: data.updated_at,
        language: data.language,
      },
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Failed to create repository." };
  }
}

/**
 * Parses a GitHub remote URL to extract owner and repository name.
 */
export function parseGitHubRemoteUrl(rawUrl: string): {
  fullName: string;
  owner: string;
  repo: string;
  htmlUrl: string;
} | null {
  if (!rawUrl) return null;
  let clean = rawUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith(".git")) {
    clean = clean.slice(0, -4);
  }

  // Match https://github.com/owner/repo
  const httpsMatch = clean.match(/^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+)$/i);
  if (httpsMatch) {
    const owner = httpsMatch[1];
    const repo = httpsMatch[2];
    return {
      fullName: `${owner}/${repo}`,
      owner,
      repo,
      htmlUrl: `https://github.com/${owner}/${repo}`,
    };
  }

  // Match git@github.com:owner/repo
  const sshMatch = clean.match(/^git@github\.com:([^/]+)\/([^/]+)$/i);
  if (sshMatch) {
    const owner = sshMatch[1];
    const repo = sshMatch[2];
    return {
      fullName: `${owner}/${repo}`,
      owner,
      repo,
      htmlUrl: `https://github.com/${owner}/${repo}`,
    };
  }

  return null;
}

/**
 * Builds safe git execution arguments with standard HTTP Authorization headers.
 */
export function getAuthenticatedGitArgs(token?: string): string[] {
  if (!token) return [];
  // Use basic auth encoding with x-access-token for GitHub HTTPS
  const basicAuth = Buffer.from(`x-access-token:${token}`).toString("base64");
  return ["-c", `http.extraHeader=Authorization: Basic ${basicAuth}`];
}

/**
 * Sanitizes any output or error message to guarantee personal access tokens are never leaked.
 */
export function sanitizeGitOutput(text: string, token?: string): string {
  if (!text) return "";
  let sanitized = text;

  // 1. Redact embedded credentials in URLs (e.g. https://<token>@github.com)
  sanitized = sanitized.replace(/https:\/\/[^@/\s]+@github\.com/gi, "https://[REDACTED_TOKEN]@github.com");

  // 2. Redact specific personal access token string
  if (token && token.length > 4) {
    sanitized = sanitized.replaceAll(token, "[REDACTED_TOKEN]");
  }

  // 3. Redact Authorization header values
  sanitized = sanitized.replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/=]+/gi, "Authorization: Basic [REDACTED]");
  sanitized = sanitized.replace(/Authorization:\s*Bearer\s+[A-Za-z0-9._-]+/gi, "Authorization: Bearer [REDACTED]");

  return sanitized;
}
