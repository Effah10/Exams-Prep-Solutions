import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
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
    <div className="flex min-h-full flex-col bg-[linear-gradient(180deg,#eef6f4_0%,#f4f8f7_28%,#f4f8f7_100%)]">
      <AuthHashCatcher />
      <main id="main-content" className="mx-auto flex w-full max-w-md flex-1 items-start px-4 py-12">
        <div className="w-full overflow-hidden rounded-xl border border-border bg-white shadow-[0_1px_2px_rgba(18,49,58,0.06)]">
          <div className="h-1 bg-sea-blue" aria-hidden="true" />
          <div className="space-y-4 p-6">
            <h1 className="text-xl font-semibold text-foreground">
              {isRecovery ? "Reset your password" : "Confirm your email"}
            </h1>
            {hasLink ? (
              <>
                <p className="text-sm leading-6 text-muted">
                  Open this page once, then continue. Email apps sometimes open
                  links automatically, which can expire them.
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
        </div>
      </main>
    </div>
  );
}
