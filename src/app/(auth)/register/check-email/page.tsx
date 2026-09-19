import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { Alert } from "@/components/ui/alert";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";
import loginStyles from "@/components/forms/login-form.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("checkEmail") };
}

export default async function CheckEmailPage() {
  await redirectIfAuthenticated();
  const t = await getTranslations("auth.checkEmail");

  return (
    <LoginExperience variant="register" title={t("title")} lede={t("lede")}>
      <div className={loginStyles.card}>
        <Alert variant="info">{t("info")}</Alert>
        <Link href={authRoutes.login} className={loginStyles.submit}>
          {t("back")}
        </Link>
      </div>
      <p className={loginStyles.footer}>
        {t("wrongEmail")}{" "}
        <Link href={authRoutes.register} className={loginStyles.inlineLink}>
          {t("registerAgain")}
        </Link>
      </p>
    </LoginExperience>
  );
}
