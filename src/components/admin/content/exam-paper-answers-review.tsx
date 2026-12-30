"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import { RichContent } from "@/components/content/rich-content";
import {
  applyPaperTheoryGuideRepairsAction,
  applyTheoryStructureAsMarkingPointsAction,
  approvePaperTheoryAnswerAction,
  attachPaperTheorySolutionsAction,
  bulkApprovePaperTheoryAnswersAction,
  keepTheoryStructureAsSeparatePartsAction,
  listPaperAnswerReviewsAction,
  prepareMissingPaperAnswersAction,
  reviewPaperTheoryGuideRepairsAction,
  suggestPaperAnswerAndMarksAction,
  useAiForTheoryMarkingAction as requestAiTheoryMarking,
} from "@/lib/content/paper-answers-actions";
import type {
  BulkApprovalFailureItem,
  BulkApprovalNeedsReviewItem,
} from "@/lib/content/paper-answers-actions";
import {
  findUnresolvedAnswerShapedGroups,
  groupAnswerShapedNeedsReviewItems,
} from "@/lib/content/theory-guide-repair";
import type { TheoryGuideRepairProposal } from "@/lib/content/theory-guide-repair";
import type { SolutionCompatibilityResult, UncertainTheoryMatch } from "@/lib/import/theory-solution-import";
import {
  meaningfulPoints,
  suggestMarkingPointsFromAnswer,
  totalMarks,
  validatePointsAgainstScheme,
} from "@/lib/content/paper-answers-review";
import type {
  MarksSource,
  PaperAnswerPartReview,
  PaperAnswerReviewPoint,
  PaperAnswerReviewRow,
} from "@/lib/content/paper-answers-review";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

function syncFromParts(parts: PaperAnswerPartReview[]): {
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
} {
  const modelAnswer = parts
    .filter((p) => p.modelAnswer.trim().length > 0)
    .map((p) => `${p.label} ${p.modelAnswer.trim()}`)
    .join("\n\n");
  const points: PaperAnswerReviewPoint[] = [];
  for (const p of parts) {
    for (const pt of p.points) {
      if (!pt.text.trim()) continue;
      const prefix = `${p.label} `;
      const text = pt.text.trim().startsWith(p.label) ? pt.text.trim() : `${prefix}${pt.text.trim()}`;
      points.push({ text, marks: Number(pt.marks) || 0 });
    }
  }
  return { modelAnswer, points };
}

function sourceLabel(t: ReturnType<typeof useTranslations>, source: MarksSource) {
  return t(`answersReview.sources.${source}`);
}

/** Unapproved theory rows that still need prepare / repair / approval work. */
function theoryRowNeedsAttention(row: PaperAnswerReviewRow): boolean {
  if (row.staffApproved || row.suggestionApproval === "approved") return false;
  return true;
}

function theoryRowHasStructuralProblem(row: PaperAnswerReviewRow): boolean {
  if (row.diagramFlag === "unreadable") return true;
  if ((row.parts ?? []).some((part) => part.unresolved && !part.modelAnswer.trim())) return true;
  return false;
}

function theoryRowAiCovered(row: PaperAnswerReviewRow, aiTheoryMarking: boolean): boolean {
  if (!aiTheoryMarking || theoryRowHasStructuralProblem(row)) return false;
  if (row.staffApproved || row.suggestionApproval === "approved") return true;
  const points = meaningfulPoints(row.points);
  return Boolean(row.modelAnswer.trim() && points.length > 0);
}

function ReviewCard({
  paperId,
  row,
  readOnly,
  focus,
  selected,
  onToggleSelect,
  marksAreAiEstimate,
  aiTheoryMarking,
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
  aiTheoryMarking: boolean;
  onApproved: (questionId: string) => void;
  onDraftSaved: (
    questionId: string,
    draft: {
      modelAnswer: string;
      points: PaperAnswerReviewPoint[];
      parts?: PaperAnswerPartReview[];
      answerSource: PaperAnswerReviewRow["answerSource"];
      marksAreAiEstimate?: boolean;
    },
  ) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const cardRef = useRef<HTMLElement | null>(null);
  const [modelAnswer, setModelAnswer] = useState(row.modelAnswer);
  const [points, setPoints] = useState<PaperAnswerReviewPoint[]>(() => meaningfulPoints(row.points));
  const [parts, setParts] = useState<PaperAnswerPartReview[]>(() => row.parts ?? []);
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
  const marksCheck = validatePointsAgainstScheme(points, row.printedMarks != null ? maximum : null, row.creditCap);
  const hasFigure = row.figures.length > 0;

  const [loadedRow, setLoadedRow] = useState(row);
  if (
    loadedRow.questionId !== row.questionId
    || loadedRow.updatedAt !== row.updatedAt
    || loadedRow.modelAnswer !== row.modelAnswer
    || loadedRow.points !== row.points
    || loadedRow.parts !== row.parts
    || loadedRow.diagramFlag !== row.diagramFlag
    || loadedRow.hasImportedSuggestion !== row.hasImportedSuggestion
  ) {
    setLoadedRow(row);
    setModelAnswer(row.modelAnswer);
    setPoints(meaningfulPoints(row.points));
    setParts(row.parts ?? []);
    setMarksEntry(meaningfulPoints(row.points).length ? "ready" : row.modelAnswer.trim() || row.hasImportedSuggestion ? "none" : "manual");
    setUpdatedAt(row.updatedAt);
    setDiagramFlag(row.diagramFlag);
  }

  const updatePartsAndSync = (updater: (current: PaperAnswerPartReview[]) => PaperAnswerPartReview[]) => {
    setParts((current) => {
      const nextParts = updater(current);
      const synced = syncFromParts(nextParts);
      setModelAnswer(synced.modelAnswer);
      if (synced.points.length) {
        setPoints(synced.points);
        setMarksEntry("ready");
      }
      return nextParts;
    });
  };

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
      const result = await requestAiTheoryMarking({ paperId, questionIds: [row.questionId] });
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
      if (draft.parts?.length) setParts(draft.parts);
      setMarksEntry(draft.points.length ? "ready" : "manual");
      onDraftSaved(row.questionId, {
        modelAnswer: draft.modelAnswer,
        points: draft.points,
        parts: draft.parts,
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
          {aiTheoryMarking && !row.modelAnswer.trim() && !staffApproved ? (
            <span data-testid="ai-marking-enabled-for-question">{t("answersReview.aiMarkingEnabledForQuestion")}</span>
          ) : null}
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

      {parts.length > 0 ? (
        <div className={styles.reviewField} data-testid={`paper-answer-parts-${row.questionId}`}>
          <span className={common.label}>{t("answersReview.partsBreakdownTitle")}</span>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", marginTop: "0.4rem" }}>
            {parts.map((part, partIndex) => {
              const partSubtotal = totalMarks(part.points);
              const isMissing = part.unresolved && !part.modelAnswer.trim();
              return (
                <div
                  key={part.partKey}
                  id={`part-editor-${row.questionId}-${part.partKey}`}
                  data-testid={`paper-answer-part-${part.partKey}`}
                  data-unresolved={isMissing ? "true" : undefined}
                  style={{
                    border: isMissing ? "1px solid #d97706" : "1px solid var(--border-subtle, #e2e8f0)",
                    borderRadius: "0.5rem",
                    padding: "0.75rem",
                    background: isMissing ? "rgba(217, 119, 6, 0.05)" : "var(--surface-subtle, rgba(148,163,184,0.05))",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.92rem" }}>
                      {part.label} {part.prompt}
                    </strong>
                    <span className={styles.meta} style={{ fontWeight: 600 }}>
                      {t("answersReview.partSubtotal", { marks: partSubtotal || part.maximumMarks })}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.25rem", marginBottom: "0.4rem" }}>
                    {isMissing ? (
                      <span style={{ fontSize: "0.78rem", color: "#b45309", fontWeight: 600 }}>
                        {t("answersReview.partUnresolved")}
                      </span>
                    ) : null}
                    {part.creditCap != null ? (
                      <span className={styles.meta} style={{ fontSize: "0.78rem" }}>
                        {t("answersReview.partCreditCap", { cap: part.creditCap })}
                      </span>
                    ) : null}
                    {part.marksSource === "ai_estimate" ? (
                      <span className={styles.meta} style={{ fontSize: "0.78rem" }}>
                        · {t("answersReview.aiEstimateBadge")}
                      </span>
                    ) : null}
                  </div>
                  <label className={common.label} style={{ display: "block", fontSize: "0.82rem", marginBottom: "0.4rem" }}>
                    {t("answersReview.partModelAnswer")}
                    <textarea
                      id={`part-textarea-${row.questionId}-${part.partKey}`}
                      className={cn(common.input, styles.reviewTextarea)}
                      rows={2}
                      value={part.modelAnswer}
                      disabled={readOnly || pending}
                      data-testid={`part-model-answer-${part.partKey}`}
                      onChange={(event) => {
                        const val = event.target.value;
                        updatePartsAndSync((current) =>
                          current.map((p, idx) =>
                            idx === partIndex
                              ? {
                                  ...p,
                                  modelAnswer: val,
                                  unresolved: !val.trim(),
                                  points:
                                    p.points.length === 0 && val.trim()
                                      ? [{ text: val.trim(), marks: Math.max(1, p.maximumMarks || 1) }]
                                      : p.points.length === 1 && p.points[0].text === p.modelAnswer
                                        ? [{ ...p.points[0], text: val.trim() }]
                                        : p.points,
                                }
                              : p,
                          ),
                        );
                      }}
                    />
                  </label>
                  <div className={styles.markingPointList}>
                    {part.points.map((pt, ptIndex) => (
                      <div key={ptIndex} className={styles.markingPointRow}>
                        <label className={styles.markingPointText}>
                          <span className={styles.srOnly}>{t("answersReview.pointText")}</span>
                          <input
                            className={common.input}
                            value={pt.text}
                            disabled={readOnly || pending}
                            placeholder={t("answersReview.pointText")}
                            onChange={(event) => {
                              const val = event.target.value;
                              updatePartsAndSync((current) =>
                                current.map((p, idx) =>
                                  idx === partIndex
                                    ? {
                                        ...p,
                                        unresolved: p.unresolved && !val.trim(),
                                        points: p.points.map((x, j) => (j === ptIndex ? { ...x, text: val } : x)),
                                      }
                                    : p,
                                ),
                              );
                            }}
                          />
                        </label>
                        <label className={styles.markingPointMarks}>
                          <span>{t("answersReview.marksLabel")}</span>
                          <input
                            className={common.input}
                            type="number"
                            min={0.25}
                            step={0.25}
                            value={pt.marks}
                            disabled={readOnly || pending}
                            aria-label={t("answersReview.pointMarks")}
                            onChange={(event) => {
                              const num = Number(event.target.value) || 0;
                              updatePartsAndSync((current) =>
                                current.map((p, idx) => {
                                  if (idx !== partIndex) return p;
                                  const nextPts = p.points.map((x, j) => (j === ptIndex ? { ...x, marks: num } : x));
                                  return { ...p, points: nextPts, maximumMarks: totalMarks(nextPts) };
                                }),
                              );
                            }}
                          />
                        </label>
                      </div>
                    ))}
                    {!readOnly ? (
                      <button
                        type="button"
                        className={cn(styles.btn, styles.btnSecondary)}
                        disabled={pending}
                        onClick={() =>
                          updatePartsAndSync((current) =>
                            current.map((p, idx) =>
                              idx === partIndex
                                ? { ...p, points: [...p.points, { text: "", marks: 1 }] }
                                : p,
                            ),
                          )
                        }
                      >
                        {t("answersReview.partAddPoint")}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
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
  aiTheoryMarking = false,
}: {
  paperId: string;
  readOnly: boolean;
  focusQuestionId?: string | null;
  /** Dev/fixture seed rows — skips the network load when provided. */
  initialRows?: PaperAnswerReviewRow[] | null;
  /** Paper-level Allow AI theory marking setting. */
  aiTheoryMarking?: boolean;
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
        parts?: PaperAnswerPartReview[];
        answerSource: PaperAnswerReviewRow["answerSource"];
        marksAreAiEstimate?: boolean;
      }
    >
  >({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [approvalReport, setApprovalReport] = useState<{
    newlyApproved: number;
    alreadyApproved: number;
    needsReview: BulkApprovalNeedsReviewItem[];
    failedToSave: BulkApprovalFailureItem[];
  } | null>(null);
  const [uncertainMatches, setUncertainMatches] = useState<UncertainTheoryMatch[]>([]);
  const [replacePreviews, setReplacePreviews] = useState<
    {
      questionId: string;
      sourceNumber: number;
      currentModelAnswer: string;
      proposedModelAnswer: string;
      isApproved: boolean;
    }[]
  >([]);
  const [lastAttachedFile, setLastAttachedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prepareNotice, setPrepareNotice] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(focusQuestionId ?? null);
  const [nextId, setNextId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [compatibilityWarning, setCompatibilityWarning] = useState<
    (SolutionCompatibilityResult & { kind: "mismatch" | "ambiguous" }) | null
  >(null);
  const [repairProposals, setRepairProposals] = useState<TheoryGuideRepairProposal[] | null>(null);
  const structureAutoLoadRef = useRef(false);
  /** Question ids where staff chose “Use as marking points” for a collapse proposal. */
  const [structureCollapseConfirmedIds, setStructureCollapseConfirmedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [repairNotice, setRepairNotice] = useState<string | null>(null);
  const [replaceApprovedRepairIds, setReplaceApprovedRepairIds] = useState<Set<string>>(() => new Set());

  const toggleSelect = (questionId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const runAttachTheorySolutions = (file: File, confirmReplace: boolean, confirmAmbiguous = false) => {
    const formData = new FormData();
    formData.set("paperId", paperId);
    formData.set("file", file);
    if (confirmReplace) formData.set("confirmReplace", "true");
    if (confirmAmbiguous) formData.set("confirmAmbiguous", "true");
    setError(null);
    setCompatibilityWarning(null);
    setPrepareNotice(t("answersReview.attachingSolutions"));
    startTransition(async () => {
      const result = await attachPaperTheorySolutionsAction(formData);
      if ("error" in result) {
        setPrepareNotice(null);
        if (result.error === "solutionFileMismatch" && result.compatibility) {
          setCompatibilityWarning({ ...result.compatibility, kind: "mismatch" });
          return;
        }
        if (result.error === "solutionFileAmbiguous" && result.compatibility) {
          setCompatibilityWarning({ ...result.compatibility, kind: "ambiguous" });
          return;
        }
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      const next: typeof draftOverrides = { ...draftOverrides };
      for (const d of result.drafts) {
        next[d.questionId] = {
          modelAnswer: d.modelAnswer,
          points: d.points,
          parts: d.parts,
          answerSource: d.answerSource,
          marksAreAiEstimate: d.marksAreAiEstimate,
        };
      }
      setDraftOverrides(next);
      setUncertainMatches(result.uncertainMatches ?? []);
      setReplacePreviews(result.replacePreviews ?? []);
      const baseSummary = t("answersReview.attachedSolutionsSummary", {
        questions: result.questionsMatched,
        parts: result.partsMatched,
        subparts: result.subpartsMatched,
        skipped: result.skippedApproved,
      });
      setPrepareNotice(
        result.unresolvedSubparts > 0
          ? `${baseSummary} ${t("answersReview.attachedUnresolvedNote", { count: result.unresolvedSubparts })}`
          : baseSummary,
      );
      if (!initialRows) {
        const refreshed = await listPaperAnswerReviewsAction(paperId);
        if ("ok" in refreshed) setRows(refreshed.rows);
      }
    });
  };

  const handleAttachTheorySolutions = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return;
    setLastAttachedFile(file);
    runAttachTheorySolutions(file, false);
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
      const result = await requestAiTheoryMarking({ paperId, questionIds: targetIds });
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
          parts: d.parts,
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

  const eligibleRows = useMemo(
    () => (rows ?? []).filter((row) => theoryRowNeedsAttention(row)),
    [rows],
  );
  const structuralRows = useMemo(
    () => eligibleRows.filter((row) => theoryRowHasStructuralProblem(row)),
    [eligibleRows],
  );
  const aiCoveredCount = useMemo(
    () => (rows ?? []).filter((row) => theoryRowAiCovered(row, aiTheoryMarking)).length,
    [rows, aiTheoryMarking],
  );
  const selectedEligible = useMemo(
    () => eligibleRows.filter((row) => selectedIds.has(row.questionId)),
    [eligibleRows, selectedIds],
  );

  const prepareTheoryScope = () => {
    const theoryRows = eligibleRows;
    const targetIds =
      selectedIds.size > 0
        ? selectedEligible.map((row) => row.questionId)
        : theoryRows.map((r) => r.questionId);
    if (targetIds.length === 0) return;
    setError(null);
    setRepairNotice(null);
    setPrepareNotice(t("answersReview.preparing"));
    startTransition(async () => {
      const notes: string[] = [];
      if (aiTheoryMarking) {
        const needing = theoryRows.filter(
          (r) => targetIds.includes(r.questionId) && !r.staffApproved && !r.modelAnswer.trim(),
        );
        if (needing.length > 0) {
          const aiResult = await requestAiTheoryMarking({
            paperId,
            questionIds: needing.map((r) => r.questionId),
          });
          if (!("error" in aiResult)) {
            const next = { ...draftOverrides };
            for (const d of aiResult.drafts) {
              next[d.questionId] = {
                modelAnswer: d.modelAnswer,
                points: d.points,
                parts: d.parts,
                answerSource: d.answerSource,
                marksAreAiEstimate: d.marksAreAiEstimate,
              };
            }
            setDraftOverrides(next);
            notes.push(
              t(
                aiResult.drafts.some((d) => d.marksAreAiEstimate)
                  ? "answersReview.aiBulkEstimateSummary"
                  : "answersReview.aiBulkSourceSummary",
                {
                  prepared: aiResult.prepared,
                  preserved: aiResult.preservedApproved,
                  failed: aiResult.failed,
                },
              ),
            );
          }
        }
      }

      const prep = await prepareMissingPaperAnswersAction(paperId);
      if (!("error" in prep) && prep.prepared > 0) {
        const next = { ...draftOverrides };
        for (const draft of prep.drafts) {
          next[draft.questionId] = {
            modelAnswer: draft.modelAnswer,
            points: draft.points,
            answerSource: draft.answerSource,
          };
        }
        setDraftOverrides(next);
        notes.push(
          t("answersReview.prepareResult", {
            prepared: prep.prepared,
            complete: prep.alreadyComplete,
            blocked: prep.blocked,
            failed: prep.failed,
            flagged: prep.flaggedUnreadable,
          }),
        );
      }

      const res = await reviewPaperTheoryGuideRepairsAction([paperId]);
      if ("error" in res) {
        setPrepareNotice(null);
        setError(t("answersReview.errors.loadFailed"));
        return;
      }
      const scoped = res.proposals.filter((p) => targetIds.includes(p.questionId));
      setRepairProposals(scoped);
      if (scoped.length === 0) {
        notes.push(t("answersReview.prepareNoRepairs"));
      } else {
        notes.push(
          t("answersReview.prepareRepairsFound", {
            clear: scoped.filter((p) => p.status === "clear_match").length,
            exceptions: scoped.filter((p) => p.status === "exception").length,
          }),
        );
      }
      setPrepareNotice(notes.filter(Boolean).join(" "));
      if (!initialRows) {
        const refreshed = await listPaperAnswerReviewsAction(paperId);
        if ("ok" in refreshed) setRows(refreshed.rows);
      }
    });
  };

  const formatQuestionNumber = (row: PaperAnswerReviewRow) =>
    row.sourceNumber != null
      ? `Theory Q${row.sourceNumber} · paper position ${row.paperPosition}`
      : `Theory · paper position ${row.paperPosition}`;

  const prepareScopeCount = selectedIds.size > 0 ? selectedEligible.length : eligibleRows.length;
  const isReadyToApply = (p: TheoryGuideRepairProposal) => {
    if (p.status !== "clear_match") return false;
    // Structure decisions always use the dedicated Use as marking points / Keep separate actions.
    if (p.collapseSubparts || p.ambiguousStructureGroup) return false;
    return true;
  };
  const readyRepairCount = (repairProposals ?? []).filter(isReadyToApply).length;

  const structureSummary = useMemo(() => {
    if (!rows?.length) return null;
    const approved = rows.filter((r) => r.staffApproved).length;
    const groups: { questionId: string; label: string; parentKey: string; entryCount: number }[] = [];
    for (const r of rows) {
      const found = findUnresolvedAnswerShapedGroups({
        parts: (r.parts ?? []).map((p) => ({
          key: p.partKey,
          label: p.label,
          prompt: p.prompt,
          marks: null,
        })),
        modelAnswer: r.modelAnswer,
        questionText: r.questionText || r.promptSnippet || "",
      });
      for (const g of found) {
        const qNum =
          r.sourceNumber != null ? `Q${r.sourceNumber}` : `position ${r.paperPosition}`;
        const parentLabel = g.parentKey
          .split(".")
          .map((s) => `(${s})`)
          .join("");
        groups.push({
          questionId: r.questionId,
          label: `${qNum}${parentLabel}`,
          parentKey: g.parentKey,
          entryCount: g.entryKeys.length,
        });
      }
    }
    if (groups.length === 0) return null;
    const first = groups[0];
    return {
      approved,
      total: rows.length,
      groups,
      headline: t("answersReview.structureSummaryHeadline", {
        approved,
        total: rows.length,
        label: first.label,
        entryCount: first.entryCount,
      }),
    };
  }, [rows, t]);

  // Surface structure decisions without requiring staff to hunt for Prepare first.
  useEffect(() => {
    if (!structureSummary || repairProposals !== null || readOnly || structureAutoLoadRef.current) return;
    structureAutoLoadRef.current = true;
    let cancelled = false;
    void (async () => {
      const res = await reviewPaperTheoryGuideRepairsAction([paperId]);
      if (cancelled) return;
      if ("error" in res) {
        structureAutoLoadRef.current = false;
        return;
      }
      const targetIds = new Set(structureSummary.groups.map((g) => g.questionId));
      setRepairProposals(res.proposals.filter((p) => targetIds.has(p.questionId)));
    })();
    return () => {
      cancelled = true;
    };
  }, [structureSummary, repairProposals, readOnly, paperId]);

  const allEligibleSelected =
    eligibleRows.length > 0 && eligibleRows.every((row) => selectedIds.has(row.questionId));

  const jumpToEditor = (editorId: string) => {
    const el = document.getElementById(editorId);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      el.focus();
    }
  };

  const runBulkApprove = (mode: "selected" | "all") => {
    // Never re-offer approval for unchanged approved guides.
    const approvedInView = (rows ?? []).filter((r) => r.staffApproved);
    const scope = (rows ?? []).filter((r) => {
      if (r.staffApproved) return false;
      return mode === "selected" ? selectedIds.has(r.questionId) : true;
    });
    if (scope.length === 0) {
      setApprovalReport({
        newlyApproved: 0,
        alreadyApproved: approvedInView.length,
        needsReview: [],
        failedToSave: [],
      });
      return;
    }
    const alreadyApprovedCount = approvedInView.length;
    const skippedNoGuide: BulkApprovalFailureItem[] = [];
    const candidates = scope
      .filter((r) => !r.staffApproved)
      .map((r) => {
        const override = draftOverrides[r.questionId];
        const modelAnswer = (override?.modelAnswer || r.modelAnswer).trim();
        const points = meaningfulPoints(override?.points?.length ? override.points : r.points);
        const activeParts = override?.parts ?? r.parts ?? [];
        const unresolvedPartObjs = activeParts.filter((p) => p.unresolved && !p.modelAnswer.trim());
        const unresolvedPartKeys = unresolvedPartObjs.map((p) => p.partKey);
        const qLabel = formatQuestionNumber(r);
        const rawSource = (r.importedSuggestion || r.modelAnswer || "").trim();
        const unresolvedParts = unresolvedPartObjs.map((p) => {
          const parentKey = p.partKey.includes(".")
            ? p.partKey.split(".").slice(0, -1).join(".")
            : p.partKey.split(".")[0];
          const parentPart = activeParts.find((part) => part.partKey === parentKey);
          const parentLetter = parentKey.split(".")[0] ?? parentKey;
          const excerptMatch = rawSource.match(
            new RegExp(`\\(${parentLetter}\\)[^\\n]*(?:\\n[^\\n]*){0,2}`, "i"),
          );
          const sourceExcerpt = (
            parentPart?.prompt ||
            excerptMatch?.[0] ||
            rawSource
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 180);
          return {
            partKey: p.partKey,
            partLabel: p.label,
            prompt: p.prompt || r.promptSnippet,
            sourceExcerpt,
          };
        });
        return {
          questionId: r.questionId,
          questionLabel: qLabel,
          modelAnswer,
          points,
          expectedUpdatedAt: r.updatedAt,
          unresolvedPartKeys,
          unresolvedParts,
        };
      })
      .filter((item) => {
        if (item.unresolvedPartKeys.length > 0) return true;
        if (item.points.length === 0) {
          const short =
            item.questionLabel.match(/Theory Q(\d+)/i)?.[1] ??
            item.questionLabel.match(/Q(\d+)/i)?.[1] ??
            null;
          skippedNoGuide.push({
            questionId: item.questionId,
            questionLabel: item.questionLabel,
            error: short
              ? `Q${short}: no marking points to approve. Prepare the guide first.`
              : `${item.questionLabel}: no marking points to approve. Prepare the guide first.`,
          });
          return false;
        }
        return item.modelAnswer.length > 0;
      });

    if (candidates.length === 0 && alreadyApprovedCount === 0) {
      if (skippedNoGuide.length > 0) {
        setApprovalReport({
          newlyApproved: 0,
          alreadyApproved: 0,
          needsReview: [],
          failedToSave: skippedNoGuide,
        });
      }
      return;
    }
    setError(null);
    setApprovalReport(null);
    setPrepareNotice(t("saving"));
    startTransition(async () => {
      const result = await bulkApprovePaperTheoryAnswersAction({
        paperId,
        alreadyApprovedCount,
        items: candidates,
      });
      if ("error" in result) {
        setPrepareNotice(null);
        setError(t(`answersReview.errors.${result.error}` as "answersReview.errors.saveFailed"));
        return;
      }
      setPrepareNotice(null);
      setApprovalReport({
        newlyApproved: result.newlyApproved,
        alreadyApproved: result.alreadyApproved,
        needsReview: result.needsReview,
        failedToSave: [...skippedNoGuide, ...result.failedToSave],
      });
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
            {aiTheoryMarking ? (
              <span className={styles.meta} data-testid="ai-theory-marking-enabled">
                {t("answersReview.aiTheoryMarkingOn")}
              </span>
            ) : null}
            {eligibleRows.length > 0 ? (
              <label className={styles.bulkCheck} data-testid="select-all-eligible-theory">
                <input
                  type="checkbox"
                  checked={allEligibleSelected}
                  onChange={(event) =>
                    setSelectedIds(
                      event.target.checked ? new Set(eligibleRows.map((row) => row.questionId)) : new Set(),
                    )
                  }
                />{" "}
                {t("answersReview.selectAllEligible", { count: eligibleRows.length })}
              </label>
            ) : null}
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending || prepareScopeCount === 0}
              onClick={prepareTheoryScope}
              data-testid="prepare-theory-scope"
            >
              {pending
                ? t("answersReview.preparing")
                : selectedIds.size > 0
                  ? t("answersReview.prepareSelected", { count: prepareScopeCount })
                  : t("answersReview.prepareAllTheory", { count: prepareScopeCount })}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={pending || readyRepairCount === 0}
              onClick={() => {
                const clearIds = (repairProposals ?? []).filter(isReadyToApply).map((p) => p.questionId);
                if (clearIds.length === 0) return;
                startTransition(async () => {
                  const res = await applyPaperTheoryGuideRepairsAction({
                    paperIds: [paperId],
                    questionIds: clearIds,
                    allowReplaceApprovedIds: Array.from(replaceApprovedRepairIds),
                  });
                  if ("error" in res) {
                    setError(t("answersReview.errors.saveFailed"));
                    return;
                  }
                  const failureLines =
                    res.failures?.length > 0
                      ? res.failures
                          .map(
                            (f) =>
                              `${f.questionLabel}${f.affectedPart ? ` (${f.affectedPart})` : ""}: ${f.message} — ${f.nextAction}`,
                          )
                          .join(" | ")
                      : "";
                  setRepairNotice(
                    `Repaired ${res.repaired}, preserved ${res.skippedApproved} approved, skipped ${res.skippedExceptions} exceptions${
                      res.failed
                        ? `, failed ${res.failed}${failureLines ? ` — ${failureLines}` : ""}`
                        : ""
                    }.`,
                  );
                  if (!res.failed) {
                    setRepairProposals(null);
                    setStructureCollapseConfirmedIds(new Set());
                    setDraftOverrides({});
                  } else {
                    setRepairProposals((prev) =>
                      (prev ?? []).filter(
                        (p) => res.failures.some((f) => f.questionId === p.questionId) || p.status === "exception",
                      ),
                    );
                  }
                  router.refresh();
                  reload(null);
                });
              }}
              data-testid="apply-ready-theory-changes"
            >
              {t("answersReview.applyReadyChanges", { count: readyRepairCount })}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={pending || selectedIds.size === 0}
              onClick={() => runBulkApprove("selected")}
              data-testid="approve-selected-theory-guides"
            >
              {t("answersReview.approveSelectedCount", { count: selectedIds.size })}
            </button>
            <button
              type="button"
              className={cn(styles.btn, styles.btnPrimary)}
              disabled={
                pending ||
                !(rows ?? []).some((r) => {
                  if (r.staffApproved) return false;
                  const ov = draftOverrides[r.questionId];
                  const ans = (ov?.modelAnswer || r.modelAnswer).trim();
                  const pts = meaningfulPoints(ov?.points?.length ? ov.points : r.points);
                  const activeParts = ov?.parts ?? r.parts ?? [];
                  return ans.length > 0 || pts.length > 0 || activeParts.some((p) => p.unresolved);
                })
              }
              onClick={() => runBulkApprove("all")}
              data-testid="bulk-approve-theory-guides"
            >
              {t("answersReview.bulkApprove")}
            </button>
          </div>
        ) : null}
      </div>

      {compatibilityWarning ? (
        <div
          className={common.errorBanner}
          role="alert"
          data-testid="solution-file-compatibility-warning"
        >
          <p>
            <strong>
              {compatibilityWarning.kind === "mismatch"
                ? `Uploaded solution file does not match "${compatibilityWarning.paperTitle}". Nothing was changed.`
                : `Uploaded solution file has an ambiguous match with "${compatibilityWarning.paperTitle}". Review before attaching.`}
            </strong>
          </p>
          <p className={styles.meta}>
            Matched {compatibilityWarning.matchedWithOverlap} of {compatibilityWarning.pairedCount} checked questions by content.
          </p>
          {compatibilityWarning.conflicts.length > 0 ? (
            <ul>
              {compatibilityWarning.conflicts.map((c, idx) => (
                <li key={idx}>
                  <strong>{c.questionLabel}</strong> — Paper prompt: &ldquo;{c.destinationPrompt}&rdquo; · Uploaded solution: &ldquo;{c.solutionExcerpt}&rdquo;
                </li>
              ))}
            </ul>
          ) : null}
          {compatibilityWarning.kind === "ambiguous" && lastAttachedFile ? (
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending}
              onClick={() => runAttachTheorySolutions(lastAttachedFile, false, true)}
              data-testid="confirm-ambiguous-solutions"
            >
              Confirm and attach anyway
            </button>
          ) : null}
        </div>
      ) : null}

      {structureSummary ? (
        <div
          className={styles.filterNotice}
          role="status"
          data-testid="theory-structure-summary"
          style={{ marginBottom: "0.75rem" }}
        >
          <p style={{ fontWeight: 600, marginBottom: "0.35rem" }}>{structureSummary.headline}</p>
          <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
            {structureSummary.groups.map((g) => (
              <li key={`${g.questionId}-${g.parentKey}`} style={{ marginBottom: "0.35rem" }}>
                <button
                  type="button"
                  className={styles.linkButton}
                  data-testid={`review-structure-${g.questionId}-${g.parentKey}`}
                  onClick={() => {
                    const panel = document.querySelector(
                      `[data-testid="repair-proposal-${g.questionId}"]`,
                    );
                    if (panel instanceof HTMLElement) {
                      panel.scrollIntoView({ behavior: "smooth", block: "center" });
                      return;
                    }
                    jumpToEditor(`answer-card-${g.questionId}`);
                  }}
                >
                  {t("answersReview.structureReviewAction", { label: g.label })}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {repairNotice ? (
        <p className={styles.meta} role="status" data-testid="repair-theory-guides-notice">
          {repairNotice}
        </p>
      ) : null}

      {repairProposals && repairProposals.length > 0 ? (
        <div className={styles.answerCard} data-testid="repair-theory-guides-panel">
          <div className={styles.panelHead}>
            <div>
              <h3>Proposed theory guide repairs ({repairProposals.length})</h3>
              <p className={styles.meta}>
                Structure decisions need one choice per group. Other clear matches can be applied together.
                Approved guides are preserved unless explicitly checked.
              </p>
            </div>
            <p className={styles.meta} data-testid="apply-ready-hint">
              Use Apply ready changes ({readyRepairCount}) above.
            </p>
          </div>
          <ul>
            {repairProposals.map((prop) => {
              const structureGroup = prop.collapseSubparts ?? null;
              const ambiguous = prop.ambiguousStructureGroup ?? null;
              const decisionParentKey = structureGroup?.parentKey ?? ambiguous?.parentKey ?? null;
              const studentPreview =
                structureGroup?.studentPreview ?? ambiguous?.studentPreview ?? null;
              const markerPreview =
                structureGroup?.markerPreview ?? ambiguous?.markerPreviewIfCollapsed ?? null;
              const confirmed = structureCollapseConfirmedIds.has(prop.questionId);
              return (
                <li
                  key={prop.questionId}
                  style={{ marginBottom: "0.75rem" }}
                  data-testid={`repair-proposal-${prop.questionId}`}
                >
                  <strong>
                    {prop.questionLabel} ({prop.status === "clear_match" ? "Clear match" : "Exception"})
                  </strong>
                  : {prop.summary}
                  <div className={styles.meta}>Source: &ldquo;{prop.sourceExcerpt}&rdquo;</div>
                  {studentPreview || markerPreview ? (
                    <div
                      className={styles.meta}
                      data-testid="structure-decision-previews"
                      style={{
                        display: "grid",
                        gap: "0.35rem",
                        marginTop: "0.35rem",
                        padding: "0.45rem 0.55rem",
                        border: "1px solid var(--admin-border, #d5d9e2)",
                        borderRadius: "6px",
                      }}
                    >
                      {studentPreview ? (
                        <div data-testid="structure-student-preview">
                          <strong>{t("answersReview.structureStudentsWillSee")}:</strong>{" "}
                          &ldquo;{studentPreview.replace(/\s+/g, " ").trim().slice(0, 220)}&rdquo;
                        </div>
                      ) : null}
                      {markerPreview ? (
                        <div data-testid="structure-marker-preview">
                          <strong>{t("answersReview.structureMarkersWillSee")}:</strong>{" "}
                          &ldquo;{markerPreview.replace(/\s+/g, " ").trim().slice(0, 280)}&rdquo;
                        </div>
                      ) : null}
                      {structureGroup?.marksAreEstimate ? (
                        <div data-testid="structure-marks-estimate">
                          {t("answersReview.structureMarksEstimate")}
                          {prop.proposedStudentMaximum != null
                            ? ` Preserved sibling source total: ${prop.proposedStudentMaximum}.`
                            : ""}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {decisionParentKey ? (
                    <div
                      style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.45rem" }}
                      data-testid="structure-decision-actions"
                    >
                      <button
                        type="button"
                        className={cn(styles.btn, styles.btnPrimary)}
                        disabled={pending || confirmed}
                        data-testid={`use-as-marking-points-${prop.questionId}`}
                        onClick={() => {
                          setStructureCollapseConfirmedIds((prev) => {
                            const next = new Set(prev);
                            next.add(prop.questionId);
                            return next;
                          });
                          startTransition(async () => {
                            const res = await applyTheoryStructureAsMarkingPointsAction({
                              paperId,
                              questionId: prop.questionId,
                              parentKey: decisionParentKey,
                              allowReplaceApproved: replaceApprovedRepairIds.has(prop.questionId),
                            });
                            if ("error" in res) {
                              setError(res.message ?? t("answersReview.errors.saveFailed"));
                              setStructureCollapseConfirmedIds((prev) => {
                                const next = new Set(prev);
                                next.delete(prop.questionId);
                                return next;
                              });
                              return;
                            }
                            setRepairNotice(
                              t("answersReview.structureAppliedNotice", {
                                parentKey: decisionParentKey,
                              }),
                            );
                            setRepairProposals((prev) =>
                              (prev ?? []).filter((p) => p.questionId !== prop.questionId),
                            );
                            setStructureCollapseConfirmedIds((prev) => {
                              const next = new Set(prev);
                              next.delete(prop.questionId);
                              return next;
                            });
                            router.refresh();
                            reload(null);
                          });
                        }}
                      >
                        {confirmed
                          ? t("answersReview.applying")
                          : t("answersReview.structureUseAsMarkingPoints", {
                              parentKey: decisionParentKey,
                            })}
                      </button>
                      <button
                        type="button"
                        className={cn(styles.btn, styles.btnSecondary)}
                        disabled={pending}
                        data-testid={`keep-as-separate-${prop.questionId}`}
                        onClick={() => {
                          startTransition(async () => {
                            const res = await keepTheoryStructureAsSeparatePartsAction({
                              paperId,
                              questionId: prop.questionId,
                              parentKey: decisionParentKey,
                            });
                            if ("error" in res) {
                              setError(t("answersReview.errors.saveFailed"));
                              return;
                            }
                            setRepairNotice(
                              t("answersReview.structureKeptNotice", {
                                parentKey: decisionParentKey,
                              }),
                            );
                            setRepairProposals((prev) =>
                              (prev ?? []).filter((p) => p.questionId !== prop.questionId),
                            );
                            router.refresh();
                            reload(null);
                          });
                        }}
                      >
                        {t("answersReview.structureKeepSeparate")}
                      </button>
                    </div>
                  ) : null}
                  {prop.incompletePartKeys?.length ? (
                    <div className={styles.meta} data-testid="repair-incomplete-parts">
                      Needs evidence: {prop.incompletePartKeys.map((k) => `(${k.split(".").join(")(")})`).join(", ")}
                    </div>
                  ) : null}
                  {prop.splitLabelledDefinitions?.assignments?.length ? (
                    <div className={styles.meta} data-testid="repair-split-preview">
                      {prop.splitLabelledDefinitions.assignments.map((a) => (
                        <div key={a.partKey}>
                          ({a.partKey.split(".").join(")(")}) Proposed: &ldquo;{a.excerpt.slice(0, 140)}&rdquo;
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {prop.embeddedAnswersInPrompt ? (
                    <div className={styles.meta} data-testid="repair-embedded-preview">
                      <div>
                        Student prompt: &ldquo;{prop.embeddedAnswersInPrompt.retainedPrompt.slice(0, 160)}&rdquo;
                      </div>
                      <div>
                        Move {prop.embeddedAnswersInPrompt.answers.length} explanations into the marking guide
                        {prop.embeddedAnswersInPrompt.capCount
                          ? ` (credit capped at ${prop.embeddedAnswersInPrompt.capCount} distinct explained ways)`
                          : ""}
                        .
                      </div>
                    </div>
                  ) : null}
                  {prop.proposedModelAnswer && !structureGroup && !ambiguous ? (
                    <div className={styles.meta}>
                      Proposed: &ldquo;{prop.proposedModelAnswer.slice(0, 180)}&rdquo;
                      {prop.proposedStudentMaximum != null ? ` · Student max: ${prop.proposedStudentMaximum}` : ""}
                    </div>
                  ) : null}
                  {prop.isApproved && prop.status === "clear_match" ? (
                    <label style={{ display: "inline-flex", gap: "0.4rem", alignItems: "center", marginTop: "0.25rem" }}>
                      <input
                        type="checkbox"
                        checked={replaceApprovedRepairIds.has(prop.questionId)}
                        onChange={() => {
                          setReplaceApprovedRepairIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(prop.questionId)) next.delete(prop.questionId);
                            else next.add(prop.questionId);
                            return next;
                          });
                        }}
                      />
                      Replace existing approved guide
                    </label>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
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
      {rows && rows.length > 0 && eligibleRows.length === 0 ? (
        <div className={styles.filterNotice} role="status" data-testid="theory-no-attention">
          <p>{t("answersReview.noAttentionNeeded")}</p>
          {aiCoveredCount > 0 ? (
            <p className={styles.meta}>{t("answersReview.aiCoveredNote", { count: aiCoveredCount })}</p>
          ) : null}
          <button
            type="button"
            className={styles.linkButton}
            disabled={pending}
            onClick={() => {
              setPrepareNotice(null);
              setApprovalReport(null);
              setRepairProposals(null);
              structureAutoLoadRef.current = false;
              setStructureCollapseConfirmedIds(new Set());
              router.refresh();
              reload(null);
            }}
          >
            {t("answersReview.checkAgain")}
          </button>
        </div>
      ) : null}
      {rows && eligibleRows.length > 0 ? (
        <p className={styles.meta} role="status" data-testid="theory-eligible-count">
          {t("answersReview.eligibleCount", { count: eligibleRows.length })}
          {structuralRows.length > 0 && aiCoveredCount > 0
            ? ` · ${t("answersReview.aiCoveredNote", { count: aiCoveredCount })}`
            : null}
        </p>
      ) : null}
      {prepareNotice ? (
        <p className={styles.filterNotice} role="status">
          {prepareNotice}
        </p>
      ) : null}
      {approvalReport ? (
        <div
          className={styles.reviewRecovery}
          role="status"
          data-testid="paper-approval-report"
          style={{ marginBottom: "0.75rem" }}
        >
          {(() => {
            const groupedNeeds =
              approvalReport.needsReview.length > 0
                ? groupAnswerShapedNeedsReviewItems(
                    approvalReport.needsReview,
                    (rows ?? []).map((r) => ({
                      questionId: r.questionId,
                      questionText: r.questionText || r.promptSnippet || "",
                      modelAnswer: r.modelAnswer,
                      parts: (r.parts ?? []).map((p) => ({ key: p.partKey, prompt: p.prompt })),
                    })),
                  )
                : [];
            const needsReviewCount = groupedNeeds.some((g) => g.structureGroup)
              ? groupedNeeds.length
              : approvalReport.needsReview.length;
            return (
              <>
          <p className={common.label} style={{ marginBottom: "0.35rem" }}>
            {approvalReport.failedToSave.length === 0 &&
            approvalReport.needsReview.length === 0 &&
            approvalReport.newlyApproved === 0
              ? t("answersReview.approvalNothingFailed")
              : t("answersReview.approvalReportSummary", {
                  newlyApproved: approvalReport.newlyApproved,
                  alreadyApproved: approvalReport.alreadyApproved,
                  needsReview: needsReviewCount,
                  failedToSave: approvalReport.failedToSave.length,
                })}
          </p>
          {approvalReport.needsReview.length > 0 ? (
            <div style={{ marginTop: "0.4rem" }} data-testid="paper-approval-needs-review">
                    <p style={{ fontWeight: 600, fontSize: "0.86rem", marginBottom: "0.25rem" }}>
                      {groupedNeeds.some((g) => g.structureGroup)
                        ? t("answersReview.needsReviewGroupsHeading", {
                            count: groupedNeeds.length,
                          })
                        : t("answersReview.needsReviewListHeading", {
                            count: groupedNeeds.length,
                          })}
                    </p>
                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: "1.1rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.45rem",
                      }}
                    >
                      {groupedNeeds.map((item, idx) => {
                        const fullLabel = `${item.questionLabel}${item.partLabel}`;
                        const reviewLabel = item.structureGroup
                          ? t("answersReview.structureReviewAction", {
                              label: `${item.questionLabel.match(/Q\d+/i)?.[0] ?? item.questionLabel}${item.partLabel}`,
                            })
                          : t("answersReview.editUnresolvedPart", { part: fullLabel });
                        return (
                          <li
                            key={`${item.questionId}-${item.partKey}-${idx}`}
                            style={{ fontSize: "0.86rem" }}
                            data-testid={
                              item.structureGroup
                                ? `needs-review-group-${item.questionId}-${item.partKey}`
                                : undefined
                            }
                          >
                            <div>
                              <strong>{fullLabel}</strong>
                              {item.prompt ? <span> — {item.prompt}</span> : null}
                            </div>
                            {item.sourceExcerpt ? (
                              <div className={styles.meta} style={{ fontSize: "0.8rem" }}>
                                {t("answersReview.sourceExcerptLabel")}: “{item.sourceExcerpt}”
                              </div>
                            ) : null}
                            <div>
                              <a
                                href={`#${item.editorId}`}
                                className={styles.linkButton}
                                onClick={(event) => {
                                  event.preventDefault();
                                  const panel = document.querySelector(
                                    `[data-testid="repair-proposal-${item.questionId}"]`,
                                  );
                                  if (item.structureGroup && panel instanceof HTMLElement) {
                                    panel.scrollIntoView({ behavior: "smooth", block: "center" });
                                    return;
                                  }
                                  jumpToEditor(item.editorId);
                                }}
                              >
                                {reviewLabel}
                              </a>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
            </div>
          ) : null}
          {approvalReport.failedToSave.length > 0 ? (
            <div style={{ marginTop: "0.4rem" }} data-testid="paper-approval-failed-list">
              <p style={{ fontWeight: 600, fontSize: "0.86rem", marginBottom: "0.25rem" }}>
                {t("answersReview.failedToSaveHeading", { count: approvalReport.failedToSave.length })}
              </p>
              <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                {approvalReport.failedToSave.map((item, idx) => (
                  <li key={`${item.questionId}-${idx}`} style={{ fontSize: "0.85rem" }}>
                    <strong>{item.questionLabel}</strong>: {item.error}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
              </>
            );
          })()}
        </div>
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
      {uncertainMatches.length > 0 ? (
        <div
          className={styles.reviewRecovery}
          role="region"
          data-testid="paper-answer-uncertain-matches"
          style={{ marginBottom: "0.75rem" }}
        >
          <p className={common.label}>
            {t("answersReview.uncertainMatchesTitle", { count: uncertainMatches.length })}
          </p>
          <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.1rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {uncertainMatches.map((item, idx) => (
              <li key={idx} style={{ fontSize: "0.86rem" }}>
                <strong>{t("answersReview.uncertainMatchDestination", { destination: item.intendedDestination })}</strong>
                {item.sourceExcerpt ? <div>“{item.sourceExcerpt}”</div> : null}
                <div className={styles.meta}>{item.reason}</div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {replacePreviews.length > 0 ? (
        <div
          className={styles.reviewRecovery}
          role="region"
          data-testid="paper-answer-replace-previews"
          style={{ marginBottom: "0.75rem" }}
        >
          <p className={common.label}>
            {t("answersReview.replacePreviewTitle", { count: replacePreviews.length })}
          </p>
          <p className={styles.meta}>{t("answersReview.replacePreviewBody")}</p>
          <ul style={{ margin: "0.4rem 0", paddingLeft: "1.1rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {replacePreviews.map((prev) => (
              <li key={prev.questionId} style={{ fontSize: "0.84rem" }}>
                <strong>Q{prev.sourceNumber}</strong>: {prev.proposedModelAnswer.slice(0, 140)}
                {prev.proposedModelAnswer.length > 140 ? "…" : ""}
              </li>
            ))}
          </ul>
          <div className={styles.reviewActions}>
            {lastAttachedFile ? (
              <button
                type="button"
                className={cn(styles.btn, styles.btnPrimary)}
                disabled={pending}
                onClick={() => runAttachTheorySolutions(lastAttachedFile, true)}
              >
                {t("answersReview.replacePreviewConfirm")}
              </button>
            ) : null}
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending}
              onClick={() => setReplacePreviews([])}
            >
              {t("answersReview.replacePreviewDismiss")}
            </button>
          </div>
        </div>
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
                  parts: row.staffApproved ? row.parts : override.parts?.length ? override.parts : row.parts,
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
                aiTheoryMarking={aiTheoryMarking}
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
