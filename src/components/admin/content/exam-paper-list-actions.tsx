"use client";

import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { ActionMenu, AdminDialog, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { deleteExamPaperAction, setExamPaperStatusAction } from "@/lib/content/exam-paper-actions";
import type { ExamPaperDeleteState, ExamPaperStatusState } from "@/lib/content/exam-paper-rules";
import type { QuestionState } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/content/exam-paper.module.css";

type StatusAction = (state: ExamPaperStatusState, formData: FormData) => Promise<ExamPaperStatusState>;
type DeleteAction = (state: ExamPaperDeleteState, formData: FormData) => Promise<ExamPaperDeleteState>;

export function ExamPaperListActions({
  paperId,
  status,
  href,
  canEdit,
  canDelete = false,
  filterQuery = "",
  statusAction = setExamPaperStatusAction,
  deleteAction = deleteExamPaperAction,
}: {
  paperId: string;
  status: QuestionState;
  href: string;
  canEdit: boolean;
  canDelete?: boolean;
  filterQuery?: string;
  statusAction?: StatusAction;
  deleteAction?: DeleteAction;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [mode, setMode] = useState<null | "archive" | "restore">(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [deletePending, startDelete] = useTransition();
  const restoring = mode === "restore";

  return (
    <div data-testid="exam-paper-list-actions">
      <ActionMenu
        label={t("moreActions")}
        trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
        items={[
          {
            key: "view",
            label: t("viewEdit"),
            onSelect: () => router.push(href),
          },
          ...(canEdit && status !== "archived"
            ? [{
                key: "archive",
                label: t("archive"),
                onSelect: () => {
                  setError(null);
                  setMode("archive");
                },
              }]
            : []),
          ...(canEdit && status === "archived"
            ? [{
                key: "restore",
                label: t("restoreDraft"),
                onSelect: () => {
                  setError(null);
                  setMode("restore");
                },
              }]
            : []),
          ...(canDelete
            ? [{
                key: "delete",
                label: t("deletePaper"),
                tone: "danger" as const,
                onSelect: () => {
                  setDeleteError(null);
                  setDeleteOpen(true);
                },
              }]
            : []),
        ]}
      />
      <ConfirmDialog
        open={mode != null}
        title={t(restoring ? "restoreTitle" : "archiveTitle")}
        description={t(restoring ? "restoreBody" : "archiveBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t(restoring ? "restoreConfirm" : "archiveConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        error={error}
        onCancel={() => setMode(null)}
        testId={restoring ? "exam-paper-restore-dialog" : "exam-paper-archive-dialog"}
        onConfirm={() => {
          if (!mode) return;
          setError(null);
          const nextStatus = mode === "archive" ? "archived" : "draft";
          startTransition(async () => {
            const formData = new FormData();
            formData.set("id", paperId);
            formData.set("status", nextStatus);
            formData.set("fromStatus", status);
            if (filterQuery) formData.set("from", filterQuery);
            const result = await statusAction({}, formData);
            if (result?.error) setError(t(`statusErrors.${result.error}`));
          });
        }}
      />
      <AdminDialog
        open={deleteOpen}
        title={t("deleteTitle")}
        description={t("deleteBody")}
        onClose={() => {
          if (!deletePending) setDeleteOpen(false);
        }}
      >
        <form
          className={styles.dialogStack}
          data-testid="exam-paper-list-delete-dialog"
          onSubmit={(event) => {
            event.preventDefault();
            setDeleteError(null);
            startDelete(async () => {
              const formData = new FormData();
              formData.set("id", paperId);
              if (filterQuery) formData.set("from", filterQuery);
              const result = await deleteAction({}, formData);
              if (result?.error) setDeleteError(t(`deleteErrors.${result.error}` as "deleteErrors.deleteFailed"));
            });
          }}
        >
          {deleteError ? <p className={styles.error} role="alert">{deleteError}</p> : null}
          <div className={cn(styles.dialogFoot, styles.dialogFootCenter)}>
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={deletePending}
              onClick={() => setDeleteOpen(false)}
            >
              {t("cancel")}
            </button>
            <button type="submit" className={cn(styles.btn, styles.btnDanger)} disabled={deletePending} data-testid="exam-paper-list-delete-confirm">
              {deletePending ? t("saving") : t("deletePaper")}
            </button>
          </div>
        </form>
      </AdminDialog>
    </div>
  );
}
