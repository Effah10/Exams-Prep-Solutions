"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { authRoutes } from "@/lib/constants/routes";

type EmailLinkFallbackProps = {
  isRecovery: boolean;
};

export function EmailLinkFallback({ isRecovery }: EmailLinkFallbackProps) {
  const [ready, setReady] = useState(false);
  const t = useTranslations("auth");
  const tCallback = useTranslations("auth.callback");
  const tErrors = useTranslations("errors");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setReady(true);
    }, 1200);

    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) {
    return <Alert variant="info">{tCallback("finishing")}</Alert>;
  }

  return (
    <>
      <Alert variant="info">{isRecovery ? tCallback("resetUsed") : tErrors("link_used")}</Alert>
      <div className="flex flex-col gap-3">
        <Button href={isRecovery ? authRoutes.forgotPassword : authRoutes.login} className="w-full">
          {isRecovery ? t("reset.requestNew") : t("login.submit")}
        </Button>
        {isRecovery ? null : (
          <Link href={authRoutes.forgotPassword} className="text-center text-sm font-medium text-sea-blue hover:underline">
            {t("login.forgot")}
          </Link>
        )}
      </div>
    </>
  );
}
