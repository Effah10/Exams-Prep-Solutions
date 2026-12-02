"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import { RichContent } from "@/components/content/rich-content";
import {
  approvePaperTheoryAnswerAction,
  attachPaperTheorySolutionsAction,
  bulkApprovePaperTheoryAnswersAction,
  listPaperAnswerReviewsAction,
  prepareMissingPaperAnswersAction,
  suggestPaperAnswerAndMarksAction,
  useAiForTheoryMarkingAction,
} from "@/lib/content/paper-answers-actions";
import {
  meaningfulPoints,
  suggestMarkingPointsFromAnswer,
  totalMarks,
  validatePointsAgainstScheme,
  type MarksSource,
  type PaperAnswerReviewPoint,
  type PaperAnswerReviewRow,
} from "@/lib/content/paper-answers-review";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

function sourceLabel(t: ReturnType<typeof useTranslations>, source: MarksSource) {
  return t(`answersReview.sources.${source}`);
}

function ReviewCard({
  paperId,
  row,
  readOnly,
  focus,
  selected,
  onToggleSelect,
  marksAreAiEstimate,
  onApproved,
  onDraftSaved,
}: {
  paperId: string;
  row: PaperAnswerReviewRow;
  readOnly: boolean;
  focus: boolean;
  selected: boolean;
  onToggleSelect: (questionId: string) => void;
  marksAreAiEstimate: boolean;
  onApproved: (questionId: string) => void;
  onDraftSaved: (
    questionId: string,
    draft: {
      modelAnswer: string;
      points: PaperAnswerReviewPoint[];
      answerSource: PaperAnswerReviewRow["answerSource"];
      marksAreAiEstimate?: boolean;
    },
  ) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const cardRef = useRef<HTMLElement | null>(null);
  const [modelAnswer, setModelAnswer] = useState(row.modelAnswer);
  const [points, setPoints] = useState<PaperAnswerReviewPoint[]>(() => meaningfulPoints(row.points));
  const [marksEntry, setMarksEntry] = useState<"ready" | "manual" | "none">(
    meaningfulPoints(row.points).length ? "ready" : row.modelAnswer.trim() || row.hasImportedSuggestion ? "none" : "manual",
  );
  const [updatedAt, setUpdatedAt] = useState(row.updatedAt);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [diagramFlag, setDiagramFlag] = useState(row.diagramFlag);
  const [pending, startTransition] = useTransition();
  const [suggesting, setSuggesting] = useState(false);
  const maximum = row.studentMaximum ?? row.printedMarks ?? row.paperMarks;
  const editHref = `${adminRoutes.questions}/${row.questionId}`;
  const marksTotal = totalMarks(points);
  const staffApproved = row.staffApproved;
  const marksCheck = validatePointsAgainstScheme(points, maximum, row.creditCap);
  const hasFigure = row.figures.length > 0;

  useEffect(() => {
    setModelAnswer(row.modelAnswer);
    setPoints(meaningfulPoints(row.points));
    setMarksEntry(meaningfulPoints(row.points).length ? "ready" : row.modelAnswer.trim() || row.hasImportedSuggestion ? "none" : "manual");
    setUpdatedAt(row.updatedAt);
    setDiagramFlag(row.diagramFlag);
  }, [row.questionId, row.updatedAt, row.modelAnswer, row.points, row.diagramFlag, row.hasImportedSuggestion]);

  useEffect(() => {
    if (!focus || !cardRef.current) return;
    cardRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focus]);

  const approve = () => {
    setError(null);
    setStatusNote(null);
    startTransition(async () => {
      const result = await approvePaperTheoryAnswerAction({
        paperId,
        questionId: row.questionId,
        modelAnswer,
        points,
        expectedUpdatedAt: updatedAt,
      });
      if ("error" in result) {
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      setUpdatedAt(result.updatedAt);
      onApproved(row.questionId);
    });
  };

  const enterManually = () => {
    setMarksEntry("manual");
    setPoints((current) => (meaningfulPoints(current).length ? current : [{ text: "", marks: maximum ?? 1 }]));
  };

  const suggestPoints = () => {
    const suggested = suggestMarkingPointsFromAnswer(modelAnswer, row.creditCap ?? maximum, row.questionText);
    setPoints(suggested.length ? suggested : [{ text: "", marks: maximum ?? 1 }]);
    setMarksEntry(suggested.length ? "ready" : "manual");
  };

  const suggestAnswerAndMarks = () => {
    setError(null);
    setStatusNote(t("answersReview.suggesting"));
    setSuggesting(true);
    startTransition(async () => {
      const result = await suggestPaperAnswerAndMarksAction({ paperId, questionId: row.questionId });
      setSuggesting(false);
      if ("error" in result) {
        setStatusNote(null);
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      setDiagramFlag(result.diagramFlag);
      setModelAnswer(result.modelAnswer);
      if (result.points.length) {
        setPoints(result.points);
        setMarksEntry("ready");
      } else {
        setMarksEntry("manual");
        setPoints([{ text: "", marks: result.studentMaximum ?? 1 }]);
      }
      onDraftSaved(row.questionId, {
        modelAnswer: result.modelAnswer,
        points: result.points,
        answerSource: result.answerSource,
      });
      setStatusNote(t("answersReview.draftReady"));
    });
  };

  const useAiForQuestion = () => {
    setError(null);
    setStatusNote(t("answersReview.suggesting"));
    setSuggesting(true);
    startTransition(async () => {
      const result = await useAiForTheoryMarkingAction({ paperId, questionIds: [row.questionId] });
      setSuggesting(false);
      if ("error" in result) {
        setStatusNote(null);
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      const draft = result.drafts[0];
      if (!draft) {
        setStatusNote(result.preservedApproved > 0 ? t("answersReview.preservedApproved") : null);
        return;
      }
      setModelAnswer(draft.modelAnswer);
      setPoints(draft.points);
      setMarksEntry(draft.points.length ? "ready" : "manual");
      onDraftSaved(row.questionId, {
        modelAnswer: draft.modelAnswer,
        points: draft.points,
        answerSource: draft.answerSource,
        marksAreAiEstimate: draft.marksAreAiEstimate,
      });
      setStatusNote(
        draft.marksAreAiEstimate
          ? t("answersReview.aiEstimateNotice", { max: draft.proposedMaximum })
          : t("answersReview.aiSourceMarksNotice", { max: draft.proposedMaximum }),
      );
    });
  };

  return (
    <article
      ref={cardRef}
      id={`paper-answer-${row.questionId}`}
      className={styles.reviewCard}
      data-testid={`paper-answer-review-${row.questionId}`}
      data-focus={focus || undefined}
      data-approved={staffApproved || undefined}
    >
      <header className={styles.reviewCardHead}>
        <p className={styles.reviewTitle} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          {!readOnly && !staffApproved ? (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(row.questionId)}
              aria-label={t("answersReview.selectQuestion", { number: row.sourceNumber ?? row.paperPosition })}
            />
          ) : null}
          <span>
            {t("theoryPaperLabel", {
              theory: row.sourceNumber ?? "?",
              position: row.paperPosition,
            })}
          </span>
          {marksAreAiEstimate || row.marksSource === "ai" ? (
            <span className={styles.meta} style={{ fontWeight: 600 }}>
              · {t("answersReview.aiEstimateBadge")}
            </span>
          ) : null}
        </p>
        <div className={styles.reviewPrompt} data-testid="paper-answer-prompt">
          <RichContent
            source={row.questionText}
            resolveAssetUrl={(src) => {
              if (src.startsWith("http")) return src;
              const path = src.startsWith("eps-asset:") ? src.slice("eps-asset:".length) : src;
              const figure = row.figures.find(
                (item) =>
                  item.src === src ||
                  item.src.includes(path) ||
                  (!item.src.startsWith("eps-asset:") && path && item.src.includes(path)),
              );
              if (figure && !figure.unreadable && figure.src.startsWith("http")) return figure.src;
              return null;
            }}
          />
        </div>
        {row.tableText ? (
          <pre className={styles.reviewTableText} data-testid="paper-answer-table-text">
            {row.tableText}
          </pre>
        ) : null}
        <p className={styles.memberMeta}>
          <span>{sourceLabel(t, row.marksSource)}</span>
          <span>
            {t("answersReview.answerSource", {
              source: t(`answersReview.answerSources.${row.answerSource}`),
            })}
          </span>
          {row.suggestionApproval ? (
            <span>
              {t("answersReview.suggestionStatus", {
                status: t(`answersReview.suggestionStatuses.${row.suggestionApproval}`),
              })}
            </span>
          ) : null}
          {marksTotal > 0 ? (
            <span>{t("marksMeta", { marks: marksTotal })}</span>
          ) : maximum != null ? (
            <span>{t("marksMeta", { marks: maximum })}</span>
          ) : (
            <span>{t("noMarks")}</span>
          )}
          {row.creditCap != null && maximum != null && row.creditCap !== maximum ? (
            <span>{t("answersReview.creditCap", { cap: row.creditCap })}</span>
          ) : null}
          {diagramFlag === "unreadable" ? <span>{t("answersReview.diagramUnreadable")}</span> : null}
          {staffApproved ? <span>{t("answersReview.approved")}</span> : <span>{t("answersReview.needsReview")}</span>}
        </p>
      </header>

      {hasFigure && row.figures.some((figure) => figure.unreadable) ? (
        <div className={styles.reviewRecovery} role="status" data-testid="paper-answer-diagram-recovery">
          <p className={styles.error}>
            {row.figures.some((figure) => figure.src.startsWith("eps-asset:") || figure.src.startsWith("http"))
              ? t("answersReview.diagramUnavailableToAi")
              : t("answersReview.diagramMissingForStudents")}
          </p>
          <div className={styles.reviewActions}>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending || suggesting} onClick={suggestAnswerAndMarks}>
              {t("answersReview.retry")}
            </button>
            <Link href={editHref} className={cn(styles.btn, styles.btnSecondary)}>
              {t("answersReview.replaceFigure")}
            </Link>
          </div>
        </div>
      ) : null}

      <label className={cn(common.label, styles.reviewField)}>
        {t("answersReview.modelAnswer")}
        <textarea
          className={cn(common.input, styles.reviewTextarea)}
          rows={5}
          value={modelAnswer}
          disabled={readOnly || pending}
          onChange={(event) => setModelAnswer(event.target.value)}
          data-testid="paper-answer-model"
        />
      </label>

      <div className={styles.reviewField}>
        <span className={common.label}>{t("answersReview.markingPoints")}</span>
        {marksEntry === "none" && modelAnswer.trim() ? (
          <div className={styles.reviewChoiceRow}>
            <p className={styles.meta}>{t("answersReview.answerWithoutMarks")}</p>
            <div className={styles.reviewActions}>
              <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={readOnly || pending} onClick={suggestPoints}>
                {t("answersReview.suggestPoints")}
              </button>
              <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={readOnly || pending} onClick={enterManually}>
                {t("answersReview.enterManually")}
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.markingPointList}>
            {points.map((point, index) => (
              <div key={index} className={styles.markingPointRow}>
                <label className={styles.markingPointText}>
                  <span className={styles.srOnly}>{t("answersReview.pointText")}</span>
                  <input
                    className={common.input}
                    value={point.text}
                    disabled={readOnly || pending}
                    placeholder={t("answersReview.pointText")}
                    onChange={(event) =>
                      setPoints((current) =>
                        current.map((rowPoint, rowIndex) =>
                          rowIndex === index ? { ...rowPoint, text: event.target.value } : rowPoint,
                        ),
                      )
                    }
                  />
                </label>
                <label className={styles.markingPointMarks}>
                  <span>{t("answersReview.marksLabel")}</span>
                  <input
                    className={common.input}
                    type="number"
                    min={0.25}
                    step={0.25}
                    value={point.marks}
                    disabled={readOnly || pending}
                    aria-label={t("answersReview.pointMarks")}
                    onChange={(event) =>
                      setPoints((current) =>
                        current.map((rowPoint, rowIndex) =>
                          rowIndex === index ? { ...rowPoint, marks: Number(event.target.value) || 0 } : rowPoint,
                        ),
                      )
                    }
                  />
                </label>
              </div>
            ))}
            {!readOnly ? (
              <button
                type="button"
                className={cn(styles.btn, styles.btnSecondary)}
                disabled={pending}
                onClick={() => setPoints((current) => [...current, { text: "", marks: 1 }])}
              >
                {t("answersReview.addPoint")}
              </button>
            ) : null}
            <p className={styles.totalMarks} data-testid="paper-answer-total-marks">
              {t("answersReview.totalMarks", { marks: marksTotal })}
              {maximum != null ? (
                <span>
                  {" "}
                  {t("answersReview.studentMaximum", { marks: maximum })}
                </span>
              ) : null}
            </p>
            {marksCheck.mismatch ? (
              <p className={styles.error} role="alert" data-testid="paper-answer-marks-mismatch">
                {t("answersReview.marksMismatch", { total: marksCheck.total, maximum: marksCheck.maximum ?? 0 })}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {statusNote ? (
        <p className={styles.filterNotice} role="status">
          {statusNote}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
          {!readOnly ? (
            <>
              {" "}
              <button type="button" className={styles.linkButton} disabled={pending || suggesting} onClick={suggestAnswerAndMarks}>
                {t("answersReview.retry")}
              </button>
            </>
          ) : null}
        </p>
      ) : null}

      <div className={styles.reviewCardActions}>
        <Link href={editHref} className={cn(styles.btn, styles.btnSecondary)}>
          {t("editQuestion")}
        </Link>
        {!readOnly && !staffApproved ? (
          <>
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending || suggesting}
              onClick={useAiForQuestion}
              data-testid={`use-ai-theory-${row.questionId}`}
            >
              {suggesting ? t("answersReview.suggesting") : t("answersReview.useAiForTheoryMarking")}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending || suggesting}
              onClick={suggestAnswerAndMarks}
              data-testid="paper-answer-suggest"
            >
              {suggesting ? t("answersReview.suggesting") : t("answersReview.suggestAnswerAndMarks")}
            </button>
          </>
        ) : null}
        {!readOnly ? (
          <button
            type="button"
            className={cn(styles.btn, styles.btnPrimary)}
            disabled={pending || !modelAnswer.trim() || !meaningfulPoints(points).length || marksCheck.mismatch}
            onClick={approve}
            data-testid="paper-answer-approve"
          >
            {pending ? t("saving") : t("answersReview.approve")}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function ExamPaperAnswersReview({
  paperId,
  readOnly,
  focusQuestionId,
  initialRows,
}: {
  paperId: string;
  readOnly: boolean;
  focusQuestionId?: string | null;
  /** Dev/fixture seed rows — skips the network load when provided. */
  initialRows?: PaperAnswerReviewRow[] | null;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [rows, setRows] = useState<PaperAnswerReviewRow[] | null>(initialRows ?? null);
  const [draftOverrides, setDraftOverrides] = useState<
    Record<
      string,
      {
        modelAnswer: string;
        points: PaperAnswerReviewPoint[];
        answerSource: PaperAnswerReviewRow["answerSource"];
        marksAreAiEstimate?: boolean;
      }
    >
  >({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [prepareNotice, setPrepareNotice] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(focusQuestionId ?? null);
  const [nextId, setNextId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const toggleSelect = (questionId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const handleAttachTheorySolutions = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    formData.set("paperId", paperId);
    setError(null);
    setPrepareNotice(t("answersReview.attachingSolutions"));
    startTransition(async () => {
      const result = await attachPaperTheorySolutionsAction(formData);
      if ("error" in result) {
        setPrepareNotice(null);
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      const next: typeof draftOverrides = { ...draftOverrides };
      for (const d of result.drafts) {
        next[d.questionId] = {
          modelAnswer: d.modelAnswer,
          points: d.points,
          answerSource: d.answerSource,
          marksAreAiEstimate: d.marksAreAiEstimate,
        };
      }
      setDraftOverrides(next);
      setPrepareNotice(
        t("answersReview.attachedSolutionsSummary", {
          questions: result.questionsMatched,
          parts: result.partsMatched,
          subparts: result.subpartsMatched,
          skipped: result.skippedApproved,
        }),
      );
      if (!initialRows) {
        const refreshed = await listPaperAnswerReviewsAction(paperId);
        if ("ok" in refreshed) setRows(refreshed.rows);
      }
    });
  };

  const handleUseAiBulk = () => {
    const unapprovedRows = (rows ?? []).filter((r) => !r.staffApproved);
    const targetIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : unapprovedRows.map((r) => r.questionId);
    if (targetIds.length === 0) return;
    setError(null);
    setPrepareNotice(t("answersReview.preparing"));
    startTransition(async () => {
      const result = await useAiForTheoryMarkingAction({ paperId, questionIds: targetIds });
      if ("error" in result) {
        setPrepareNotice(null);
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      const next: typeof draftOverrides = { ...draftOverrides };
      for (const d of result.drafts) {
        next[d.questionId] = {
          modelAnswer: d.modelAnswer,
          points: d.points,
          answerSource: d.answerSource,
          marksAreAiEstimate: d.marksAreAiEstimate,
        };
      }
      setDraftOverrides(next);
      const anyEstimate = result.drafts.some((d) => d.marksAreAiEstimate);
      setPrepareNotice(
        t(anyEstimate ? "answersReview.aiBulkEstimateSummary" : "answersReview.aiBulkSourceSummary", {
          prepared: result.prepared,
          preserved: result.preservedApproved,
          failed: result.failed,
        }),
      );
      if (!initialRows) {
        const refreshed = await listPaperAnswerReviewsAction(paperId);
        if ("ok" in refreshed) setRows(refreshed.rows);
      }
    });
  };

  const handleBulkApprove = () => {
    const candidates = (rows ?? [])
      .filter((r) => !r.staffApproved && (selectedIds.size === 0 || selectedIds.has(r.questionId)))
      .map((r) => {
        const override = draftOverrides[r.questionId];
        const modelAnswer = (override?.modelAnswer || r.modelAnswer).trim();
        const points = meaningfulPoints(override?.points?.length ? override.points : r.points);
        return {
          questionId: r.questionId,
          modelAnswer,
          points,
          expectedUpdatedAt: r.updatedAt,
        };
      })
      .filter((item) => item.modelAnswer.length > 0 && item.points.length > 0);
    if (candidates.length === 0) return;
    setError(null);
    setPrepareNotice(t("saving"));
    startTransition(async () => {
      const result = await bulkApprovePaperTheoryAnswersAction({ paperId, items: candidates });
      if ("error" in result) {
        setPrepareNotice(null);
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      setPrepareNotice(
        t("answersReview.bulkApproveSummary", {
          approved: result.approved,
          failed: result.failed,
        }),
      );
      setSelectedIds(new Set());
      setDraftOverrides({});
      router.refresh();
      reload(null);
    });
  };

  const prepareMissing = () => {
    setError(null);
    setPrepareNotice(t("answersReview.preparing"));
    startTransition(async () => {
      const result = await prepareMissingPaperAnswersAction(paperId);
      if ("error" in result) {
        setPrepareNotice(null);
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      const next: Record<
        string,
        { modelAnswer: string; points: PaperAnswerReviewPoint[]; answerSource: PaperAnswerReviewRow["answerSource"] }
      > = {};
      for (const draft of result.drafts) {
        next[draft.questionId] = {
          modelAnswer: draft.modelAnswer,
          points: draft.points,
          answerSource: draft.answerSource,
        };
      }
      setDraftOverrides(next);
      if (result.prepared === 0 && result.zeroReason) {
        setPrepareNotice(t(`answersReview.prepareZero.${result.zeroReason}`, {
          prepared: result.prepared,
          complete: result.alreadyComplete,
          blocked: result.blocked,
          failed: result.failed,
          flagged: result.flaggedUnreadable,
        }));
      } else {
        setPrepareNotice(
          t("answersReview.prepareResult", {
            prepared: result.prepared,
            complete: result.alreadyComplete,
            blocked: result.blocked,
            failed: result.failed,
            flagged: result.flaggedUnreadable,
          }),
        );
      }
      if (!initialRows) {
        const refreshed = await listPaperAnswerReviewsAction(paperId);
        if ("ok" in refreshed) setRows(refreshed.rows);
      }
    });
  };

  const reload = (preferFocus?: string | null) => {
    if (initialRows) {
      setRows(initialRows);
      if (preferFocus) setFocusId(preferFocus);
      return;
    }
    startTransition(async () => {
      const result = await listPaperAnswerReviewsAction(paperId);
      if ("error" in result) {
        setError(t("answersReview.errors.loadFailed"));
        setRows([]);
        return;
      }
      setRows(result.rows);
      if (preferFocus) {
        const stillOpen = result.rows.find((row) => row.questionId === preferFocus && !row.staffApproved);
        if (stillOpen) {
          setFocusId(preferFocus);
          setNextId(null);
          return;
        }
        const following = result.rows.find((row) => !row.staffApproved && row.questionId !== preferFocus);
        setNextId(following?.questionId ?? null);
        setFocusId(following?.questionId ?? preferFocus);
      }
    });
  };

  useEffect(() => {
    reload(focusQuestionId ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per paper / deep-link
  }, [paperId, focusQuestionId, initialRows]);

  return (
    <section className={styles.panel} aria-labelledby="paper-answers-title" data-testid="paper-answers-review">
      <div className={styles.panelHead}>
        <div>
          <h2 id="paper-answers-title">{t("answersReview.title")}</h2>
          <p className={styles.meta}>{t("answersReview.lede")}</p>
        </div>
        {!readOnly ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending}
              onClick={handleUseAiBulk}
              data-testid="use-ai-theory-bulk"
            >
              {pending
                ? t("answersReview.preparing")
                : selectedIds.size > 0
                  ? t("answersReview.useAiSelected", { count: selectedIds.size })
                  : t("answersReview.useAiForTheoryMarking")}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={
                pending ||
                !(rows ?? []).some((r) => {
                  if (r.staffApproved) return false;
                  if (selectedIds.size > 0 && !selectedIds.has(r.questionId)) return false;
                  const ov = draftOverrides[r.questionId];
                  const ans = (ov?.modelAnswer || r.modelAnswer).trim();
                  const pts = meaningfulPoints(ov?.points?.length ? ov.points : r.points);
                  return ans.length > 0 && pts.length > 0;
                })
              }
              onClick={handleBulkApprove}
              data-testid="bulk-approve-theory-guides"
            >
              {t("answersReview.bulkApprove")}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending}
              onClick={prepareMissing}
              data-testid="prepare-missing-answers"
            >
              {pending ? t("answersReview.preparing") : t("answersReview.prepareMissing")}
            </button>
          </div>
        ) : null}
      </div>
      {!readOnly ? (
        <form
          onSubmit={handleAttachTheorySolutions}
          className={styles.formFoot}
          style={{ marginTop: "0.75rem", marginBottom: "0.75rem" }}
          data-testid="attach-theory-solutions-form"
        >
          <input
            type="file"
            name="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            required
            disabled={pending}
          />
          <button type="submit" className={cn(styles.btn, styles.btnSecondary)} disabled={pending}>
            {t("answersReview.attachTheorySolutions")}
          </button>
        </form>
      ) : null}
      {pending && !rows ? <p className={styles.meta}>{t("answersReview.loading")}</p> : null}
      {prepareNotice ? (
        <p className={styles.filterNotice} role="status">
          {prepareNotice}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {nextId ? (
        <p className={styles.filterNotice} role="status">
          <span>{t("answersReview.approvedNext")}</span>
          <button type="button" className={styles.linkButton} onClick={() => setFocusId(nextId)}>
            {t("answersReview.openNext")}
          </button>
        </p>
      ) : null}
      {rows?.length === 0 ? <p className={styles.meta}>{t("answersReview.empty")}</p> : null}
      {rows?.length ? (
        <div className={styles.reviewList}>
          {rows.map((row) => {
            const override = draftOverrides[row.questionId];
            const seeded = override
              ? {
                  ...row,
                  modelAnswer: row.staffApproved ? row.modelAnswer : override.modelAnswer || row.modelAnswer,
                  points: row.staffApproved ? row.points : override.points.length ? override.points : row.points,
                  answerSource: row.staffApproved ? row.answerSource : override.answerSource || row.answerSource,
                }
              : row;
            return (
              <ReviewCard
                key={`${row.questionId}-${override ? "draft" : "base"}-${row.updatedAt}`}
                paperId={paperId}
                row={seeded}
                readOnly={readOnly}
                focus={focusId === row.questionId}
                selected={selectedIds.has(row.questionId)}
                onToggleSelect={toggleSelect}
                marksAreAiEstimate={Boolean(override?.marksAreAiEstimate)}
                onDraftSaved={(questionId, draft) => {
                  setDraftOverrides((current) => ({ ...current, [questionId]: draft }));
                }}
                onApproved={(questionId) => {
                  setDraftOverrides((current) => {
                    const next = { ...current };
                    delete next[questionId];
                    return next;
                  });
                  router.refresh();
                  reload(questionId);
                }}
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
