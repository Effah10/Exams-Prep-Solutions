import type { Metadata } from "next";
import Link from "next/link";

import { RegisterForm } from "@/components/forms/register-form";
import { appConfig } from "@/lib/config";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Create account",
};

export default function RegisterPage() {
  return (
    <>
      <h1 className="text-xl font-semibold text-foreground">Create your account</h1>
      <p className="mt-2 text-sm text-muted">
        Begin a {appConfig.trialDays}-day trial after authentication is enabled.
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
