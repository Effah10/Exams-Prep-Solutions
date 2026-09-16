import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthIntro } from "@/components/layouts/auth-shell";
import { ForgotPasswordForm } from "@/components/forms/forgot-password-form";
import { Alert } from "@/components/ui/alert";
import { authErrorMessage, hasDirtyAuthParams, normalizeAuthError, recoveryErrorPath } from "@/lib/auth/links";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Reset password",
};

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; error_code?: string; error_description?: string }>;
}) {
  const params = await searchParams;
  const error = normalizeAuthError(params.error, params.error_code, params.error_description);

  if (hasDirtyAuthParams(params)) {
    redirect(recoveryErrorPath(error ?? "invalid"));
  }

  if (!error) {
    await redirectIfAuthenticated();
  }

  return (
    <>
      <AuthIntro
        eyebrow="Account recovery"
        title="Forgot your password?"
        lede="Enter the email on your account. If it exists, we will send a fresh reset link. Open that email once, then continue on the next screen."
      />
      <div className="mt-6 space-y-4">
        {error ? (
          <Alert variant="info">
            {authErrorMessage(error) ??
              "This reset link has already been used or has expired. Request a new one below."}
          </Alert>
        ) : null}
        <ForgotPasswordForm />
      </div>
      <p className="mt-5 text-sm text-muted">
        Remembered it?{" "}
        <Link href={authRoutes.login} className="font-medium text-sea-blue hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
