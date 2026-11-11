"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { Button } from "@/components/ui/button";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { cn } from "@/utils/cn";

/**
 * Review card for a PDF page with no selectable text.
 * Confirm blank stays disabled until the authenticated original preview loads.
 */
export function TutorUnresolvedPdfPage({
  page,
  pagePath,
  canConfirm,
  confirming,
  extractHref,
  onConfirmBlank,
}: {
  page: number;
  pagePath: string;
  canConfirm: boolean;
  confirming: boolean;
  extractHref?: string | null;
  onConfirmBlank: () => Promise<boolean>;
}) {
  const t = useTranslations("admin.tutorSources");
  const [open, setOpen] = useState(true);
  const [showOriginal, setShowOriginal] = useState(false);
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const request = `${pagePath}/${page}`;

  return (
    <article className={styles.section} id={`tutor-empty-page-${page}`}>
      <div className={styles.sectionHead}>
        <div>
          <strong>{t("pdfPage", { page })}</strong>
          <span className={styles.kind}>{t("pdfEmptyUnresolvedBadge")}</span>
        </div>
        <button type="button" className={styles.linkButton} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t("sectionClose") : t("sectionEdit")}
        </button>
      </div>
      <p className={styles.note}>{t("pdfEmptyUnresolved", { page })}</p>
      {open ? (
        <div className={styles.page}>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowOriginal(true);
                setPhase((current) => (current === "ready" || current === "failed" ? current : "loading"));
              }}
            >
              {t("viewOriginalPage")}
            </Button>
            {canConfirm ? (
              <Button
                type="button"
                variant="brand"
                disabled={phase !== "ready" || confirming}
                pending={confirming}
                pendingLabel={t("pdfEmptyConfirmPending")}
                onClick={() => setConfirmOpen(true)}
              >
                {t("pdfEmptyConfirmVisual", { page })}
              </Button>
            ) : null}
          </div>
          {phase === "failed" ? (
            <p className={styles.fieldError} role="alert">{t("pdfEmptyConfirmNeedsPreview")}</p>
          ) : null}
          {phase === "ready" ? (
            <p className={styles.note}>{t("pdfEmptyConfirmIfVisible", {
              extract: extractHref ? t("extractMore") : t("bulkImport.extractRemaining"),
            })}</p>
          ) : null}
          {extractHref && phase === "ready" ? (
            <p className={styles.note}>
              <a className={styles.linkButton} href={extractHref}>{t("pdfEmptyRecoverLink")}</a>
            </p>
          ) : null}
          {showOriginal ? (
            <div className={styles.comparePane} data-pane="page">
              <div className={styles.compareHead}>
                <strong>{t("originalPage", { page })}</strong>
              </div>
              <p className={styles.warning}>{t("retrievalText")}</p>
              {phase === "loading" ? <p className={styles.note} role="status">{t("pagePreviewLoading")}</p> : null}
              {phase === "failed" ? <p className={styles.fieldError} role="alert">{t("pagePreviewFailed")}</p> : null}
              {/* Authenticated page image; do not run through the public image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className={cn(styles.compareImage, phase === "failed" && styles.compareImageHidden)}
                src={request}
                alt={t("originalPage", { page })}
                onLoad={() => setPhase("ready")}
                onError={() => setPhase("failed")}
              />
            </div>
          ) : (
            <p className={styles.note}>{t("pdfEmptyOpenOriginalFirst")}</p>
          )}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        title={t("pdfEmptyConfirmTitle", { page })}
        description={t("pdfEmptyConfirmBody", { page })}
        cancelLabel={t("cancel")}
        confirmLabel={t("pdfEmptyConfirmVisual", { page })}
        confirmDisabled={phase !== "ready" || confirming}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          void (async () => {
            if (phase !== "ready") return;
            const ok = await onConfirmBlank();
            if (ok) setConfirmOpen(false);
          })();
        }}
      />
    </article>
  );
}

export function TutorConfirmedBlankPdfPage({ page }: { page: number }) {
  const t = useTranslations("admin.tutorSources");
  return (
    <article className={styles.section} id={`tutor-blank-page-${page}`}>
      <div className={styles.sectionHead}>
        <div>
          <strong>{t("pdfPage", { page })}</strong>
          <span className={styles.kind}>{t("pdfBlankConfirmedBadge")}</span>
        </div>
      </div>
      <p className={styles.note}>{t("pdfBlankConfirmedNote", { page })}</p>
    </article>
  );
}
