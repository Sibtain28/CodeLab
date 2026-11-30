import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { UserProfileView } from "@/components/profile/user-profile-view";
import { getCurrentUser } from "@/server/dal";
import { getDb } from "@/server/db";
import { getDetailedGitHubProfile, listGitHubRepositories } from "@/server/github";
import { listProjects } from "@/server/projects";
import type { ProjectSummary } from "@/lib/projects";
import type { GitHubRepository } from "@/server/github";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  return {
    title: `@${username} — CodeLab Profile`,
  };
}

async function UserProfileContent({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  await connection();
  const { username } = await params;
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    redirect(`/login?next=/profile/${encodeURIComponent(username)}`);
  }

  // Find user by name, account ID or email prefix
  const db = getDb();
  let targetUser = await db.user.findFirst({
    where: {
      OR: [
        { name: { equals: username, mode: "insensitive" } },
        { email: { startsWith: `${username}@`, mode: "insensitive" } },
      ],
    },
  });

  if (!targetUser) {
    // Check if matching accountId in Account table
    const account = await db.account.findFirst({
      where: {
        providerId: "github",
        accountId: { equals: username, mode: "insensitive" },
      },
      include: { user: true },
    });
    if (account?.user) {
      targetUser = account.user;
    }
  }

  if (!targetUser) {
    notFound();
  }

  const [profile, repoRes, userProjects] = await Promise.all([
    getDetailedGitHubProfile(targetUser.id).catch(() => ({ connected: false })),
    listGitHubRepositories(targetUser.id).catch(() => ({ ok: false, repositories: [] })),
    listProjects(targetUser).catch(() => [] as ProjectSummary[]),
  ]);

  const repositories: GitHubRepository[] = repoRes.ok && repoRes.repositories ? repoRes.repositories : [];

  return (
    <UserProfileView
      user={{ id: targetUser.id, name: targetUser.name, email: targetUser.email }}
      profile={profile}
      repositories={repositories}
      projects={userProjects}
    />
  );
}

export default function UserProfileByUsernamePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-canvas text-fg-subtle text-[13px]">
          Loading profile...
        </div>
      }
    >
      <UserProfileContent params={params} />
    </Suspense>
  );
}
