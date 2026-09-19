import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("checkEmail") };
}

export default async function CheckEmailPage() {
  await redirectIfAuthenticated();
  const t = await getTranslations("auth.checkEmail");

  return (
    <AuthShell>
      <AuthIntro eyebrow={t("eyebrow")} title={t("title")} lede={t("lede")} />
      <div className="mt-5">
        <Alert variant="info">{t("info")}</Alert>
      </div>
      <div className="mt-6">
        <Button href={authRoutes.login} variant="secondary" className="w-full">
          {t("back")}
        </Button>
      </div>
      <p className="mt-5 text-sm text-muted">
        {t("wrongEmail")}{" "}
        <Link href={authRoutes.register} className="font-medium text-sea-blue hover:underline">
          {t("registerAgain")}
        </Link>
      </p>
    </AuthShell>
  );
}
