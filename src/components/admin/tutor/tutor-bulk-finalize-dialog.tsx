"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import team from "@/components/admin/admin-team.module.css";
import {
  applyTutorBulkKindToReviews,
  TUTOR_CLIENT_SUPPLIED_PROVENANCE,
  tutorBulkKindConflict,
  tutorBulkReviewNeedsAttention,
  type TutorBulkKindApplyMode,
  type TutorBulkReviewFields,
} from "@/lib/tutor/knowledge/bulk-import-review.ts";
import { TUTOR_RESOURCE_KINDS, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { TUTOR_PUBLISHER_SUGGESTIONS } from "@/lib/tutor/knowledge/desk-state.ts";
import { cn } from "@/utils/cn";

export type TutorBulkFinalizeTarget = {
  localId: string;
  filename: string;
  originalId: string;
  incomplete: boolean;
  pendingNote: string;
};

export function TutorBulkFinalizeDialog({
  open,
  targets,
  reviews,
  canPublish,
  pending,
  error,
  onReviewsChange,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  targets: TutorBulkFinalizeTarget[];
  reviews: Record<string, TutorBulkReviewFields>;
  canPublish: boolean;
  pending: boolean;
  error: string | null;
  onReviewsChange: (next: Record<string, TutorBulkReviewFields>) => void;
  onCancel: () => void;
  onConfirm: (input: { approve: boolean; reviewed: boolean }) => void;
}) {
  const t = useTranslations("admin.tutorSources");
  const [kind, setKind] = useState<TutorResourceKind | "">("");
  const [kindMode, setKindMode] = useState<TutorBulkKindApplyMode>("set");
  const [publisher, setPublisher] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [kindWarned, setKindWarned] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind("");
    setKindMode("set");
    setPublisher("");
    setReviewed(false);
    setKindWarned(false);
  }, [open]);

  const selectedReviews = useMemo(
    () => targets.map((target) => reviews[target.localId]).filter(Boolean),
    [targets, reviews],
  );
  const attention = selectedReviews.filter((row) => tutorBulkReviewNeedsAttention(row));
  const incomplete = targets.filter((target) => target.incomplete);
  const conflict = tutorBulkKindConflict(selectedReviews, kind, kindMode);

  const kindOptions = [
    { value: "", label: t("selectKind") },
    ...TUTOR_RESOURCE_KINDS.map((value) => ({
      value,
      label: t(`kind.${value === "syllabus_objective" ? "syllabus" : value === "teaching_explanation" ? "teaching" : value}`),
    })),
  ];

  function applyKindAndPublisher() {
    let next = reviews;
    if (kind && kindMode === "set") {
      if (conflict.conflict && !kindWarned) {
        setKindWarned(true);
        return;
      }
      next = applyTutorBulkKindToReviews(next, targets.map((target) => target.localId), kind, kindMode);
    }
    if (publisher.trim()) {
      const updated = { ...next };
      for (const target of targets) {
        const row = updated[target.localId];
        if (!row) continue;
        const current = row.provenanceLabel.trim();
        const replaceable = !current || current === TUTOR_CLIENT_SUPPLIED_PROVENANCE;
        if (!replaceable) continue;
        updated[target.localId] = {
          ...row,
          provenanceLabel: publisher.trim(),
        };
      }
      next = updated;
    }
    onReviewsChange(next);
    setKindWarned(false);
  }

  return (
    <Dialog
      open={open}
      title={t("bulkImport.finalizeTitle")}
      description={t("bulkImport.finalizeHelp")}
      onClose={() => {
        if (!pending) onCancel();
      }}
    >
      <div className={styles.finalizeBody}>
        <p className={styles.note}>{t("bulkImport.finalizeCount", { count: targets.length })}</p>
        <ul className={styles.bulkConfirmList}>
          {targets.map((target) => {
            const row = reviews[target.localId];
            return (
              <li key={target.localId}>
                <strong>{row?.documentTitle || target.filename}</strong>
                <span>
                  {target.filename}
                  {target.incomplete ? ` · ${t("bulkImport.incompleteFlag")}` : ""}
                  {row && tutorBulkReviewNeedsAttention(row) ? ` · ${t("bulkImport.needsAttention")}` : ""}
                </span>
              </li>
            );
          })}
        </ul>

        <div className={styles.finalizeFields}>
          <label className={team.filterLabel}>
            {t("materialType")}
            <select className={styles.input} value={kind} disabled={pending} onChange={(event) => {
              setKind(event.target.value as TutorResourceKind | "");
              setKindWarned(false);
            }}
            >
              {kindOptions.map((option) => (
                <option key={option.value || "none"} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className={styles.check}>
            <input
              type="radio"
              name="kind-mode"
              checked={kindMode === "set"}
              disabled={pending}
              onChange={() => setKindMode("set")}
            />
            {t("bulkImport.kindReplace")}
          </label>
          <label className={styles.check}>
            <input
              type="radio"
              name="kind-mode"
              checked={kindMode === "preserve"}
              disabled={pending}
              onChange={() => setKindMode("preserve")}
            />
            {t("bulkImport.kindPreserve")}
          </label>
          {conflict.conflict && kindMode === "set" ? (
            <p className={cn(team.status, team.statusError)}>
              {t("bulkImport.kindConflict", { kinds: conflict.existingKinds.join(", ") })}
            </p>
          ) : null}
          {kindWarned ? <p className={cn(team.status, team.statusError)}>{t("bulkImport.kindConflictConfirm")}</p> : null}

          <label className={team.filterLabel}>
            {t("publisher")}
            <input
              className={styles.input}
              list="tutor-bulk-publishers"
              value={publisher}
              disabled={pending}
              placeholder={TUTOR_CLIENT_SUPPLIED_PROVENANCE}
              onChange={(event) => setPublisher(event.target.value)}
            />
            <datalist id="tutor-bulk-publishers">
              {TUTOR_PUBLISHER_SUGGESTIONS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <Button type="button" variant="secondary" disabled={pending} onClick={applyKindAndPublisher}>
            {t("bulkImport.applyFinalizeDefaults")}
          </Button>
        </div>

        {attention.length > 0 ? (
          <p className={cn(team.status, team.statusError)}>
            {t("bulkImport.finalizeAttention", { count: attention.length })}
          </p>
        ) : null}
        {incomplete.length > 0 ? (
          <p className={cn(team.status, team.statusError)}>
            {t("bulkImport.finalizeIncomplete", { count: incomplete.length })}
          </p>
        ) : null}

        <label className={styles.bulkReview}>
          <input type="checkbox" checked={reviewed} disabled={pending} onChange={(event) => setReviewed(event.target.checked)} />
          <span>{t("bulkImport.finalizeReviewed")}</span>
        </label>
        {error ? <p className={cn(team.status, team.statusError)} role="alert">{error}</p> : null}

        <div className={styles.actions}>
          <Button type="button" variant="secondary" disabled={pending} onClick={onCancel}>{t("cancel")}</Button>
          <Button
            type="button"
            variant="secondary"
            pending={pending}
            disabled={!reviewed || targets.length === 0 || attention.length > 0}
            onClick={() => onConfirm({ approve: false, reviewed })}
          >
            {t("bulkImport.finalizeSaveOnly")}
          </Button>
          {canPublish ? (
            <Button
              type="button"
              variant="brand"
              pending={pending}
              disabled={!reviewed || targets.length === 0 || attention.length > 0}
              onClick={() => onConfirm({ approve: true, reviewed })}
            >
              {t("bulkImport.finalizeSaveApprove")}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
