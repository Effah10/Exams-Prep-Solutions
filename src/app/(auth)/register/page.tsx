import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { RegisterForm } from "@/components/forms/register-form";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("register") };
}

export default async function RegisterPage() {
  await redirectIfAuthenticated();

  return (
    <LoginExperience variant="register">
      <RegisterForm />
    </LoginExperience>
  );
}
