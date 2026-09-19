import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { RegisterForm } from "@/components/forms/register-form";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { appConfig } from "@/lib/config";
import { authRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("register") };
}

export default async function RegisterPage() {
  await redirectIfAuthenticated();
  const t = await getTranslations("auth.register");

  return (
    <AuthShell>
      <AuthIntro
        eyebrow={t("eyebrow", { trialDays: appConfig.trialDays })}
        title={t("title")}
        lede={t("lede")}
      />
      <div className="mt-6">
        <RegisterForm />
      </div>
      <p className="mt-5 text-sm text-muted">
        {t("already")}{" "}
        <Link href={authRoutes.login} className="font-medium text-sea-blue hover:underline">
          {t("login")}
        </Link>
      </p>
    </AuthShell>
  );
}
