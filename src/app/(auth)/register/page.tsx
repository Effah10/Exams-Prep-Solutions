import type { Metadata } from "next";
import Link from "next/link";

import { AuthIntro } from "@/components/layouts/auth-shell";
import { RegisterForm } from "@/components/forms/register-form";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { appConfig } from "@/lib/config";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Create account",
};

export default async function RegisterPage() {
  await redirectIfAuthenticated();

  return (
    <>
      <AuthIntro
        eyebrow={`${appConfig.trialDays}-day trial`}
        title="Create your account"
        lede="Register as a student. Admin access is never granted from this form."
      />
      <div className="mt-6">
        <RegisterForm />
      </div>
      <p className="mt-5 text-sm text-muted">
        Already registered?{" "}
        <Link href={authRoutes.login} className="font-medium text-sea-blue hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
