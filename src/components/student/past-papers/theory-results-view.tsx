"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";

import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { TheoryAutoStatus } from "@/components/student/past-papers/theory-auto-status";
import { TheoryFeedbackQuestion, TheoryMarkBadge, TheoryPracticeNotice } from "@/components/student/past-papers/theory-feedback-view";
import { CompletionCelebration } from "@/components/student/results/completion-celebration";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { Button } from "@/components/ui/button";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";
import type { TheoryFeedback } from "@/lib/student/past-papers/theory-feedback";
import {
  theoryPastPaperCounts,
  theoryQuestionIncluded,
  type TheoryPastPaperQuestion,
  type TheoryPastPaperSession,
} from "@/lib/student/past-papers/types";
import { consumeResultCelebrationAction } from "@/lib/student/results/celebration-actions";
import { consumeResultsCelebration } from "@/lib/student/results-celebration";
import { markResultViewedAction } from "@/lib/student/results/viewed-actions";
import { cn } from "@/utils/cn";

import styles from "@/components/student/practice/practice.module.css";
import feedbackStyles from "./theory-feedback.module.css";

/** A required question counts as omitted when any of its answer spaces is empty. */
function hasEmptyAnswer(question: TheoryPastPaperQuestion) {
  return question.question.nodes.some((node) => node.answerable && !question.responses[node.key]?.text.trim());
}

export function TheoryResultsView({
  session,
  subjectName,
  backHref,
  backLabel,
  watermarkName,
  autoMarking = null,
  feedback = null,
  titleOverride,
  breadcrumbItems,
  persistCelebrate = false,
  showSubmittedCelebration = false,
}: {
  session: TheoryPastPaperSession;
  subjectName: string;
  backHref: string;
  backLabel?: string;
  watermarkName?: string;
  autoMarking?: TheoryAutoStudentState | null;
  /** Explanations and model answers; only present once the result is released. */
  feedback?: TheoryFeedback | null;
  titleOverride?: string;
  breadcrumbItems?: { label: string; href?: string }[];
  persistCelebrate?: boolean;
  showSubmittedCelebration?: boolean;
}) {
  const t = useTranslations("student.pastPapers");
  const tProgress = useTranslations("student.progress");
  const tMock = useTranslations("student.mock");
  const format = useFormatter();
  const submittedQuestions = useMemo(
    () => session.questions.filter((question) => theoryQuestionIncluded(question)),
    [session.questions],
  );
  const resolveAssetUrl = useMemo(
    () => (session.assetUrls ? buildResolveAssetUrl(session.assetUrls) : undefined),
    [session.assetUrls],
  );
  const counts = theoryPastPaperCounts(session.questions);
  const { refresh: refreshUnread } = useStudentResultsUnread();
  const [celebrateOpen, setCelebrateOpen] = useState(false);
  const [submittedOpen, setSubmittedOpen] = useState(false);
  const markedViewed = useRef(false);
  const when = (value: string | null) => (value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : null);
  const submitted = when(session.submittedAt);
  const assessment = session.assessment?.status === "marked" ? session.assessment : null;
  const markedOn = assessment ? when(assessment.assessedAt) : null;
  const feedbackById = new Map(assessment ? feedback?.questions.map((item) => [item.attemptQuestionId, item]) : []);
  const cards = submittedQuestions.map((question, index) => {
    const detail = feedbackById.get(question.attemptQuestionId) ?? null;
    const result = assessment ? question.result ?? null : null;
    return {
      question,
      detail,
      number: question.question.sourceNumber ?? index + 1,
      awarded: result?.awarded ?? null,
      maximum: result?.maximum ?? detail?.maximum ?? null,
      comment: result?.comment ?? null,
    };
  });
  const omittedRequired = submittedQuestions.filter((question) => question.required && hasEmptyAnswer(question)).length;

  const markViewedOnce = useCallback(() => {
    if (markedViewed.current || !assessment) return;
    markedViewed.current = true;
    void markResultViewedAction(session.attemptId).then((result) => {
      if (result.ok) refreshUnread();
      else markedViewed.current = false;
    });
  }, [assessment, refreshUnread, session.attemptId]);

  useEffect(() => {
    if (!assessment) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      markViewedOnce();
      void consumeResultCelebrationAction(session.attemptId).then((result) => {
        if (cancelled) return;
        if (result.ok && result.celebrate) {
          setCelebrateOpen(true);
          return;
        }
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [assessment, markViewedOnce, session.attemptId]);

  useEffect(() => {
    if (assessment || !showSubmittedCelebration) return;
    const timer = window.setTimeout(() => {
      if (consumeResultsCelebration(session.attemptId)) setSubmittedOpen(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [assessment, session.attemptId, showSubmittedCelebration]);

  return (
    <div className={styles.page}>
      {breadcrumbItems?.length ? <StudentBreadcrumb items={breadcrumbItems} /> : null}
      <header className={styles.pageHead}>
        <p className={styles.meta}><span className={styles.badge}>{t("theoryBadge")}</span><span>{subjectName}</span></p>
        <h1 className={styles.title}>
          {titleOverride ?? session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}
        </h1>
      </header>

      {assessment ? (
        <section className={styles.assessed} data-testid="theory-assessed">
          <h2>{tProgress("resultReadyTitle")}</h2>
          <p data-testid="practice-paper-percentage">
            {t("assessed.practicePaperPercentage", { percentage: format.number(assessment.percentage) })}
          </p>
          {assessment.weightingMode === "components" && assessment.components.length ? (
            <ul data-testid="theory-weighted-components">
              {assessment.components.map((component) => (
                <li key={component.key} data-testid={`theory-component-${component.key}`}>
                  {t("assessed.componentLine", {
                    label: component.label,
                    earned: format.number(component.earned),
                    attainable: format.number(component.attainable),
                    contribution: format.number(component.contribution),
                    weight: format.number(component.weightPercent),
                  })}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.assessedScore} data-testid="theory-raw-score">
              {t("assessed.score", {
                awarded: format.number(assessment.awarded),
                maximum: format.number(assessment.maximum),
                percentage: format.number(assessment.percentage),
              })}
            </p>
          )}
          {assessment.weightingMode === "components" &&
          assessment.rawEarned != null &&
          assessment.rawAttainable != null ? (
            <p className={styles.hint} data-testid="theory-raw-marks">
              {t("assessed.rawMarks", {
                awarded: format.number(assessment.rawEarned),
                maximum: format.number(assessment.rawAttainable),
                percentage: format.number(
                  assessment.rawPercentage ??
                    (assessment.rawAttainable > 0
                      ? Math.round((10000 * assessment.rawEarned) / assessment.rawAttainable) / 100
                      : 0),
                ),
              })}
            </p>
          ) : null}
          {markedOn ? <p>{t("assessed.markedOn", { when: markedOn })}</p> : null}
          {submitted ? <p>{t("submittedOn", { when: submitted })}</p> : null}
          <p>{t("theoryCounts", counts)}</p>
          <p data-testid="theory-submitted-summary">
            {t("submittedReviewSummary", { count: submittedQuestions.length })}
          </p>
          {omittedRequired > 0 ? (
            <p>{t("submittedOmittedRequired", { count: omittedRequired })}</p>
          ) : null}
          <ul className={feedbackStyles.overview} aria-label={t("feedback.overviewLabel")} data-testid="theory-marks-overview">
            {cards.map((card) => card.awarded !== null && card.maximum !== null ? (
              <li key={card.question.attemptQuestionId}>
                <a href={`#theory-question-${card.number}`}>
                  {t("questionLabel", { number: card.number })}
                  <TheoryMarkBadge awarded={card.awarded} maximum={card.maximum} />
                </a>
              </li>
            ) : null)}
          </ul>
          {feedback ? <TheoryPracticeNotice feedback={feedback} /> : null}
        </section>
      ) : autoMarking ? (
        <TheoryAutoStatus key={session.attemptId} attemptId={session.attemptId} initial={autoMarking} />
      ) : (
        <section className={styles.awaiting} data-testid="theory-awaiting">
          <h2>{session.status === "auto_submitted" ? t("autoSubmitted") : t("submittedState")}</h2>
          <p>{t("awaitingTitle")}</p>
          <p>{t("awaitingBody")}</p>
          {submitted ? <p>{t("submittedOn", { when: submitted })}</p> : null}
          <p>{t("theoryCounts", counts)}</p>
          <p>{t("paperLine", { year: session.paper.year, duration: session.paper.durationMinutes, count: session.questions.length })}</p>
        </section>
      )}

      <ol className={styles.responseList}>
        {cards.map(({ question, detail, number, awarded, maximum, comment }) => (
          <li
            key={question.attemptQuestionId}
            className={cn(styles.responseCard, watermarkName && studentExamWatermarkHost)}
            data-testid="theory-result-card"
            data-source-number={number}
          >
            {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
            <TheoryFeedbackQuestion
              number={number}
              questionText={question.question.questionText}
              nodes={question.question.nodes}
              responses={question.responses}
              feedback={detail}
              awarded={awarded}
              maximum={maximum}
              comment={comment}
              resolveAssetUrl={resolveAssetUrl}
            />
          </li>
        ))}
      </ol>
      <div className={styles.actions}><Button href={backHref} variant="secondary"><ArrowLeft size={16} aria-hidden="true" />{backLabel ?? t("backToPapers")}</Button></div>

      {assessment ? (
        <CompletionCelebration
          open={celebrateOpen}
          onDismiss={() => {
            setCelebrateOpen(false);
            markViewedOnce();
          }}
          percentage={assessment.percentage}
          correct={0}
          totalQuestions={0}
          awarded={assessment.awarded}
          maximum={assessment.maximum}
          subjectName={subjectName}
          modeLabel={t("theoryBadge")}
          timedOut={session.status === "auto_submitted"}
          empty={assessment.maximum <= 0}
          resultKind="released"
          persistUntilDismissed={persistCelebrate}
        />
      ) : showSubmittedCelebration ? (
        <CompletionCelebration
          open={submittedOpen}
          onDismiss={() => setSubmittedOpen(false)}
          percentage={null}
          correct={0}
          totalQuestions={0}
          subjectName={subjectName}
          modeLabel={tMock("submittedForMarking")}
          timedOut={session.status === "auto_submitted"}
          empty
          resultKind="pending"
          persistUntilDismissed={persistCelebrate}
        />
      ) : null}
    </div>
  );
}
