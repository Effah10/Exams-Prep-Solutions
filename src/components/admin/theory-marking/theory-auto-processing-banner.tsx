"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { theoryAutoDisplayStatus, type TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";
import team from "@/components/admin/admin-team.module.css";

export function TheoryAutoProcessingBanner({
  status,
  setupRequired = false,
  setupHref = null,
  missingCount = 0,
}: {
  status: TheoryAutoProcessingStatus;
  /** True when any listed question still needs bank enable or guide setup. */
  setupRequired?: boolean;
  /** Link to the setup tab / filtered paper when guides are missing. */
  setupHref?: string | null;
  missingCount?: number;
}) {
  const t = useTranslations("admin.theoryMarking.processing");
  const display = theoryAutoDisplayStatus(status);
  return (
    <section
      className={styles.processingBanner}
      data-testid="theory-auto-processing"
      data-status={display}
      data-enabled={status.processingEnabled ? "true" : "false"}
      data-setup-required={setupRequired ? "true" : "false"}
      aria-label={t("title")}
    >
      <div className={styles.autoHead}>
        <div>
          <h3 className={styles.autoTitle}>{t("title")}</h3>
          <p className={styles.subtle}>{t(`explanation.${display}`)}</p>
        </div>
        <p className={styles.autoStatus} data-status={display === "active" ? "configured" : display === "paused" ? "renew" : "unsupported"}>
          {t(`badge.${display}`)}
        </p>
      </div>
      {setupRequired ? (
        <div className={styles.guideReadiness} data-testid="theory-auto-guide-readiness">
          <div>
            <p className={styles.cellStrong}>{t("guides.needsSetup")}</p>
            <p className={styles.subtle}>
              {missingCount > 0 ? t("guides.needsSetupCount", { count: missingCount }) : t("guides.needsSetupBody")}
            </p>
          </div>
          {setupHref ? (
            <Link className={team.secondary} href={setupHref}>
              {t("guides.setUpQuestions")}
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
