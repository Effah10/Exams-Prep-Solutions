import type { Metadata } from "next";
import Link from "next/link";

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
      <p className="text-sm font-medium text-sea-blue">{appConfig.trialDays}-day trial</p>
      <h1 className="mt-1 text-xl font-semibold text-foreground">Create your account</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        Register as a student. Admin access is never granted from this form.
      </p>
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
