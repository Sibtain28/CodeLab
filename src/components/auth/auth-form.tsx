"use client";

import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { GitHubIcon } from "@/components/dashboard/github-dialogs";
import { Button } from "@/components/ui/button";
import { Field, inputClasses } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { signIn, signUp, signInWithGitHubAction, type AuthFormState } from "@/server/actions/auth";

export function AuthForm({
  mode,
  next,
  disabled = false,
}: {
  mode: "sign-in" | "sign-up";
  next?: string;
  disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<AuthFormState | null, FormData>(
    mode === "sign-in" ? signIn : signUp,
    null,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [gitHubLoading, setGitHubLoading] = useState(false);
  const [gitHubError, setGitHubError] = useState<string | null>(null);

  const errors = state?.fieldErrors ?? {};
  const isSignUp = mode === "sign-up";
  const query = next ? `?next=${encodeURIComponent(next)}` : "";

  const handleGitHubAuth = async () => {
    if (disabled || gitHubLoading) return;
    setGitHubLoading(true);
    setGitHubError(null);
    try {
      const res = await signInWithGitHubAction(next || "/onboarding/github");
      if (res.ok && res.url) {
        window.location.href = res.url;
      } else {
        setGitHubError(res.error || "GitHub authentication is currently unavailable.");
      }
    } catch (err) {
      setGitHubError(err instanceof Error ? err.message : "Failed to sign in with GitHub.");
    } finally {
      setGitHubLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Continue with GitHub Button */}
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="w-full flex items-center justify-center gap-2 border border-line bg-panel hover:bg-hover text-fg font-medium shadow-xs"
        disabled={gitHubLoading || disabled}
        onClick={handleGitHubAuth}
      >
        {gitHubLoading ? (
          <LoaderCircle className="h-4 w-4 animate-spin mr-1.5" />
        ) : (
          <GitHubIcon className="h-4 w-4 text-fg" />
        )}
        <span>Continue with GitHub</span>
      </Button>

      {gitHubError && (
        <div className="rounded-[8px] bg-danger/[0.06] p-2.5 text-[12px] leading-relaxed text-danger ring-1 ring-inset ring-danger/20">
          {gitHubError}
        </div>
      )}

      {/* Or Divider */}
      <div className="relative my-2 flex items-center justify-center">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-line" />
        </div>
        <div className="relative bg-panel px-3 font-mono text-[11px] uppercase tracking-wider text-fg-subtle">
          or continue with email
        </div>
      </div>

      <form action={action} noValidate className="space-y-4" aria-describedby={state?.error ? "auth-error" : undefined}>
      {next && <input type="hidden" name="next" value={next} />}

      {state?.error && (
        <p id="auth-error" role="alert" className="rounded-[8px] bg-danger/[0.06] px-3 py-2.5 text-[13px] leading-5 text-danger ring-1 ring-inset ring-danger/20">
          {state.error}
        </p>
      )}

      {isSignUp && (
        <Field label="Name" htmlFor="name" error={errors.name}>
          <input
            id="name"
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            defaultValue={state?.values?.name}
            aria-invalid={!!errors.name}
            className={cn(inputClasses, "h-10", errors.name && "border-danger/60")}
          />
        </Field>
      )}

      <Field label="Email" htmlFor="email" error={errors.email}>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          maxLength={254}
          defaultValue={state?.values?.email}
          aria-invalid={!!errors.email}
          className={cn(inputClasses, "h-10", errors.email && "border-danger/60")}
        />
      </Field>

      <Field
        label="Password"
        htmlFor="password"
        error={errors.password}
        hint={isSignUp ? "At least 8 characters." : undefined}
      >
        <div className="relative">
          <input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete={isSignUp ? "new-password" : "current-password"}
            required
            minLength={isSignUp ? 8 : undefined}
            maxLength={128}
            aria-invalid={!!errors.password}
            className={cn(inputClasses, "h-10 pr-10", errors.password && "border-danger/60")}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            className="absolute right-1 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-hover hover:text-fg"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </Field>

      <Button type="submit" variant="primary" size="lg" className="w-full" disabled={pending || disabled}>
        {pending && <LoaderCircle className="h-4 w-4 animate-spin" />}
        {isSignUp ? (pending ? "Creating account…" : "Create account") : pending ? "Signing in…" : "Sign in"}
      </Button>

      <p className="pt-1 text-center text-[13px] text-fg-subtle">
        {isSignUp ? "Already have an account? " : "New to CodeLab? "}
        <Link
          href={`${isSignUp ? "/login" : "/signup"}${query}`}
          className="font-medium text-accent underline-offset-4 hover:underline"
        >
          {isSignUp ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
    </div>
  );
}
