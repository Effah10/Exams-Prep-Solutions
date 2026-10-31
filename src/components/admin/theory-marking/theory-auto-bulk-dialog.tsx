"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Dialog } from "@/components/ui/dialog";
import type { TheoryAutoBulkPreviewSummary, TheoryAutoBulkReasonGroup } from "@/lib/admin/theory-auto-preview";
import { adminRoutes } from "@/lib/constants/routes";
import { theoryAutoSetupQuery } from "@/lib/admin/theory-auto-setup";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

function reasonLabel(
  t: ReturnType<typeof useTranslations<"admin.theoryMarking">>,
  reason: string,
) {
  const known = [
    "missing_or_unapproved_guide",
    "allocation_mismatch",
    "unsupported_answer",
    "already_marked",
    "manual_draft",
    "already_queued",
    "already_successful",
    "not_selected",
    "not_submitted",
    "not_found",
    "needs_review",
    "confirmed_failure",
    "resolved_manual",
    "superseded",
    "unknown",
    "leased",
    "dispatched",
    "processing",
  ] as const;
  if ((known as readonly string[]).includes(reason)) {
    return t(`bulkMark.reason.${reason as (typeof known)[number]}`);
  }
  return t("bulkMark.reason.other", { reason });
}

function setupLinkFor(reason: string) {
  if (reason === "missing_or_unapproved_guide" || reason === "needs_review") {
    return `${adminRoutes.theoryMarking}${theoryAutoSetupQuery({ subject: "", paper: "", page: 1, question: "" })}`;
  }
  return null;
}

export function TheoryAutoBulkDialog({
  open,
  onClose,
  onConfirm,
  pending,
  processingEnabled,
  mode,
  preview,
  outcomeGroups = null,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
  processingEnabled: boolean;
  mode: "confirm" | "outcome";
  preview: TheoryAutoBulkPreviewSummary | null;
  outcomeGroups?: TheoryAutoBulkReasonGroup[] | null;
}) {
  const t = useTranslations("admin.theoryMarking");
  const groups = mode === "outcome" ? outcomeGroups ?? [] : preview?.groups ?? [];
  const canQueue = Boolean(preview && preview.eligible > 0);

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!pending) onClose();
      }}
      title={mode === "outcome" ? t("bulkMark.outcomeTitle") : t("bulkMark.confirmTitle")}
      description={
        mode === "outcome"
          ? (processingEnabled ? t("bulkMark.outcomeActiveBody") : t("bulkMark.outcomePausedBody"))
          : t("bulkMark.confirmBody")
      }
    >
      {preview ? (
        <ul className={styles.bulkSummary}>
          <li>{t("bulkMark.summarySubmissions", { count: preview.submissions })}</li>
          <li>{t("bulkMark.summaryAnswers", { count: preview.answers })}</li>
          {mode === "outcome" ? (
            <>
              <li>{t("bulkMark.summaryQueued", { count: preview.eligible })}</li>
              <li>{t("bulkMark.summarySkipped", { count: Math.max(0, preview.answers - preview.eligible) })}</li>
            </>
          ) : (
            <>
              <li>{t("bulkMark.summaryEligible", { count: preview.eligible })}</li>
              <li>{t("bulkMark.summaryAlreadyActive", { count: preview.alreadyActive })}</li>
            </>
          )}
        </ul>
      ) : null}

      {groups.length > 0 ? (
        <div className={styles.bulkReasonBlock}>
          <p className={styles.markLabel}>{mode === "outcome" ? t("bulkMark.skippedHeading") : t("bulkMark.blockedHeading")}</p>
          <ul className={styles.bulkReasonList}>
            {groups.map((group) => {
              const href = setupLinkFor(group.reason);
              return (
                <li key={group.reason}>
                  <span>{reasonLabel(t, group.reason)} · {group.count}</span>
                  {href ? <Link className={styles.rowAction} href={href}>{t("bulkMark.openSetup")}</Link> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {!processingEnabled && mode === "confirm" && canQueue ? (
        <p className={styles.note} role="status">{t("bulkMark.queueWhilePaused")}</p>
      ) : null}

      <div className={styles.dialogActions}>
        <button type="button" className={team.ghost} disabled={pending} onClick={onClose}>
          {mode === "outcome" ? t("bulkMark.close") : t("bulkMark.cancel")}
        </button>
        {mode === "confirm" ? (
          <button
            type="button"
            className={team.primary}
            disabled={pending || !canQueue}
            onClick={onConfirm}
          >
            {pending ? t("bulkMark.working") : t("bulkMark.confirmAction", { count: preview?.eligible ?? 0 })}
          </button>
        ) : null}
      </div>
    </Dialog>
  );
}
