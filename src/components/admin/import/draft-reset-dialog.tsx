"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { parseExamPaperSession } from "@/lib/content/exam-paper-rules";
import {
  confirmDraftResetAction,
  previewDraftResetAction,
  type DraftResetConfirmError,
  type DraftResetConfirmResult,
  type DraftResetMode,
  type DraftResetPreview,
} from "@/lib/import/import-batch-actions";

const KEEP_REASONS = [
  "linked_existing",
  "not_draft",
  "published_owned",
  "used_in_attempt",
  "other_paper",
  "other_import",
  "exam_linked",
  "paper_published",
  "paper_archived",
  "missing",
  "not_saved_here",
] as const;

const ERROR_KEYS = [
  "permission",
  "invalid",
  "not_found",
  "stale_preview",
  "withdraw_first",
  "not_draft_paper",
  "referenced",
  "saveFailed",
  "loadFailed",
] as const;

function errorMessage(
  t: ReturnType<typeof useTranslations<"admin.import.draftReset">>,
  code: DraftResetConfirmError | "loadFailed",
  detail?: string | null,
) {
  const key = ERROR_KEYS.includes(code as (typeof ERROR_KEYS)[number]) ? code : "saveFailed";
  const base = t(`errors.${key}` as "errors.saveFailed");
  return detail ? `${base} (${detail})` : base;
}

export function DraftResetDialog({
  open,
  onClose,
  mode: initialMode,
  batchId,
  paperId,
  canChoosePaperReset = false,
  paperHref,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  mode: DraftResetMode;
  batchId?: string;
  paperId?: string;
  canChoosePaperReset?: boolean;
  paperHref?: string;
  /** Called only after the dialog has closed following a successful delete. */
  onSuccess?: (result: DraftResetConfirmResult) => void;
}) {
  const t = useTranslations("admin.import.draftReset");
  const keepT = useTranslations("admin.import.keepReasons");
  const paperTypesT = useTranslations("admin.examPapers.types");
  const sessionsT = useTranslations("admin.examPapers.sessions");
  const [mode, setMode] = useState<DraftResetMode>(initialMode);
  const [preview, setPreview] = useState<DraftResetPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const loadedKey = useRef<string | null>(null);
  const pendingSuccess = useRef<DraftResetConfirmResult | null>(null);

  const [shown, setShown] = useState({ open, initialMode });
  if (shown.open !== open || shown.initialMode !== initialMode) {
    setShown({ open, initialMode });
    setMode(initialMode);
  }
  const previewKey = open ? `${mode}:${batchId ?? ""}:${paperId ?? ""}` : null;
  const [shownPreviewKey, setShownPreviewKey] = useState<string | null>(null);
  if (shownPreviewKey !== previewKey) {
    setShownPreviewKey(previewKey);
    setPreview(null);
    setLoadError(null);
    setConfirmError(null);
  }

  const loadPreview = useCallback(
    () => {
      startTransition(async () => {
        const response = await previewDraftResetAction({
          mode,
          batchId,
          paperId,
        });
        if ("error" in response) {
          setLoadError(errorMessage(t, response.error === "permission" || response.error === "invalid" ? response.error : "loadFailed"));
          return;
        }
        setPreview(response.preview);
      });
    },
    [batchId, mode, paperId, startTransition, t],
  );

  useEffect(() => {
    if (!open) {
      loadedKey.current = null;
      const success = pendingSuccess.current;
      pendingSuccess.current = null;
      if (success) {
        // Defer until after dialog unmount clears body scroll-lock / focus restore.
        queueMicrotask(() => onSuccess?.(success));
      }
      return;
    }
    if (loadedKey.current === previewKey) return;
    loadedKey.current = previewKey;
    loadPreview();
  }, [loadPreview, onSuccess, open, previewKey]);

  const blocked = Boolean(preview?.block);
  const paper = preview?.paper;

  const sessionKey = parseExamPaperSession(paper?.session);
  const sessionLabel = sessionKey ? sessionsT(sessionKey) : null;

  const confirm = () => {
    if (!preview || preview.block) return;
    setConfirmError(null);
    startTransition(async () => {
      const response = await confirmDraftResetAction({
        mode,
        batchId,
        paperId,
        expected: preview.expected,
      });
      if ("error" in response) {
        setConfirmError(errorMessage(t, response.error, response.detail));
        if (response.error === "stale_preview") {
          loadedKey.current = previewKey;
          setLoadError(null);
          setPreview(null);
          loadPreview();
        }
        return;
      }
      // Close immediately so scroll-lock/backdrop cannot race with navigation/list updates.
      pendingSuccess.current = response;
      onClose();
    });
  };

  const close = () => {
    if (pending) return;
    onClose();
  };

  const title = mode === "paper" ? t("titlePaper") : t("titleImport");

  return (
    <AdminDialog open={open} title={title} description={t("lede")} onClose={close}>
      <div className={styles.dialogBody} data-testid="draft-reset-dialog">
        {loadError ? (
          <p className={styles.error} role="alert">
            {loadError}
          </p>
        ) : null}
        {!preview && !loadError ? (
          <p className={styles.hint} role="status">
            <Loader2 aria-hidden="true" size={16} className={styles.spin} /> {t("loading")}
          </p>
        ) : null}
        {preview ? (
          <>
            {canChoosePaperReset && preview.paper?.id ? (
              <fieldset className={styles.choiceStack}>
                <legend className="sr-only">{t("modeLegend")}</legend>
                <label className={styles.hint}>
                  <input
                    type="radio"
                    name="draft-reset-mode"
                    checked={mode === "import"}
                    disabled={pending}
                    onChange={() => {
                      setMode("import");
                      loadedKey.current = null;
                    }}
                  />{" "}
                  {t("choiceImportOnly")}
                </label>
                <label className={styles.hint}>
                  <input
                    type="radio"
                    name="draft-reset-mode"
                    checked={mode === "paper"}
                    disabled={pending}
                    onChange={() => {
                      setMode("paper");
                      loadedKey.current = null;
                    }}
                  />{" "}
                  {t("choicePaperAndImports")}
                </label>
              </fieldset>
            ) : null}

            {preview.block === "not_found" ? <p className={styles.hint}>{t("notFound")}</p> : null}

            {paper ? (
              <div className={styles.deleteSummary} data-testid="draft-reset-paper">
                <p>
                  {t("paperLine", {
                    subject: paper.subjectName ?? "—",
                    year: paper.year ?? "—",
                    session: sessionLabel ?? t("sessionUnspecified"),
                    type: paper.paperType ? paperTypesT(paper.paperType as "objective") : "—",
                  })}
                </p>
                {paper.title ? <p className={styles.hint}>{paper.title}</p> : null}
                <p className={styles.hint}>{t("paperId", { id: paper.id })}</p>
              </div>
            ) : null}

            {preview.imports.length ? (
              <ul className={styles.warnings}>
                {preview.imports.map((entry) => (
                  <li key={entry.id}>
                    {t("importLine", {
                      filename: entry.filename,
                      count: entry.itemCount,
                      id: entry.id,
                      status: entry.status,
                    })}
                  </li>
                ))}
              </ul>
            ) : null}

            {preview.sharedImports.length ? (
              <ul className={styles.warnings}>
                {preview.sharedImports.map((entry) => (
                  <li key={entry.id}>
                    {t("sharedImport", { filename: entry.filename, reason: t("sharedImportReason") })}
                  </li>
                ))}
              </ul>
            ) : null}

            <h3 className={styles.hint}>{t("countsHeading")}</h3>
            <div className={styles.deleteSummary}>
              <p>{t("countsLine", { ...preview.counts })}</p>
            </div>

            {preview.questionsToDelete.length ? (
              <ul className={styles.warnings}>
                {preview.questionsToDelete.slice(0, 12).map((row) => (
                  <li key={`${row.itemId ?? row.questionId}-del`}>
                    {t("questionDelete", { number: row.sourceNumber ?? "?", id: row.questionId })}
                  </li>
                ))}
                {preview.questionsToDelete.length > 12 ? (
                  <li>{t("moreQuestions", { count: preview.questionsToDelete.length - 12 })}</li>
                ) : null}
              </ul>
            ) : null}

            {preview.questionsToKeep.length ? (
              <ul className={styles.warnings}>
                {preview.questionsToKeep.slice(0, 8).map((row) => (
                  <li key={`${row.itemId ?? row.questionId}-keep`}>
                    {t("questionKeep", {
                      number: row.sourceNumber ?? "?",
                      reason:
                        row.reason && KEEP_REASONS.includes(row.reason as (typeof KEEP_REASONS)[number])
                          ? keepT(row.reason as (typeof KEEP_REASONS)[number])
                          : row.reason ?? keepT("missing"),
                    })}
                  </li>
                ))}
              </ul>
            ) : null}

            {preview.block === "withdraw_first" ? (
              <>
                <p className={styles.error} role="alert">
                  {t("withdrawFirst")}
                </p>
                {(preview.live?.questions.length ?? 0) > 0 ? (
                  <ul className={styles.warnings}>
                    {preview.live?.questions.map((row) => (
                      <li key={row.id}>
                        {t("liveQuestion", { number: row.sourceNumber ?? "?", status: row.status })}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {paperHref ? (
                  <p>
                    <Link href={paperHref}>{t("openPaper")}</Link>
                  </p>
                ) : null}
              </>
            ) : null}

            {preview.block && preview.block !== "withdraw_first" && preview.block !== "not_found" ? (
              <p className={styles.error} role="alert">
                {t(`errors.${preview.block}` as "errors.referenced")}
              </p>
            ) : null}

            {confirmError ? (
              <p className={styles.error} role="alert" data-testid="draft-reset-confirm-error">
                {confirmError}
              </p>
            ) : null}

            <div className={styles.dialogActions}>
              <button type="button" className={common.buttonSecondary} disabled={pending} onClick={close}>
                {t("cancel")}
              </button>
              <button
                type="button"
                className={common.button}
                data-testid="draft-reset-confirm"
                disabled={pending || blocked}
                onClick={confirm}
              >
                {pending ? t("deleting") : t("confirm")}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </AdminDialog>
  );
}
