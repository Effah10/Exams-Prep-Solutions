"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import paperStyles from "@/components/admin/content/exam-paper.module.css";
import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { paperUsageAction, type PaperUsage } from "@/lib/import/reconcile-actions";
import { cn } from "@/utils/cn";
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
  onReplace,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  mode: DraftResetMode;
  batchId?: string;
  paperId?: string;
  canChoosePaperReset?: boolean;
  paperHref?: string;
  /** Offered when the paper itself cannot be deleted. */
  onReplace?: () => void;
  /** Called only after the dialog has closed following a successful delete. */
  onSuccess?: (result: DraftResetConfirmResult) => void;
}) {
  const t = useTranslations("admin.import.draftReset");
  const keepT = useTranslations("admin.import.keepReasons");
  const paperTypesT = useTranslations("admin.examPapers.types");
  const sessionsT = useTranslations("admin.examPapers.sessions");
  const [mode, setMode] = useState<DraftResetMode>(initialMode);
  const [preview, setPreview] = useState<DraftResetPreview | null>(null);
  const [usage, setUsage] = useState<PaperUsage | null>(null);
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
        const target = response.preview.paper?.id;
        const used = target ? await paperUsageAction(target).catch(() => null) : null;
        setUsage(used?.ok ? used.usage : null);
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
  const liveCount = preview?.live?.questions.length ?? 0;
  const sharedCount = preview?.questionsToKeep.filter((row) => row.reason === "other_paper").length ?? 0;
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
              <p data-testid="draft-reset-paper">
                <strong>
                  {t("paperLine", {
                    subject: paper.subjectName ?? "—",
                    year: paper.year ?? "—",
                    session: sessionLabel ?? t("sessionUnspecified"),
                    type: paper.paperType ? paperTypesT(paper.paperType as "objective") : "—",
                  })}
                </strong>
                {paper.title ? ` · ${paper.title}` : ""}
              </p>
            ) : null}

            <dl className={paperStyles.removalFacts} data-testid="draft-reset-summary">
              {mode === "paper" && !blocked ? <div><dt>{t("facts.papers")}</dt><dd>{paper ? 1 : 0}</dd></div> : null}
              {!blocked ? <div><dt>{t("facts.delete")}</dt><dd>{preview.counts.questionsToDelete}</dd></div> : null}
              <div><dt>{t("facts.keep")}</dt><dd>{preview.counts.questionsToKeep}</dd></div>
              {sharedCount ? <div><dt>{t("facts.shared")}</dt><dd>{sharedCount}</dd></div> : null}
              {liveCount ? <div><dt>{t("facts.published")}</dt><dd>{liveCount}</dd></div> : null}
              {usage ? <div><dt>{t("facts.attempts")}</dt><dd>{usage.attempts}</dd></div> : null}
              {!blocked ? <div><dt>{t("facts.imports")}</dt><dd>{preview.counts.imports}</dd></div> : null}
              {!blocked ? <div><dt>{t("facts.files")}</dt><dd>{preview.counts.uploads}</dd></div> : null}
            </dl>
            <p className={styles.hint}>{t(mode === "paper" ? "bankNotePaper" : "bankNoteImport")}</p>

            {preview.block === "withdraw_first" || preview.block === "referenced" || preview.block === "not_draft_paper" ? (
              <div role="alert" className={styles.error} data-testid="draft-reset-blocked">
                <p>{preview.block === "withdraw_first" ? t("withdrawFirst") : t(`errors.${preview.block}`)}</p>
                {onReplace ? <p>{t("replaceInstead")}</p> : null}
                {!onReplace && paperHref ? <p><Link href={paperHref}>{t("openPaper")}</Link></p> : null}
              </div>
            ) : null}

            {preview.questionsToDelete.length || preview.questionsToKeep.length || preview.imports.length || preview.sharedImports.length || liveCount ? (
              <details className={paperStyles.removalDetails}>
                <summary>{t("showDetails")}</summary>
                {preview.questionsToDelete.length ? (
                  <>
                    <h3 className={styles.hint}>{t("facts.delete")}</h3>
                    <ul>
                      {preview.questionsToDelete.map((row) => <li key={`${row.itemId ?? row.questionId}-del`}>{t("questionNumber", { number: row.sourceNumber ?? "?" })}</li>)}
                    </ul>
                  </>
                ) : null}
                {preview.questionsToKeep.length ? (
                  <>
                    <h3 className={styles.hint}>{t("facts.keep")}</h3>
                    <ul>
                      {preview.questionsToKeep.map((row) => (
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
                  </>
                ) : null}
                {liveCount ? (
                  <>
                    <h3 className={styles.hint}>{t("facts.published")}</h3>
                    <ul>{preview.live?.questions.map((row) => <li key={row.id}>{t("questionNumber", { number: row.sourceNumber ?? "?" })}</li>)}</ul>
                  </>
                ) : null}
                {preview.imports.length || preview.sharedImports.length ? (
                  <>
                    <h3 className={styles.hint}>{t("facts.imports")}</h3>
                    <ul>
                      {preview.imports.map((entry) => <li key={entry.id}>{t("importLine", { filename: entry.filename, count: entry.itemCount })}</li>)}
                      {preview.sharedImports.map((entry) => <li key={entry.id}>{t("sharedImport", { filename: entry.filename, reason: t("sharedImportReason") })}</li>)}
                    </ul>
                  </>
                ) : null}
              </details>
            ) : null}

            {confirmError ? (
              <p className={styles.error} role="alert" data-testid="draft-reset-confirm-error">
                {confirmError}
              </p>
            ) : null}

            <div className={cn(paperStyles.dialogFoot, paperStyles.stickyFoot)}>
              <button type="button" className={cn(paperStyles.btn, paperStyles.btnSecondary)} disabled={pending} onClick={close}>
                {t("cancel")}
              </button>
              {blocked && onReplace ? (
                <button type="button" className={cn(paperStyles.btn, paperStyles.btnPrimary)} onClick={onReplace}>{t("replace")}</button>
              ) : (
                <button
                  type="button"
                  className={cn(paperStyles.btn, paperStyles.btnDanger)}
                  data-testid="draft-reset-confirm"
                  disabled={pending || blocked}
                  onClick={confirm}
                >
                  {pending ? t("deleting") : t("confirm")}
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>
    </AdminDialog>
  );
}
