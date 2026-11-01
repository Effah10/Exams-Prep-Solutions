"use client";

import { ArrowRight, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { Alert } from "@/components/ui/alert";
import { withAuthNotice } from "@/lib/auth/links";
import { clearPasswordUpdatedAction } from "@/lib/auth/password-updated-action";
import { cn } from "@/utils/cn";

import styles from "@/components/forms/login-form.module.css";

const REDIRECT_MS = 2500;

type PasswordUpdatedNoticeProps = {
  loginPath: string;
  portal?: "student" | "admin";
};

export function PasswordUpdatedNotice({ loginPath, portal = "student" }: PasswordUpdatedNoticeProps) {
  const t = useTranslations("auth.reset");
  const messages = useTranslations("errors");
  const router = useRouter();
  const started = useRef(false);
  const cleared = useRef(false);
  const signInHref = withAuthNotice(loginPath, "passwordUpdated");

  const clearCompletionCookie = () => {
    if (cleared.current) return;
    cleared.current = true;
    void clearPasswordUpdatedAction();
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const timer = window.setTimeout(() => {
      clearCompletionCookie();
      router.replace(signInHref);
    }, REDIRECT_MS);
    return () => window.clearTimeout(timer);
    // Intentionally once on mount for the confirmed-success redirect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={styles.form}>
      <div className={cn(styles.card, portal === "admin" && styles.adminCard)}>
        <div className={styles.cardHeader}>
          <span className={cn(styles.cardIcon, portal === "admin" && styles.adminIcon)}>
            <Lock aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{t("updatedTitle")}</p>
            <p className={styles.cardLede}>{t("updatedLede")}</p>
          </div>
        </div>
        <Alert variant="success">{messages("passwordUpdated")}</Alert>
        <Link
          href={signInHref}
          className={styles.submit}
          onClick={() => {
            clearCompletionCookie();
          }}
        >
          {t("continueToSignIn")}
          <ArrowRight aria-hidden="true" size={18} className={styles.submitArrow} />
        </Link>
      </div>
    </div>
  );
}
