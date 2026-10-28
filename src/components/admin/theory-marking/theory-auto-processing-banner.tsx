"use client";

import { useTranslations } from "next-intl";

import type { TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export function TheoryAutoProcessingBanner({ status }: { status: TheoryAutoProcessingStatus }) {
  const t = useTranslations("admin.theoryMarking.processing");
  return (
    <section className={styles.processingBanner} data-testid="theory-auto-processing" data-enabled={status.processingEnabled ? "true" : "false"}>
      <div className={styles.autoHead}>
        <h3 className={styles.autoTitle}>{t("title")}</h3>
        <p className={styles.autoStatus} data-status={status.processingEnabled ? "configured" : "missing"}>
          {status.processingEnabled ? t("enabled") : t("disabled")}
        </p>
      </div>
      <p className={styles.subtle}>{t("guideVsServer")}</p>
      {status.processingEnabled ? (
        <p className={styles.note}>{t("enabledBody")}</p>
      ) : (
        <>
          <p className={styles.note}>{t("disabledBody")}</p>
          <ol className={styles.processingSteps}>
            <li>{status.markingSwitchOn ? t("steps.switchOn") : t("steps.switchOff")}</li>
            <li>{status.providerReady ? t("steps.providerReady") : t("steps.providerMissing")}</li>
            <li>{status.workerSecretConfigured ? t("steps.secretReady") : t("steps.secretMissing")}</li>
            <li>{t("steps.cron")}</li>
          </ol>
          <p className={styles.subtle}>{t("noUiSwitch")}</p>
        </>
      )}
    </section>
  );
}
