import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { ConfirmEmailLinkForm } from "@/components/auth/confirm-email-link-form";
import { EmailLinkFallback } from "@/components/auth/email-link-fallback";
import {
  normalizeAuthError,
  recoveryErrorPath,
  withAuthError,
} from "@/lib/auth/links";
import { hasRecoveryIntent } from "@/lib/auth/recovery-intent";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Continue sign-in",
};

export default async function AuthCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{
    code?: string;
    token_hash?: string;
    type?: string;
    next?: string;
    error?: string;
    error_code?: string;
    error_description?: string;
  }>;
}) {
  const params = await searchParams;
  const normalized = normalizeAuthError(
    params.error,
    params.error_code,
    params.error_description,
  );
  const recoveryIntent = await hasRecoveryIntent();
  const isRecovery =
    params.type === "recovery" ||
    params.next === authRoutes.resetPassword ||
    recoveryIntent;

  if (normalized) {
    redirect(
      isRecovery
        ? recoveryErrorPath(normalized)
        : withAuthError(authRoutes.login, normalized),
    );
  }

  const hasLink = Boolean(params.code || params.token_hash);

  return (
    <AuthShell>
      <AuthHashCatcher />
      <div className="space-y-4">
        <AuthIntro
          eyebrow="Secure link"
          title={isRecovery ? "Reset your password" : "Confirm your email"}
        />
        {hasLink ? (
          <>
            <p className="text-sm leading-6 text-muted">
              Open this page once, then continue. Email apps sometimes open links
              automatically, which can expire them.
            </p>
            <ConfirmEmailLinkForm
              code={params.code}
              tokenHash={params.token_hash}
              type={params.type}
              next={params.next}
              label={isRecovery ? "Continue to password reset" : "Continue to your account"}
            />
          </>
        ) : (
          <EmailLinkFallback isRecovery={isRecovery} />
        )}
      </div>
    </AuthShell>
  );
}
