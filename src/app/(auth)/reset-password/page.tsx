import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { ResetPasswordForm } from "@/components/forms/reset-password-form";
import { Alert } from "@/components/ui/alert";
import { canResetPassword, recoveryForgotPath, recoveryLoginPath } from "@/lib/auth/recovery";
import { getRecoverySessionUser } from "@/lib/auth/recovery-intent";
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
  const allowed = canResetPassword({
    hasIntent: Boolean(intent),
    hasUser: Boolean(user),
    query: params,
  });
  const portal = intent?.portal ?? "student";
  const t = await getTranslations("auth.reset");

  return (
    <LoginExperience variant="recovery" tone={portal} title={t("title")} lede={allowed ? t("lede") : t("missingLede")}>
      {allowed ? (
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
