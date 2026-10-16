import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
import { ConfirmEmailLinkForm } from "@/components/auth/confirm-email-link-form";
import { EmailLinkFallback } from "@/components/auth/email-link-fallback";
import { LoginExperience } from "@/components/auth/login-experience";
import { Alert } from "@/components/ui/alert";
import {
  normalizeAuthError,
  recoveryErrorPath,
  withAuthError,
} from "@/lib/auth/links";
import { isRecoveryEmailLink, parseRecoveryPortal } from "@/lib/auth/recovery";
import { readRecoveryIntent } from "@/lib/auth/recovery-intent";
import { authRoutes } from "@/lib/constants/routes";
import loginStyles from "@/components/forms/login-form.module.css";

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
    from?: string;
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
  const storedIntent = await readRecoveryIntent();
  const portal = parseRecoveryPortal(params.from) ?? storedIntent?.portal ?? "student";
  const isRecovery = isRecoveryEmailLink({
    type: params.type,
    next: params.next,
    hasIntent: Boolean(storedIntent),
  });
  const t = await getTranslations("auth.callback");

  if (normalized) {
    redirect(
      isRecovery
        ? recoveryErrorPath(normalized, portal)
        : withAuthError(authRoutes.login, normalized),
    );
  }

  const hasLink = Boolean(params.code || params.token_hash);

  return (
    <LoginExperience
      variant={isRecovery ? "recovery" : "register"}
      tone={isRecovery ? portal : "student"}
      title={isRecovery ? t("resetTitle") : t("confirmTitle")}
      lede={t("openOnce")}
    >
      <AuthHashCatcher />
      <div className={loginStyles.card}>
        {hasLink ? <Alert variant="info">{t("hold")}</Alert> : null}
        {hasLink ? (
          <ConfirmEmailLinkForm
            code={params.code}
            tokenHash={params.token_hash}
            type={params.type}
            next={params.next}
            from={params.from}
            label={isRecovery ? t("continueReset") : t("continueAccount")}
          />
        ) : (
          <EmailLinkFallback isRecovery={isRecovery} portal={portal} />
        )}
      </div>
    </LoginExperience>
  );
}
