import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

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

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("callback") };
}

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
  const t = await getTranslations("auth.callback");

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
          eyebrow={t("eyebrow")}
          title={isRecovery ? t("resetTitle") : t("confirmTitle")}
        />
        {hasLink ? (
          <>
            <p className="text-sm leading-6 text-muted">{t("openOnce")}</p>
            <ConfirmEmailLinkForm
              code={params.code}
              tokenHash={params.token_hash}
              type={params.type}
              next={params.next}
              label={isRecovery ? t("continueReset") : t("continueAccount")}
            />
          </>
        ) : (
          <EmailLinkFallback isRecovery={isRecovery} />
        )}
      </div>
    </AuthShell>
  );
}
