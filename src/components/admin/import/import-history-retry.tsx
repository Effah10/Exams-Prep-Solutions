"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";

export function ImportHistoryRetry() {
  const t = useTranslations("admin.import");
  const router = useRouter();
  return (
    <div className={styles.notice} data-testid="import-history-error" role="alert">
      <p><strong>{t("historyLoadError")}</strong></p>
      <p className={styles.hint}>{t("historyLoadErrorHint")}</p>
      <button type="button" className={common.buttonSecondary} onClick={() => router.refresh()} data-testid="import-history-retry">
        {t("historyRetry")}
      </button>
    </div>
  );
}
