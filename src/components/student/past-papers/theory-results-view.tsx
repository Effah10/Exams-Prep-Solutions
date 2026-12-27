"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { TheoryAutoStatus } from "@/components/student/past-papers/theory-auto-status";
import { CompletionCelebration } from "@/components/student/results/completion-celebration";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";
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

function responseLines(question: TheoryPastPaperQuestion) {
  return question.question.nodes
    .filter((node) => node.answerable)
    .map((node) => ({
      key: node.key || question.attemptQuestionId,
      label: node.label,
      prompt: node.prompt,
      text: question.responses[node.key]?.text.trim() ?? "",
      awarded: question.result?.marks[node.key] ?? null,
      maximum: node.marks,
    }));
}

export function TheoryResultsView({
  session,
  subjectName,
  backHref,
  backLabel,
  watermarkName,
  autoMarking = null,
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
  const [liveAuto, setLiveAuto] = useState(autoMarking);
  const [celebrateOpen, setCelebrateOpen] = useState(false);
  const [submittedOpen, setSubmittedOpen] = useState(false);
  const markedViewed = useRef(false);
  const onAutoChange = useCallback((next: TheoryAutoStudentState) => setLiveAuto(next), []);
  const when = (value: string | null) => (value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : null);
  const submitted = when(session.submittedAt);
  const assessment = session.assessment?.status === "marked" ? session.assessment : null;
  const markedOn = assessment ? when(assessment.assessedAt) : null;
  const auto = liveAuto ?? autoMarking;
  const omittedRequired = submittedQuestions.filter((question) => {
    const lines = responseLines(question);
    return question.required && lines.some((line) => !line.text);
  }).length;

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
      void consumeResultCelebrationAction(session.attemptId).then((result) => {
        if (cancelled) return;
        if (result.ok && result.celebrate) {
          setCelebrateOpen(true);
          return;
        }
        markViewedOnce();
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
        </section>
      ) : auto ? (
        <TheoryAutoStatus key={session.attemptId} attemptId={session.attemptId} initial={auto} onChange={onAutoChange} />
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
        {submittedQuestions.map((question, index) => {
          const autoQuestion = auto?.questions.find((item) => item.attemptQuestionId === question.attemptQuestionId) ?? null;
          const result = assessment ? question.result ?? null : null;
          const released = autoQuestion?.state === "released" ? autoQuestion : null;
          const awarded = result?.awarded ?? released?.awarded ?? null;
          const maximum = result?.maximum ?? released?.maximum ?? question.question.marks;
          const feedback = result?.comment ?? released?.feedback ?? null;
          const feedbackKnown = Boolean(result || released);
          const lines = responseLines(question);
          const sourceNumber = question.question.sourceNumber ?? index + 1;
          return (
            <li
              key={question.attemptQuestionId}
              className={cn(styles.responseCard, watermarkName && studentExamWatermarkHost)}
              data-testid="theory-result-card"
              data-source-number={sourceNumber}
            >
              {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
              <div className={styles.questionSurface}>
                <div className={styles.responseHead}>
                  <h2 className={styles.responseTitle}>{t("questionLabel", { number: sourceNumber })}</h2>
                  {awarded !== null && maximum !== null ? (
                    <span className={styles.resultMarks}>{t("assessed.questionMarks", { awarded: format.number(awarded), maximum: format.number(maximum) })}</span>
                  ) : autoQuestion?.state === "review" ? (
                    <span className={styles.resultMarks}>{t("auto.pendingReview")}</span>
                  ) : autoQuestion?.state === "queued" || autoQuestion?.state === "marking" ? (
                    <span className={styles.resultMarks}>{t("auto.phase.marking")}</span>
                  ) : null}
                </div>

                {released?.provisional ? <p className={styles.theoryLabel}>{t("auto.provisionalMarks")}</p> : null}
                <div className={styles.questionBlock}>
                  <p className={styles.theoryLabel}>{t("questionPrompt")}</p>
                  <TheoryStem stem={question.question.questionText} nodes={question.question.nodes} className={styles.questionPrompt} resolveAssetUrl={resolveAssetUrl} />
                </div>

                <TheoryPartTree
                  nodes={question.question.nodes}
                  classNames={{ part: styles.theoryReviewPart, label: styles.theoryLabel, prompt: styles.partPrompt }}
                  resolveAssetUrl={resolveAssetUrl}
                  renderAnswer={(node) => {
                    if (!node.answerable) return null;
                    const line = lines.find((item) => item.key === (node.key || question.attemptQuestionId));
                    if (!line) return null;
                    return (
                      <div className={styles.answerBlock}>
                        <p className={styles.theoryLabel}>{t("yourAnswer")}</p>
                        <p className={styles.responseText}>{line.text || t("noResponse")}</p>
                        {result && line.awarded !== null && line.maximum !== null ? (
                          <p className={styles.partResult}>{t("assessed.partMarks", { awarded: format.number(line.awarded), maximum: format.number(line.maximum) })}</p>
                        ) : null}
                      </div>
                    );
                  }}
                />

                {feedback ? (
                  <div className={styles.markerComment}>
                    <p className={styles.theoryLabel}>{t("assessed.comment")}</p>
                    <p className={styles.responseText}>{feedback}</p>
                  </div>
                ) : feedbackKnown && (result || released) ? (
                  <div className={styles.markerComment}>
                    <p className={styles.theoryLabel}>{t("assessed.comment")}</p>
                    <p className={styles.responseText}>{t("assessed.noComment")}</p>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <p><a href={backHref}>{backLabel ?? t("backToPapers")}</a></p>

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
