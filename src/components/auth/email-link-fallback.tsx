"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { authNoticeMessage } from "@/lib/auth/links";
import { authRoutes } from "@/lib/constants/routes";

type EmailLinkFallbackProps = {
  isRecovery: boolean;
};

export function EmailLinkFallback({ isRecovery }: EmailLinkFallbackProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setReady(true);
    }, 1200);

    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) {
    return (
      <Alert variant="info">Finishing the link from your email. This only takes a moment.</Alert>
    );
  }

  return (
    <>
      <Alert variant="info">
        {isRecovery
          ? "This reset link has already been used or has expired. Request a new one to continue."
          : authNoticeMessage("link_used")}
      </Alert>
      <div className="flex flex-col gap-3">
        <Button href={isRecovery ? authRoutes.forgotPassword : authRoutes.login} className="w-full">
          {isRecovery ? "Request a new reset link" : "Log in"}
        </Button>
        {isRecovery ? null : (
          <Link href={authRoutes.forgotPassword} className="text-center text-sm font-medium text-sea-blue hover:underline">
            Forgot password?
          </Link>
        )}
      </div>
    </>
  );
}
