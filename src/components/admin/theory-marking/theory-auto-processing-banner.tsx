"use client";

import { useTranslations } from "next-intl";

import { theoryAutoDisplayStatus, type TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export function TheoryAutoProcessingBanner({
  status,
  setupRequired = false,
}: {
  status: TheoryAutoProcessingStatus;
  /** True when any listed question still needs bank enable or guide setup. */
  setupRequired?: boolean;
}) {
  const t = useTranslations("admin.theoryMarking.processing");
  const display = theoryAutoDisplayStatus(status, { setupRequired });
  return (
    <section
      className={styles.processingBanner}
      data-testid="theory-auto-processing"
      data-status={display}
      data-enabled={status.processingEnabled ? "true" : "false"}
      aria-label={t("title")}
    >
      <div className={styles.autoHead}>
        <h3 className={styles.autoTitle}>{t("title")}</h3>
        <p className={styles.autoStatus} data-status={display === "active" ? "configured" : display === "paused" ? "renew" : "missing"}>
          {t(`badge.${display}`)}
        </p>
      </div>
    </section>
  );
}
