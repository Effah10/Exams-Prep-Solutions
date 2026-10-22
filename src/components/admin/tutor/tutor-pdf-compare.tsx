"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import styles from "@/components/admin/tutor/tutor-source.module.css";
import { cn } from "@/utils/cn";

export function TutorPdfCompare({
  pagePath,
  pageStart,
  pageEnd,
  layout,
  empty,
  onPrevious,
  onNext,
  children,
}: {
  pagePath: string;
  pageStart: number;
  pageEnd: number;
  layout: boolean;
  empty: boolean;
  onPrevious?: () => void;
  onNext?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("admin.tutorSources");
  const [tab, setTab] = useState<"page" | "text">("text");
  const [shown, setShown] = useState(pageStart);
  const [trackedStart, setTrackedStart] = useState(pageStart);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [phaseFor, setPhaseFor] = useState(`${pagePath}/${pageStart}`);
  const last = Math.max(pageStart, pageEnd);
  const request = `${pagePath}/${shown}`;
  if (trackedStart !== pageStart) {
    setTrackedStart(pageStart);
    setShown(pageStart);
  }
  if (phaseFor !== request) {
    setPhaseFor(request);
    setPhase("loading");
  }

  return (
    <div className={styles.compare} data-tab={tab}>
      <div className={styles.compareTabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === "page"} className={cn(styles.compareTab, tab === "page" && styles.compareTabOn)} onClick={() => setTab("page")}>{t("originalTab")}</button>
        <button type="button" role="tab" aria-selected={tab === "text"} className={cn(styles.compareTab, tab === "text" && styles.compareTabOn)} onClick={() => setTab("text")}>{t("extractedTab")}</button>
      </div>
      <div className={styles.comparePane} data-pane="page" role="tabpanel">
        <div className={styles.compareHead}>
          <strong>{t("originalPage", { page: shown })}</strong>
          <span>
            {shown > pageStart ? <button type="button" className={styles.linkButton} onClick={() => setShown(shown - 1)}>{t("previousPage")}</button> : null}
            {onPrevious ? <button type="button" className={styles.linkButton} onClick={onPrevious}>{t("previousSection")}</button> : null}
            {onNext ? <button type="button" className={styles.linkButton} onClick={onNext}>{t("nextSection")}</button> : null}
            {shown < last ? <button type="button" className={styles.linkButton} onClick={() => setShown(shown + 1)}>{t("nextPage")}</button> : null}
          </span>
        </div>
        <p className={styles.warning}>{t("retrievalText")}</p>
        {layout ? <p className={styles.warning}>{t("pdfLayoutShort")}</p> : null}
        {empty ? <p className={styles.warning}>{t("pdfEmpty", { page: shown })}</p> : null}
        {phase === "failed" ? <p className={styles.fieldError} role="alert">{t("pagePreviewFailed")}</p> : null}
        {phase === "loading" ? <p className={styles.note} role="status">{t("pagePreviewLoading")}</p> : null}
        {/* The page is an authenticated response. A cached image optimizer must not store it. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={cn(styles.compareImage, phase === "failed" && styles.compareImageHidden)}
          src={request}
          alt={t("originalPage", { page: shown })}
          onLoad={() => setPhase("ready")}
          onError={() => setPhase("failed")}
        />
      </div>
      <div className={styles.comparePane} data-pane="text" role="tabpanel">
        <strong className={styles.compareLabel}>{t("extractedTab")}</strong>
        {children}
      </div>
    </div>
  );
}
