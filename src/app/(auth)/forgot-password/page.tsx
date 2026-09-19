import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { ForgotPasswordForm } from "@/components/forms/forgot-password-form";
import { hasDirtyAuthParams, normalizeAuthError, recoveryErrorPath } from "@/lib/auth/links";
import { isErrorMessageCode } from "@/i18n/error-codes";
import { parseRecoveryPortal } from "@/lib/auth/recovery";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";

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
  const portal = parseRecoveryPortal(params.from) ?? "student";
  const error = normalizeAuthError(params.error, params.error_code, params.error_description);
  const t = await getTranslations("auth.forgot");
  const tErrors = await getTranslations("errors");

  if (hasDirtyAuthParams(params)) {
    redirect(recoveryErrorPath(error ?? "invalid", portal));
  }

  await redirectIfAuthenticated();

  return (
    <LoginExperience variant="recovery" tone={portal} title={t("title")} lede={t("lede")}>
      <ForgotPasswordForm
        portal={portal}
        notice={error ? (isErrorMessageCode(error) ? tErrors(error) : tErrors("invalid")) : undefined}
      />
    </LoginExperience>
  );
}
