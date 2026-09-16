import type { Metadata } from "next";

import { AuthIntro } from "@/components/layouts/auth-shell";
import { ResetPasswordForm } from "@/components/forms/reset-password-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Set a new password",
};

export default async function ResetPasswordPage() {
  const auth = await getOptionalAuth();

  return (
    <>
      <AuthIntro
        eyebrow="Account recovery"
        title="Set a new password"
        lede="Choose a new password for your Exam Preparation Solutions account."
      />
      <div className="mt-6">
        {auth ? (
          <ResetPasswordForm />
        ) : (
          <div className="space-y-4">
            <Alert variant="error">
              This page only works after you open a valid reset link from your email.
            </Alert>
            <Button href={authRoutes.forgotPassword} className="w-full">
              Request a new reset link
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
