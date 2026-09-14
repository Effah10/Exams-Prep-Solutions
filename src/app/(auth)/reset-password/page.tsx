import type { Metadata } from "next";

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
      <h1 className="text-xl font-semibold text-foreground">Set a new password</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        Choose a new password for your Exam Preparation Solutions account.
      </p>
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
