import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { ForgotPasswordForm } from "@/components/forms/forgot-password-form";
import { Alert } from "@/components/ui/alert";
import { hasDirtyAuthParams, normalizeAuthError, recoveryErrorPath } from "@/lib/auth/links";
import { isErrorMessageCode } from "@/i18n/error-codes";
import { isRecoveryFromAdmin } from "@/lib/auth/portal-policy";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { adminRoutes, authRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("forgotPassword") };
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; error_code?: string; error_description?: string; from?: string }>;
}) {
  const params = await searchParams;
  const error = normalizeAuthError(params.error, params.error_code, params.error_description);
  const t = await getTranslations("auth.forgot");
  const tErrors = await getTranslations("errors");
  const loginHref = isRecoveryFromAdmin(params.from) ? adminRoutes.login : authRoutes.login;

  if (hasDirtyAuthParams(params)) {
    redirect(recoveryErrorPath(error ?? "invalid"));
  }

  if (!error) {
    await redirectIfAuthenticated();
  }

  return (
    <AuthShell>
      <AuthIntro eyebrow={t("eyebrow")} title={t("title")} lede={t("lede")} />
      <div className="mt-6 space-y-4">
        {error ? (
          <Alert variant="info">{isErrorMessageCode(error) ? tErrors(error) : tErrors("invalid")}</Alert>
        ) : null}
        <ForgotPasswordForm />
      </div>
      <p className="mt-5 text-sm text-muted">
        {t("remembered")}{" "}
        <Link href={loginHref} className="font-medium text-sea-blue hover:underline">
          {t("login")}
        </Link>
      </p>
    </AuthShell>
  );
}
