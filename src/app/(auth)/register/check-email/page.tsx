import type { Metadata } from "next";
import Link from "next/link";

import { AuthIntro } from "@/components/layouts/auth-shell";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Confirm your email",
};

export default async function CheckEmailPage() {
  await redirectIfAuthenticated();

  return (
    <>
      <AuthIntro
        eyebrow="One more step"
        title="Check your email"
        lede="If your details were accepted, we sent a confirmation link. Open a fresh link once on this phone or computer, then tap Continue on the next screen."
      />
      <div className="mt-5">
        <Alert variant="info">
          The link expires after a short time. If you do not see the email, check
          spam or request another login after confirmation is enabled.
        </Alert>
      </div>
      <div className="mt-6">
        <Button href={authRoutes.login} variant="secondary" className="w-full">
          Back to log in
        </Button>
      </div>
      <p className="mt-5 text-sm text-muted">
        Entered the wrong email?{" "}
        <Link href={authRoutes.register} className="font-medium text-sea-blue hover:underline">
          Register again
        </Link>
      </p>
    </>
  );
}
