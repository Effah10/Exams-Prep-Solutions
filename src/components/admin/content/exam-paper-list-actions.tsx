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
  const [mode, setMode] = useState<null | "publish" | "archive" | "restore">(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<ExamPaperStatusState["blockers"]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [deletePending, startDelete] = useTransition();
  const publishing = mode === "publish";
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
          ...(canEdit && status === "draft"
            ? [{
                key: "publish",
                label: t("publish"),
                onSelect: () => {
                  setError(null);
                  setBlockers([]);
                  setMode("publish");
                },
              }]
            : []),
          ...(canEdit && status !== "archived"
            ? [{
                key: "archive",
                label: t("archive"),
                onSelect: () => {
                  setError(null);
                  setBlockers([]);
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
                  setBlockers([]);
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
        title={t(publishing ? "publishConfirmTitle" : restoring ? "restoreTitle" : "archiveTitle")}
        description={t(publishing ? "publishConfirmBody" : restoring ? "restoreBody" : "archiveBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t(publishing ? "publishConfirmAction" : restoring ? "restoreConfirm" : "archiveConfirm")}
        pendingLabel={t("saving")}
        pending={pending}
        error={error}
        onCancel={() => setMode(null)}
        testId={publishing ? "exam-paper-publish-dialog" : restoring ? "exam-paper-restore-dialog" : "exam-paper-archive-dialog"}
        onConfirm={() => {
          if (!mode) return;
          setError(null);
          setBlockers([]);
          const nextStatus = mode === "publish" ? "published" : mode === "archive" ? "archived" : "draft";
          startTransition(async () => {
            const formData = new FormData();
            formData.set("id", paperId);
            formData.set("status", nextStatus);
            formData.set("fromStatus", status);
            formData.set("fromList", "true");
            if (mode === "publish") formData.set("confirmQuestions", "true");
            if (filterQuery) formData.set("from", filterQuery);
            const result = await statusAction({}, formData);
            if (result?.error) {
              setError(
                result.detail
                  ? `${t(`statusErrors.${result.error}`)} — ${result.detail}`
                  : t(`statusErrors.${result.error}`),
              );
              setBlockers(result.blockers ?? []);
              return;
            }
            setMode(null);
            router.refresh();
          });
        }}
      >
        {blockers?.length ? (
          <ul className={styles.bulkConfirmList} data-testid="exam-paper-list-publish-blockers">
            {blockers.map((blocker, idx) => (
              <li key={`${blocker.questionId ?? "blocker"}-${idx}`}>
                <span>{blocker.reason}</span>
                {blocker.href ? (
                  <>
                    {" "}
                    <a href={blocker.href}>{blocker.questionLabel ? `Fix ${blocker.questionLabel}` : t("viewEdit")}</a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </ConfirmDialog>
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
