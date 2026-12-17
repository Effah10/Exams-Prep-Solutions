import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { RegisterForm } from "@/components/forms/register-form";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { parsePaidPlanSlug } from "@/lib/billing/plans";
import { pathAfterAuth } from "@/lib/billing/pending-plan";
import { getOptionalAuth } from "@/lib/auth/require-user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("register") };
}

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const params = await searchParams;
  const plan = parsePaidPlanSlug(params.plan);
  const auth = await getOptionalAuth();
  if (auth?.profile.isActive) {
    redirect(await pathAfterAuth(auth.profile.role, plan ? `/student/plans/review?plan=${plan}` : null));
  }
  await redirectIfAuthenticated();
  if (plan && (await cookies()).get("eps_pending_plan")?.value !== plan) {
    redirect(`/auth/plan?plan=${plan}&to=register`);
  }

  return (
    <LoginExperience variant="register">
      <RegisterForm />
    </LoginExperience>
  );
}
