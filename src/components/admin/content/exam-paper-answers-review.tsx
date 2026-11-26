"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import {
  approvePaperTheoryAnswerAction,
  listPaperAnswerReviewsAction,
  prepareMissingPaperAnswersAction,
  suggestPaperAnswerAndMarksAction,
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
  onApproved,
}: {
  paperId: string;
  row: PaperAnswerReviewRow;
  readOnly: boolean;
  focus: boolean;
  onApproved: (questionId: string) => void;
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
  const [diagramFlag, setDiagramFlag] = useState(row.diagramFlag);
  const [pending, startTransition] = useTransition();
  const maximum = row.studentMaximum ?? row.printedMarks ?? row.paperMarks;
  const editHref = `${adminRoutes.questions}/${row.questionId}`;
  const marksTotal = totalMarks(points);
  const unresolved = !(row.hasStaffModelAnswer && row.hasStaffPoints);
  const marksCheck = validatePointsAgainstScheme(points, maximum, row.creditCap);

  useEffect(() => {
    if (!focus || !cardRef.current) return;
    cardRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focus]);

  const approve = () => {
    setError(null);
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
    const suggested = suggestMarkingPointsFromAnswer(modelAnswer, row.creditCap ?? maximum);
    setPoints(suggested.length ? suggested : [{ text: "", marks: maximum ?? 1 }]);
    setMarksEntry(suggested.length ? "ready" : "manual");
  };

  const suggestAnswerAndMarks = () => {
    setError(null);
    startTransition(async () => {
      const result = await suggestPaperAnswerAndMarksAction({ paperId, questionId: row.questionId });
      if ("error" in result) {
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      setDiagramFlag(result.diagramFlag);
      if (result.diagramFlag === "unreadable" && !result.modelAnswer.trim()) return;
      if (result.modelAnswer.trim()) setModelAnswer(result.modelAnswer);
      if (result.points.length) {
        setPoints(result.points);
        setMarksEntry("ready");
      } else {
        setMarksEntry("manual");
        setPoints([{ text: "", marks: result.studentMaximum ?? 1 }]);
      }
    });
  };

  return (
    <article
      ref={cardRef}
      id={`paper-answer-${row.questionId}`}
      className={styles.reviewCard}
      data-testid={`paper-answer-review-${row.questionId}`}
      data-focus={focus || undefined}
    >
      <header className={styles.reviewCardHead}>
        <p className={styles.reviewTitle}>
          {t("theoryPaperLabel", {
            theory: row.sourceNumber ?? "?",
            position: row.paperPosition,
          })}
        </p>
        <p className={styles.preview}>{row.promptSnippet}</p>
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
          {maximum != null ? <span>{t("marksMeta", { marks: maximum })}</span> : <span>{t("noMarks")}</span>}
          {row.creditCap != null && maximum != null && row.creditCap !== maximum ? (
            <span>{t("answersReview.creditCap", { cap: row.creditCap })}</span>
          ) : null}
          {diagramFlag === "unreadable" ? <span>{t("answersReview.diagramUnreadable")}</span> : null}
          {!unresolved ? <span>{t("answersReview.approved")}</span> : null}
        </p>
      </header>

      <label className={cn(common.label, styles.reviewField)}>
        {t("answersReview.modelAnswer")}
        <textarea
          className={cn(common.input, styles.reviewTextarea)}
          rows={5}
          value={modelAnswer}
          disabled={readOnly || pending}
          onChange={(event) => setModelAnswer(event.target.value)}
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

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles.reviewCardActions}>
        <Link href={editHref} className={cn(styles.btn, styles.btnSecondary)}>
          {t("editQuestion")}
        </Link>
        {!readOnly && unresolved ? (
          <button
            type="button"
            className={cn(styles.btn, styles.btnSecondary)}
            disabled={pending || diagramFlag === "unreadable"}
            onClick={suggestAnswerAndMarks}
            data-testid="paper-answer-suggest"
          >
            {t("answersReview.suggestAnswerAndMarks")}
          </button>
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
    Record<string, { modelAnswer: string; points: PaperAnswerReviewPoint[] }>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [prepareNotice, setPrepareNotice] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(focusQuestionId ?? null);
  const [nextId, setNextId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const prepareMissing = () => {
    setError(null);
    setPrepareNotice(null);
    startTransition(async () => {
      const result = await prepareMissingPaperAnswersAction(paperId);
      if ("error" in result) {
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      const next: Record<string, { modelAnswer: string; points: PaperAnswerReviewPoint[] }> = {};
      for (const draft of result.drafts) {
        next[draft.questionId] = { modelAnswer: draft.modelAnswer, points: draft.points };
      }
      setDraftOverrides(next);
      setPrepareNotice(
        t("answersReview.prepareResult", {
          prepared: result.prepared,
          flagged: result.flaggedUnreadable,
        }),
      );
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
        const stillOpen = result.rows.find(
          (row) => row.questionId === preferFocus && !(row.hasStaffModelAnswer && row.hasStaffPoints),
        );
        if (stillOpen) {
          setFocusId(preferFocus);
          setNextId(null);
          return;
        }
        const following = result.rows.find(
          (row) => !(row.hasStaffModelAnswer && row.hasStaffPoints) && row.questionId !== preferFocus,
        );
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
          <button
            type="button"
            className={cn(styles.btn, styles.btnSecondary)}
            disabled={pending}
            onClick={prepareMissing}
            data-testid="prepare-missing-answers"
          >
            {t("answersReview.prepareMissing")}
          </button>
        ) : null}
      </div>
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
                  modelAnswer: row.hasStaffModelAnswer ? row.modelAnswer : override.modelAnswer,
                  points: row.hasStaffPoints ? row.points : override.points,
                  answerSource: row.hasStaffModelAnswer ? row.answerSource : ("ai" as const),
                }
              : row;
            return (
              <ReviewCard
                key={`${row.questionId}-${override ? "draft" : "base"}`}
                paperId={paperId}
                row={seeded}
                readOnly={readOnly}
                focus={focusId === row.questionId}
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
