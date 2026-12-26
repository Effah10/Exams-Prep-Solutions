"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import {
  appRecoveryReloadConsumed,
  classifyAppRecoveryError,
  clearAppRecoveryReload,
  recoverOutdatedApplication,
} from "@/lib/app-recovery";
import { adminRoutes } from "@/lib/constants/routes";
import styles from "@/components/admin/admin-error-recovery.module.css";

type AdminErrorRecoveryProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

const IMPORT_BATCH_PATH = /^\/admin\/questions\/import\/([0-9a-f-]{36})$/i;

/** Cream panel + navy actions inside the admin shell — replaces the teal root dead-end. */
export function AdminErrorRecovery({ error, reset }: AdminErrorRecoveryProps) {
  const t = useTranslations("common");
  const tImport = useTranslations("admin.import.errors");
  const pathname = usePathname();
  const kind = useMemo(() => classifyAppRecoveryError(error), [error]);
  const [loopBlocked, setLoopBlocked] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const importBatchId = useMemo(() => {
    const match = pathname?.match(IMPORT_BATCH_PATH);
    return match?.[1] ?? null;
  }, [pathname]);
  const onImportDocuments = Boolean(pathname?.startsWith("/admin/questions/import") && !importBatchId);
  const reviewOpenFailed = Boolean(importBatchId) && kind === "generic";

  useEffect(() => {
    if (kind === "generic") clearAppRecoveryReload();
  }, [kind]);

  const title = kind === "chunk"
    ? t("recovery.outdatedTitle")
    : kind === "session"
      ? t("recovery.sessionTitle")
      : reviewOpenFailed
        ? tImport("reviewOpenFailedTitle")
        : t("errorTitle");
  const description = kind === "chunk"
    ? t("recovery.outdatedBody")
    : kind === "session"
      ? t("recovery.sessionBody")
      : reviewOpenFailed
        ? tImport("reviewOpenFailedBody")
        : onImportDocuments
          ? tImport("continueFailedBody")
          : t("errorDescription");
  const reference = error.digest ? error.digest.slice(0, 12) : null;
  const showExitOnly = loopBlocked || retryCount >= 2;

  function loadLatest() {
    if (appRecoveryReloadConsumed()) {
      setLoopBlocked(true);
      return;
    }
    const result = recoverOutdatedApplication(`${adminRoutes.login}?notice=appUpdated`);
    if (!result.ok) setLoopBlocked(true);
  }

  function tryAgain() {
    setRetryCount((count) => count + 1);
    if (importBatchId) {
      window.location.reload();
      return;
    }
    reset();
  }

  return (
    <div className={styles.wrap} role="alert" data-testid="admin-error-recovery">
      <div className={styles.panel}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.body}>{description}</p>
        {reference ? (
          <p className={styles.ref} data-testid="admin-error-reference">
            {tImport("supportReference", { ref: reference })}
          </p>
        ) : null}
        {loopBlocked ? <p className={styles.body}>{t("recovery.loopBlocked")}</p> : null}
        <div className={styles.actions}>
          {kind === "chunk" ? (
            <button type="button" className={styles.primary} onClick={loadLatest} disabled={loopBlocked}>
              {t("recovery.loadLatest")}
            </button>
          ) : null}
          {kind === "session" ? (
            <Link className={styles.primary} href={adminRoutes.login}>
              {t("recovery.signIn")}
            </Link>
          ) : null}
          {importBatchId ? (
            <a className={styles.primary} href={`${adminRoutes.questions}/import/${importBatchId}`} data-testid="admin-error-open-review">
              {tImport("openReview")}
            </a>
          ) : null}
          {!showExitOnly && kind === "generic" && !importBatchId ? (
            <button type="button" className={styles.primary} onClick={tryAgain}>
              {t("tryAgain")}
            </button>
          ) : null}
          {!showExitOnly && kind === "generic" && importBatchId ? (
            <button type="button" className={styles.secondary} onClick={tryAgain}>
              {t("tryAgain")}
            </button>
          ) : null}
          <Link
            className={importBatchId || showExitOnly ? styles.secondary : styles.secondary}
            href={`${adminRoutes.questions}/import`}
            data-testid="admin-error-view-imports"
          >
            {tImport("viewActiveImports")}
          </Link>
          <Link className={styles.quiet} href={adminRoutes.questions}>
            {tImport("backToQuestions")}
          </Link>
        </div>
      </div>
    </div>
  );
}
