"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { adminRoutes } from "@/lib/constants/routes";

const MAX_REFRESHES = 3;

/** Bounded recovery when a created import is not yet readable. Never starts another upload. */
export function ImportReviewRecovery({ batchId, processing }: { batchId: string; processing: boolean }) {
  const t = useTranslations("admin.import");
  const tErrors = useTranslations("admin.import.errors");
  const tCommon = useTranslations("common");
  const [exhausted, setExhausted] = useState(false);
  const reviewHref = `${adminRoutes.questions}/import/${batchId}`;

  useEffect(() => {
    if (!processing) return;
    const key = `eps-import-review-retry:${batchId}`;
    const previous = Number(sessionStorage.getItem(key) ?? "0");
    if (previous >= MAX_REFRESHES) {
      const timer = window.setTimeout(() => setExhausted(true), 0);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      sessionStorage.setItem(key, String(previous + 1));
      window.location.assign(reviewHref);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [batchId, processing, reviewHref]);

  const stillPreparing = processing && !exhausted;

  return (
    <section data-testid="import-review-recovery" role="status">
      <h1>{stillPreparing ? t("reviewProcessingTitle") : tErrors("reviewOpenFailedTitle")}</h1>
      <p>{stillPreparing ? t("reviewProcessingBody") : tErrors("reviewOpenFailedBody")}</p>
      <p>
        <a className={common.button} href={reviewHref} data-testid="import-review-open">
          {tErrors("openReview")}
        </a>{" "}
        <button
          type="button"
          className={common.buttonSecondary}
          data-testid="import-review-retry"
          onClick={() => window.location.assign(`${reviewHref}?retry=1`)}
        >
          {tCommon("tryAgain")}
        </button>{" "}
        <Link className={common.buttonSecondary} href={`${adminRoutes.questions}/import`}>
          {tErrors("viewActiveImports")}
        </Link>{" "}
        <Link href={adminRoutes.questions}>{tErrors("backToQuestions")}</Link>
      </p>
    </section>
  );
}
