"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { recoveryForgotPath, recoveryLoginPath, type RecoveryPortal } from "@/lib/auth/recovery";
import styles from "@/components/forms/login-form.module.css";

type EmailLinkFallbackProps = {
  isRecovery: boolean;
  portal?: RecoveryPortal;
};

export function EmailLinkFallback({ isRecovery, portal = "student" }: EmailLinkFallbackProps) {
  const [ready, setReady] = useState(false);
  const t = useTranslations("auth");
  const tCallback = useTranslations("auth.callback");
  const tErrors = useTranslations("errors");
  const tReset = useTranslations("auth.reset");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setReady(true);
    }, 1200);

    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) {
    return <Alert variant="info">{tCallback("finishing")}</Alert>;
  }

  const href = isRecovery ? recoveryForgotPath(portal) : recoveryLoginPath(portal);

  return (
    <>
      <Alert variant="info">{isRecovery ? tCallback("resetUsed") : tErrors("link_used")}</Alert>
      <Link href={href} className={styles.submit}>
        {isRecovery ? tReset("requestNew") : t("login.submit")}
      </Link>
      {isRecovery ? (
        <p className={styles.help}>
          <Link href={recoveryLoginPath(portal)} className={styles.inlineLink}>
            {tCallback("backLogin")}
          </Link>
        </p>
      ) : null}
    </>
  );
}
