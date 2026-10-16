import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { ResendConfirmationForm } from "@/components/forms/resend-confirmation-form";
import { readConfirmationEmail } from "@/lib/auth/confirmation-hint";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("checkEmail") };
}

export default async function CheckEmailPage() {
  await redirectIfAuthenticated();
  const t = await getTranslations("auth.checkEmail");
  const email = await readConfirmationEmail();

  return (
    <LoginExperience variant="register" title={t("title")} lede={t("lede")}>
      <ResendConfirmationForm initialEmail={email} />
    </LoginExperience>
  );
}
