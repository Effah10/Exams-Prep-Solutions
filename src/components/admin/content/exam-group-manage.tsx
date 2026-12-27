"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { deleteExamGroupPapersAction, detachExamGroupMemberAction, replaceExamGroupMemberAction } from "@/lib/content/exam-group-actions";
import { ConfirmDialog } from "./exam-paper-ui";
import { componentLabelForProfile, profileForSubject } from "@/lib/content/exam-organisation";
import type { BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import styles from "@/components/admin/content/exam-paper.module.css";

export function ExamGroupManage({
  groupId,
  papers,
  canEdit,
  canDelete,
  candidates,
  expectedComponents,
  linkedComponents,
  subjectName,
}: {
  groupId: string;
  papers: Array<{ id: string; name: string; componentLabel?: string | null }>;
  canEdit: boolean;
  canDelete: boolean;
  candidates: BulkPaperRow[];
  expectedComponents: string[];
  linkedComponents: string[];
  subjectName: string;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [paperId, setPaperId] = useState(papers[0]?.id ?? "");
  const [replacementId, setReplacementId] = useState("");
  const [componentKey, setComponentKey] = useState(linkedComponents[0] ?? expectedComponents[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const profile = profileForSubject(subjectName);
  if (!canEdit) return null;
  const issueText = (code: string) => t(`associateErrors.${code}` as "associateErrors.saveFailed");
  return (
    <div className={styles.examGroupManage} data-testid="exam-group-manage" data-group-action>
      <label>
        <span>{t("groupViewComponents")}</span>
        <select value={paperId} onChange={(event) => setPaperId(event.target.value)}>
          {papers.map((paper) => <option key={paper.id} value={paper.id}>{paper.componentLabel || paper.name}</option>)}
        </select>
      </label>
      <button
        type="button"
        className={styles.bulkLink}
        disabled={pending || !paperId}
        onClick={() => start(async () => {
          const result = await detachExamGroupMemberAction({ groupId, paperId });
          if ("error" in result) setError(issueText(result.error ?? "saveFailed"));
          else {
            setError(null);
            router.refresh();
          }
        })}
      >
        {t("groupDetach")}
      </button>
      {candidates.length ? (
        <>
          <select aria-label={t("associateComponent")} value={componentKey} onChange={(event) => setComponentKey(event.target.value)}>
            {(linkedComponents.length ? linkedComponents : expectedComponents).map((key) => (
              <option key={key} value={key}>{componentLabelForProfile(profile, key)}</option>
            ))}
          </select>
          <select aria-label={t("groupReplace")} value={replacementId} onChange={(event) => setReplacementId(event.target.value)}>
            <option value="">{t("groupReplace")}</option>
            {candidates.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <button
            type="button"
            className={styles.bulkLink}
            disabled={pending || !replacementId || !componentKey}
            onClick={() => start(async () => {
              const result = await replaceExamGroupMemberAction({
                groupId,
                componentKey,
                paperId: replacementId,
                componentLabel: componentLabelForProfile(profile, componentKey),
              });
              if ("error" in result) setError(issueText(result.error ?? "saveFailed"));
              else {
                setError(null);
                router.refresh();
              }
            })}
          >
            {t("groupReplaceConfirm")}
          </button>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {canDelete ? (
        <button type="button" className={styles.bulkLink} disabled={pending} onClick={() => { setError(null); setConfirmDelete(true); }}>
          {t("deleteGroupPapers")}
        </button>
      ) : null}
      <ConfirmDialog
        open={confirmDelete}
        title={t("deleteGroupPapers")}
        description={t("deleteGroupPapersBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("deleteGroupPapers")}
        pendingLabel={t("saving")}
        pending={pending}
        error={error}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => start(async () => {
          const result = await deleteExamGroupPapersAction({ groupId, paperIds: papers.map(({ id }) => id) });
          if ("error" in result) setError(issueText(result.error ?? "saveFailed"));
          else { setConfirmDelete(false); router.refresh(); }
        })}
      >
        <ul>{papers.map((paper) => <li key={paper.id}>{paper.name}</li>)}</ul>
      </ConfirmDialog>
    </div>
  );
}
