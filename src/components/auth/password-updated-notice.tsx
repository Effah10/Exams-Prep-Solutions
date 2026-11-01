"use client";

import { ArrowRight, Lock } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { Alert } from "@/components/ui/alert";
import { withAuthNotice } from "@/lib/auth/links";
import { clearPasswordUpdatedAction } from "@/lib/auth/password-updated-action";
import { cn } from "@/utils/cn";

import styles from "@/components/forms/login-form.module.css";

type PasswordUpdatedNoticeProps = {
  loginPath: string;
  portal?: "student" | "admin";
};

export function PasswordUpdatedNotice({ loginPath, portal = "student" }: PasswordUpdatedNoticeProps) {
  const t = useTranslations("auth.reset");
  const messages = useTranslations("errors");
  const started = useRef(false);
  const signInHref = withAuthNotice(loginPath, "passwordUpdated");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Clear the completion cookie without navigating through the proxy's internal origin.
    void clearPasswordUpdatedAction();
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
        <Link href={signInHref} className={styles.submit}>
          {t("backToLogin")}
          <ArrowRight aria-hidden="true" size={18} className={styles.submitArrow} />
        </Link>
      </div>
    </div>
  );
}
