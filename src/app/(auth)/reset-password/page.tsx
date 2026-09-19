import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { ResetPasswordForm } from "@/components/forms/reset-password-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("resetPassword") };
}

export default async function ResetPasswordPage() {
  const auth = await getOptionalAuth();
  const t = await getTranslations("auth.reset");

  return (
    <AuthShell>
      <AuthIntro eyebrow={t("eyebrow")} title={t("title")} lede={t("lede")} />
      <div className="mt-6">
        {auth ? (
          <ResetPasswordForm />
        ) : (
          <div className="space-y-4">
            <Alert variant="error">{t("missingLink")}</Alert>
            <Button href={authRoutes.forgotPassword} className="w-full">
              {t("requestNew")}
            </Button>
          </div>
        )}
      </div>
    </AuthShell>
  );
}
