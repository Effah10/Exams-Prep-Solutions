"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import {
  applyImportExtractionRepairAction,
  previewImportExtractionRepairAction,
} from "@/lib/import/import-batch-actions";
import type { ImportBatchItemRecord } from "@/lib/import/import-batch-supabase";
import type { ImportExtractionRepairAction, ImportExtractionRepairPreview } from "@/lib/import/import-extraction-repair";
import { displayNumberForItem } from "@/lib/import/import-extraction-repair";
import styles from "@/components/admin/import/import.module.css";

type Props = {
  batchId: string;
  item: ImportBatchItemRecord;
  siblings: ImportBatchItemRecord[];
  getUpdatedAt: () => string;
  adoptVersion: (updatedAt: string) => void;
  disabled?: boolean;
  onApplied?: (result: { updatedAt: string; previousUpdatedAt?: string; excluded?: boolean }) => void;
};

function previousObjectiveSibling(item: ImportBatchItemRecord, siblings: ImportBatchItemRecord[]) {
  const objective = siblings
    .filter((row) => row.itemKind !== "theory")
    .sort((left, right) => (left.sourceNumber ?? left.sequence) - (right.sourceNumber ?? right.sequence));
  const index = objective.findIndex((row) => row.id === item.id);
  return index > 0 ? objective[index - 1] : null;
}

export function ImportExtractionRepairPanel({
  item,
  siblings,
  getUpdatedAt,
  adoptVersion,
  disabled,
  onApplied,
}: Props) {
  const t = useTranslations("admin.import.extractionRepair");
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<ImportExtractionRepairAction | null>(null);
  const [reason, setReason] = useState("");
  const [displayNumber, setDisplayNumber] = useState(String(displayNumberForItem(item)));
  const [preview, setPreview] = useState<ImportExtractionRepairPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const previous = useMemo(() => previousObjectiveSibling(item, siblings), [item, siblings]);
  const canMerge = Boolean(previous && item.reviewState !== "saved" && previous.reviewState !== "saved" && previous.reviewState !== "excluded");

  const start = async (next: ImportExtractionRepairAction) => {
    setAction(next);
    setOpen(true);
    setPreview(null);
    setError(null);
    setReason("");
    setPending(true);
    const parsedDisplay =
      next === "edit_question_number"
        ? displayNumber.trim() === ""
          ? null
          : Number(displayNumber)
        : undefined;
    const result = await previewImportExtractionRepairAction(item.id, next, parsedDisplay);
    setPending(false);
    if ("error" in result) {
      setError(t("previewFailed"));
      return;
    }
    setPreview(result.preview);
  };

  const apply = async () => {
    if (!action || !reason.trim()) return;
    setPending(true);
    setError(null);
    const parsedDisplay =
      action === "edit_question_number"
        ? displayNumber.trim() === ""
          ? null
          : Number(displayNumber)
        : undefined;
    const result = await applyImportExtractionRepairAction({
      itemId: item.id,
      expectedUpdatedAt: getUpdatedAt(),
      action,
      reason: reason.trim(),
      displayNumber: parsedDisplay,
    });
    setPending(false);
    if ("error" in result) {
      setError(result.error === "conflict" ? t("staleEdit") : t("applyFailed"));
      return;
    }
    adoptVersion(result.updatedAt);
    if (result.previousUpdatedAt) {
      onApplied?.({ updatedAt: result.updatedAt, previousUpdatedAt: result.previousUpdatedAt, excluded: true });
    } else {
      onApplied?.({ updatedAt: result.updatedAt, excluded: action === "exclude" || action === "merge_previous" || action === "convert_instruction" });
    }
    setOpen(false);
    setAction(null);
    setPreview(null);
  };

  if (item.itemKind === "theory" || item.reviewState === "saved") return null;

  return (
    <>
      <div className={styles.moreActionList} data-testid="import-extraction-repair-actions">
        <button type="button" className={common.buttonSecondary} disabled={disabled || !canMerge} onClick={() => void start("merge_previous")}>
          {t("mergePrevious")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={disabled || !canMerge} onClick={() => void start("convert_instruction")}>
          {t("convertInstruction")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={disabled} onClick={() => void start("exclude")}>
          {t("removeFromImport")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={disabled} onClick={() => void start("edit_question_number")}>
          {t("editQuestionNumber")}
        </button>
      </div>
      {open ? (
        <section className={styles.theoryCard} role="dialog" aria-modal="true" data-testid="import-extraction-repair-dialog">
          <header className={styles.theoryCardHead}>
            <h4>{t(`titles.${action}` as "titles.merge_previous")}</h4>
          </header>
          {action === "edit_question_number" ? (
            <label className={styles.hint}>
              {t("displayNumberLabel")}
              <input
                className={common.input}
                value={displayNumber}
                onChange={(event) => setDisplayNumber(event.currentTarget.value)}
                inputMode="numeric"
                data-testid="import-extraction-repair-display-number"
              />
              <span>{t("sourceNumberNote", { source: item.sourceNumber ?? "—" })}</span>
            </label>
          ) : null}
          {preview ? (
            <>
              <p className={styles.hint}>{preview.notes.join(" ")}</p>
              <pre className={styles.splitPreview} data-testid="import-extraction-repair-preview">{preview.questionTextPreview}</pre>
              {preview.answerConflict ? <p className={styles.error}>{t("answerConflict")}</p> : null}
            </>
          ) : null}
          <label className={styles.hint}>
            {t("reasonLabel")}
            <textarea className={common.textarea} rows={2} value={reason} onChange={(event) => setReason(event.currentTarget.value)} />
          </label>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.sectionActions}>
            <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => { setOpen(false); setAction(null); }}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className={common.button}
              disabled={pending || !reason.trim() || !preview}
              data-testid="import-extraction-repair-apply"
              onClick={() => void apply()}
            >
              {pending ? t("applying") : t("apply")}
            </button>
          </div>
        </section>
      ) : null}
    </>
  );
}