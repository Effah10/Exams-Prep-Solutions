"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  applyPaperStructureRecoveryAction,
  previewPaperStructureRecoveryAction,
} from "@/lib/content/exam-paper-actions";
import type { StructureRecoveryPreview } from "@/lib/content/exam-paper-structure-recovery";
import styles from "@/components/admin/content/exam-paper.module.css";
import { cn } from "@/utils/cn";

export function ExamPaperStructureRecoveryPanel({ paperId }: { paperId: string }) {
  const t = useTranslations("admin.examPapers.structureRecovery");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<StructureRecoveryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appliedCount, setAppliedCount] = useState<number | null>(null);

  const handlePreview = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    formData.set("paperId", paperId);
    setError(null);
    setAppliedCount(null);
    startTransition(async () => {
      const result = await previewPaperStructureRecoveryAction(formData);
      if ("error" in result) {
        setError(t(`errors.${result.error}` as "errors.invalid"));
        setPreview(null);
        return;
      }
      setPreview(result.preview);
    });
  };

  const handleApply = () => {
    if (!preview || preview.ready.length === 0) return;
    setError(null);
    startTransition(async () => {
      const updates = preview.ready
        .filter((item) => item.proposedText)
        .map((item) => ({ questionId: item.questionId, proposedText: item.proposedText! }));
      const result = await applyPaperStructureRecoveryAction(paperId, updates);
      if ("error" in result) {
        setError(t(`errors.${result.error}` as "errors.saveFailed"));
        return;
      }
      setAppliedCount(result.updated);
      setPreview(null);
      router.refresh();
    });
  };

  return (
    <section className={styles.panel} data-testid="paper-structure-recovery">
      <h2 className={styles.panelTitle}>{t("title")}</h2>
      <p className={styles.hint}>{t("description")}</p>
      <form onSubmit={handlePreview} className={styles.formFoot}>
        <input
          type="file"
          name="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          required
          disabled={pending}
        />
        <button type="submit" className={cn(styles.btn, styles.btnSecondary)} disabled={pending}>
          {pending ? t("working") : t("preview")}
        </button>
      </form>
      {error ? (
        <p className={styles.errorText} role="alert">
          {error}
        </p>
      ) : null}
      {appliedCount !== null ? (
        <p className={styles.hint} role="status">
          {t("applied", { count: appliedCount })}
        </p>
      ) : null}
      {preview ? (
        <div className={styles.recoveryPreview}>
          <p className={styles.hint}>
            {t("summary", {
              ready: preview.ready.length,
              unchanged: preview.unchanged.length,
              staffEdited: preview.staffEdited.length,
              uncertain: preview.uncertain.length,
            })}
          </p>
          {preview.staffEdited.length > 0 ? (
            <p className={styles.hint}>
              {t("flaggedStaffEdited", {
                numbers: preview.staffEdited.map((item) => `Q${item.sourceNumber ?? item.displayOrder}`).join(", "),
              })}
            </p>
          ) : null}
          {preview.uncertain.length > 0 ? (
            <p className={styles.hint}>
              {t("flaggedUncertain", {
                numbers: preview.uncertain.map((item) => `Q${item.sourceNumber ?? item.displayOrder}`).join(", "),
              })}
            </p>
          ) : null}
          {preview.ready.length > 0 ? (
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={pending}
              onClick={handleApply}
            >
              {t("apply", { count: preview.ready.length })}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
