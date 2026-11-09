"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { PublisherField } from "@/components/admin/tutor/publisher-field";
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
  const [kindMode, setKindMode] = useState<TutorBulkKindApplyMode>("preserve");
  const [publisher, setPublisher] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [kindWarned, setKindWarned] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [seenOpen, setSeenOpen] = useState(open);
  if (open !== seenOpen) {
    setSeenOpen(open);
    if (open) {
      setKind("");
      setKindMode("preserve");
      setPublisher("");
      setReviewed(false);
      setKindWarned(false);
      setOverrideOpen(false);
    }
  }

  const selectedReviews = useMemo(
    () => targets.map((target) => reviews[target.localId]).filter(Boolean),
    [targets, reviews],
  );
  const attention = selectedReviews.filter((row) => tutorBulkReviewNeedsAttention(row));
  const incomplete = targets.filter((target) => target.incomplete);
  const missingKinds = selectedReviews.filter((row) => !row.resourceKind);
  const conflict = tutorBulkKindConflict(selectedReviews, kind, kindMode);
  const showOverrideFields = overrideOpen || missingKinds.length > 0;

  const kindOptions: AdminSelectOption[] = [
    { value: "", label: t("selectKind") },
    ...TUTOR_RESOURCE_KINDS.map((value) => ({
      value,
      label: t(`kind.${value === "syllabus_objective" ? "syllabus" : value === "teaching_explanation" ? "teaching" : value}`),
    })),
  ];

  function applyOverrides(forceKind = false) {
    let next = reviews;
    if (kind && kindMode === "set") {
      if (conflict.conflict && !forceKind && !kindWarned) {
        setKindWarned(true);
        return false;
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
    return true;
  }

  function confirm(approve: boolean) {
    if (approve && !reviewed) return;
    if (!applyOverrides(approve)) return;
    onConfirm({ approve, reviewed });
  }

  return (
    <Dialog
      open={open}
      className={styles.finalizeDialog}
      title={t("bulkImport.finalizeTitle")}
      description={t("bulkImport.finalizeHelp")}
      onClose={() => {
        if (!pending) onCancel();
      }}
    >
      <div className={styles.finalizeShell}>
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

          {!showOverrideFields ? (
            <Button type="button" variant="secondary" disabled={pending} onClick={() => setOverrideOpen(true)}>
              {t("bulkImport.overrideSharedDetails")}
            </Button>
          ) : null}

          {showOverrideFields ? (
            <div className={styles.finalizeFields}>
              <div>
                <label className={team.filterLabel} id="bulk-finalize-kind-label" htmlFor="bulk-finalize-kind">{t("materialType")}</label>
                <AdminSelect
                  id="bulk-finalize-kind"
                  labelId="bulk-finalize-kind-label"
                  value={kind}
                  options={kindOptions}
                  disabled={pending}
                  onChange={(value) => {
                    setKind(value as TutorResourceKind | "");
                    setKindWarned(false);
                  }}
                />
              </div>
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

              <PublisherField
                id="bulk-finalize-publisher"
                label={t("publisher")}
                value={publisher}
                placeholder={TUTOR_CLIENT_SUPPLIED_PROVENANCE}
                disabled={pending}
                requiredMark={null}
                onChange={setPublisher}
              />
            </div>
          ) : null}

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
        </div>

        <div className={styles.finalizeFoot}>
          <Button type="button" variant="secondary" disabled={pending} onClick={onCancel}>{t("cancel")}</Button>
          <Button
            type="button"
            variant="secondary"
            pending={pending}
            disabled={targets.length === 0 || attention.length > 0}
            onClick={() => confirm(false)}
          >
            {t("bulkImport.finalizeSaveOnly")}
          </Button>
          {canPublish ? (
            <Button
              type="button"
              variant="brand"
              pending={pending}
              disabled={!reviewed || targets.length === 0 || attention.length > 0}
              onClick={() => confirm(true)}
            >
              {t("bulkImport.finalizeSaveApprove")}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
