"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { logoutCurrentBrowserAction } from "@/lib/auth/actions";
import styles from "@/components/auth/portal-mismatch.module.css";

type PortalMismatchProps = {
  namespace: "auth.login" | "auth.admin";
  dashboardHref: string;
  returnPath: string;
};

export function PortalMismatch({ namespace, dashboardHref, returnPath }: PortalMismatchProps) {
  const t = useTranslations(namespace);

  return (
    <div className={styles.panel} role="status">
      <p className={styles.title}>{t("mismatchTitle")}</p>
      <p className={styles.body}>{t("mismatchBody")}</p>
      <div className={styles.actions}>
        <Link href={dashboardHref} className={styles.continue}>
          {t("continueDashboard")}
        </Link>
        <form action={logoutCurrentBrowserAction}>
          <input type="hidden" name="returnPath" value={returnPath} />
          <button type="submit" className={styles.signOut}>
            {t("signOut")}
          </button>
        </form>
      </div>
    </div>
  );
}
