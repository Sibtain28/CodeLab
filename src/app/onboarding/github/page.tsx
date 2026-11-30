import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { GitHubOnboardingView } from "@/components/auth/github-onboarding-view";
import { getCurrentUser } from "@/server/dal";
import { getGitHubConnectionStatus } from "@/server/github";

export const metadata: Metadata = {
  title: "Import GitHub Repository — CodeLab",
  description: "Select and import your GitHub repositories into CodeLab",
};

async function GitHubOnboarding() {
  await connection();
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?next=/onboarding/github");
  }

  const status = await getGitHubConnectionStatus(user.id);

  return (
    <GitHubOnboardingView
      user={{ id: user.id, name: user.name, email: user.email }}
      initialStatus={status}
    />
  );
}

export default function GitHubOnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-canvas text-fg-subtle text-[13px]">
          Loading repositories...
        </div>
      }
    >
      <GitHubOnboarding />
    </Suspense>
  );
}
