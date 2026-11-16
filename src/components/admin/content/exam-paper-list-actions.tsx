"use client";

import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { ActionMenu, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { setExamPaperStatusAction } from "@/lib/content/exam-paper-actions";
import type { ExamPaperStatusState } from "@/lib/content/exam-paper-rules";
import type { QuestionState } from "@/lib/content/question-rules";

type StatusAction = (state: ExamPaperStatusState, formData: FormData) => Promise<ExamPaperStatusState>;

export function ExamPaperListActions({
  paperId,
  status,
  href,
  canEdit,
  statusAction = setExamPaperStatusAction,
}: {
  paperId: string;
  status: QuestionState;
  href: string;
  canEdit: boolean;
  statusAction?: StatusAction;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [mode, setMode] = useState<null | "archive" | "restore">(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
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
            const result = await statusAction({}, formData);
            if (result?.error) setError(t(`statusErrors.${result.error}`));
          });
        }}
      />
    </div>
  );
}
