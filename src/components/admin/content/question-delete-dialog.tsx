"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import c from "@/components/admin/content/admin-content.module.css";
import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import paper from "@/components/admin/content/exam-paper.module.css";
import styles from "@/components/admin/content/question-bank.module.css";
import { cn } from "@/utils/cn";
import { adminRoutes } from "@/lib/constants/routes";
import { rememberQuestionDeletedFlash } from "@/components/admin/content/question-deleted-flash";
import {
  confirmDraftQuestionDeleteAction,
  previewDraftQuestionDeleteAction,
  type DraftQuestionDeletePreviewResult,
  type DraftQuestionDeleteUsage,
} from "@/lib/content/question-actions";

const DELETE_ERRORS = ["permission", "invalid", "not_found", "not_draft", "in_use", "saveFailed"] as const;

export function QuestionDeleteControl({
  questionId,
  questionStatus,
  from,
  backHref,
}: {
  questionId: string;
  questionStatus: string;
  from: string;
  backHref: string;
}) {
  const t = useTranslations("admin.questionBank.delete");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Extract<DraftQuestionDeletePreviewResult, { ok: true }> | null>(null);
  const [usages, setUsages] = useState<DraftQuestionDeleteUsage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reset = useCallback(() => {
    setPreview(null);
    setUsages(null);
    setError(null);
  }, []);

  const loadPreview = useCallback(() => {
    reset();
    startTransition(async () => {
      const result = await previewDraftQuestionDeleteAction(questionId);
      if (result.ok) {
        setPreview(result);
        return;
      }
      if (result.error === "in_use") {
        setUsages(result.usages ?? []);
        setError(t("errors.in_use"));
        return;
      }
      const key = DELETE_ERRORS.includes(result.error as (typeof DELETE_ERRORS)[number]) ? result.error : "saveFailed";
      setError(t(`errors.${key}` as "errors.saveFailed"));
    });
  }, [questionId, reset, t]);

  useEffect(() => {
    if (!open) return;
    loadPreview();
  }, [open, loadPreview]);

  if (questionStatus !== "draft") return null;

  const confirmDelete = () => {
    setError(null);
    startTransition(async () => {
      const result = await confirmDraftQuestionDeleteAction(questionId, from);
      if (result.ok) {
        rememberQuestionDeletedFlash();
        setOpen(false);
        router.push(backHref);
        router.refresh();
        return;
      }
      if (result.error === "in_use") {
        setUsages(result.usages ?? []);
        setError(t("errors.in_use"));
        return;
      }
      const key = DELETE_ERRORS.includes(result.error as (typeof DELETE_ERRORS)[number]) ? result.error : "saveFailed";
      setError(t(`errors.${key}` as "errors.saveFailed"));
    });
  };

  return (
    <>
      <button type="button" className={c.buttonSecondary} data-testid="question-delete-open" disabled={pending} onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" size={15} /> {t("button")}
      </button>
      <AdminDialog open={open} title={t("title")} description={preview ? t("body", { preview: preview.question.preview }) : t("loadingBody")} onClose={() => setOpen(false)}>
        {error ? (
          <p className={cn(c.banner, c.bannerError)} role="alert">
            {error}
          </p>
        ) : null}
        {usages?.length ? (
          <ul className={styles.deleteUsageList} data-testid="question-delete-usages">
            {usages.map((usage) => (
              <li key={`${usage.kind}-${usage.id}`}>
                <span>{usage.title || usage.id}</span>{" "}
                <span className={styles.deleteUsageMeta}>
                  {t(`usageKinds.${usage.kind}` as "usageKinds.exam_paper")} · {t(`usageActions.${usage.action}` as "usageActions.retain_history")}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className={paper.dialogFoot}>
          <button type="button" className={cn(paper.btn, paper.btnSecondary)} disabled={pending} onClick={() => setOpen(false)}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className={cn(paper.btn, paper.btnDanger)}
            data-testid="question-delete-confirm"
            disabled={pending || !preview}
            onClick={confirmDelete}
          >
            {pending ? <Loader2 aria-hidden="true" size={16} /> : <Trash2 aria-hidden="true" size={16} />}
            {t("confirm")}
          </button>
        </div>
        <p className={styles.previewNote}>
          <a href={adminRoutes.examPapers}>{t("papersHint")}</a>
        </p>
      </AdminDialog>
    </>
  );
}