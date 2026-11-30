import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { UserProfileView } from "@/components/profile/user-profile-view";
import { requireUser } from "@/server/dal";
import { getDetailedGitHubProfile, listGitHubRepositories } from "@/server/github";
import { listProjects } from "@/server/projects";
import type { ProjectSummary } from "@/lib/projects";
import type { GitHubRepository } from "@/server/github";

export const metadata: Metadata = {
  title: "User Profile — CodeLab",
  description: "View your GitHub profile, connected repositories, and CodeLab projects",
};

async function Profile() {
  await connection();
  const user = await requireUser("/profile");

  const [profile, repoRes, userProjects] = await Promise.all([
    getDetailedGitHubProfile(user.id).catch(() => ({ connected: false })),
    listGitHubRepositories(user.id).catch(() => ({ ok: false, repositories: [] })),
    listProjects(user).catch(() => [] as ProjectSummary[]),
  ]);

  const repositories: GitHubRepository[] = repoRes.ok && repoRes.repositories ? repoRes.repositories : [];

  return (
    <UserProfileView
      user={{ id: user.id, name: user.name, email: user.email }}
      profile={profile}
      repositories={repositories}
      projects={userProjects}
    />
  );
}

export default function ProfilePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-canvas text-fg-subtle text-[13px]">
          Loading profile...
        </div>
      }
    >
      <Profile />
    </Suspense>
  );
}
