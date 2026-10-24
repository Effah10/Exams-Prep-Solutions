import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { PasswordUpdatedNotice } from "@/components/auth/password-updated-notice";
import { ResetPasswordForm } from "@/components/forms/reset-password-form";
import { Alert } from "@/components/ui/alert";
import { canResetPassword, hasFreshRecoveryLink, recoveryForgotPath, recoveryLoginPath, resetPasswordView } from "@/lib/auth/recovery";
import { getRecoverySessionUser, readPasswordUpdated } from "@/lib/auth/recovery-intent";
import { cn } from "@/utils/cn";
import loginStyles from "@/components/forms/login-form.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("resetPassword") };
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; code?: string; token_hash?: string }>;
}) {
  const params = await searchParams;
  const { intent, user } = await getRecoverySessionUser();
  const updatedPortal = await readPasswordUpdated();
  const allowed = canResetPassword({
    hasIntent: Boolean(intent),
    hasUser: Boolean(user),
    query: params,
  });
  const view = resetPasswordView({
    passwordUpdated: Boolean(updatedPortal),
    allowed,
    freshLink: hasFreshRecoveryLink(params),
  });
  const portal = updatedPortal ?? intent?.portal ?? "student";
  const t = await getTranslations("auth.reset");
  const loginPath = recoveryLoginPath(portal);

  return (
    <LoginExperience variant="recovery" tone={portal} title={t("title")} lede={view === "missing" ? t("missingLede") : t("lede")}>
      {view === "updated" ? (
        <PasswordUpdatedNotice loginPath={loginPath} portal={portal} />
      ) : view === "form" ? (
        <ResetPasswordForm portal={portal} />
      ) : (
        <div className={loginStyles.form}>
          <div className={cn(loginStyles.card, portal === "admin" && loginStyles.adminCard)}>
            <Alert variant="error">{t("missingLink")}</Alert>
            <Link href={recoveryForgotPath(portal)} className={loginStyles.submit}>
              {t("requestNew")}
            </Link>
            <p className={loginStyles.help}>
              <Link href={recoveryLoginPath(portal)} className={loginStyles.inlineLink}>
                {t("returnLogin")}
              </Link>
            </p>
          </div>
        </div>
      )}
    </LoginExperience>
  );
}
