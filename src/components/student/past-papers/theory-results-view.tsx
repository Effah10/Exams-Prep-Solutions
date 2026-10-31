"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { TheoryAutoStatus } from "@/components/student/past-papers/theory-auto-status";
import { CompletionCelebration } from "@/components/student/results/completion-celebration";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import type { TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";
import { theoryPastPaperCounts, type TheoryPastPaperQuestion, type TheoryPastPaperSession } from "@/lib/student/past-papers/types";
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
  watermarkName,
  autoMarking = null,
}: {
  session: TheoryPastPaperSession;
  subjectName: string;
  backHref: string;
  watermarkName?: string;
  autoMarking?: TheoryAutoStudentState | null;
}) {
  const t = useTranslations("student.pastPapers");
  const tProgress = useTranslations("student.progress");
  const format = useFormatter();
  const counts = theoryPastPaperCounts(session.questions);
  const { refresh: refreshUnread } = useStudentResultsUnread();
  const [liveAuto, setLiveAuto] = useState(autoMarking);
  const [celebrateOpen, setCelebrateOpen] = useState(false);
  const onAutoChange = useCallback((next: TheoryAutoStudentState) => setLiveAuto(next), []);
  const when = (value: string | null) => (value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : null);
  const submitted = when(session.submittedAt);
  const assessment = session.assessment?.status === "marked" ? session.assessment : null;
  const markedOn = assessment ? when(assessment.assessedAt) : null;
  const auto = liveAuto ?? autoMarking;
  const answered = Math.max(0, counts.answered);
  const totalSelected = Math.max(answered + counts.unanswered, session.questions.filter((q) => q.included !== false).length);

  useEffect(() => {
    if (!assessment) return;
    const timer = window.setTimeout(() => {
      setCelebrateOpen(consumeResultsCelebration(session.attemptId));
    }, 0);
    void markResultViewedAction(session.attemptId).then((result) => {
      if (result.ok) refreshUnread();
    });
    return () => window.clearTimeout(timer);
  }, [assessment, refreshUnread, session.attemptId]);

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <p className={styles.meta}><span className={styles.badge}>{t("theoryBadge")}</span><span>{subjectName}</span></p>
        <h1 className={styles.title}>{session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}</h1>
      </header>

      {assessment ? (
        <section className={styles.assessed} data-testid="theory-assessed">
          <h2>{tProgress("resultReadyTitle")}</h2>
          <p className={styles.assessedScore}>
            {t("assessed.score", { awarded: format.number(assessment.awarded), maximum: format.number(assessment.maximum) })}
            <span>{t("assessed.percentage", { percentage: format.number(assessment.percentage) })}</span>
          </p>
          {markedOn ? <p>{t("assessed.markedOn", { when: markedOn })}</p> : null}
          {submitted ? <p>{t("submittedOn", { when: submitted })}</p> : null}
          <p>{t("theoryCounts", counts)}</p>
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
        {session.questions.map((question, index) => {
          const autoQuestion = auto?.questions.find((item) => item.attemptQuestionId === question.attemptQuestionId) ?? null;
          const result = assessment ? question.result ?? null : null;
          const released = autoQuestion?.state === "released" ? autoQuestion : null;
          const awarded = result?.awarded ?? released?.awarded ?? null;
          const maximum = result?.maximum ?? released?.maximum ?? question.question.marks;
          const feedback = result?.comment ?? released?.feedback ?? null;
          const feedbackKnown = Boolean(result || released);
          const lines = responseLines(question);
          return (
            <li
              key={question.attemptQuestionId}
              className={cn(styles.responseCard, watermarkName && studentExamWatermarkHost)}
              data-testid="theory-result-card"
            >
              {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
              <div className={styles.questionSurface}>
                <div className={styles.responseHead}>
                  <h2 className={styles.responseTitle}>{t("progress", { current: question.question.sourceNumber ?? index + 1, total: session.questions.length })}</h2>
                  {awarded !== null && maximum !== null ? (
                    <span className={styles.resultMarks}>{t("assessed.questionMarks", { awarded: format.number(awarded), maximum: format.number(maximum) })}</span>
                  ) : autoQuestion?.state === "review" ? (
                    <span className={styles.resultMarks}>{t("auto.pendingReview")}</span>
                  ) : autoQuestion?.state === "queued" || autoQuestion?.state === "marking" ? (
                    <span className={styles.resultMarks}>{t("auto.phase.marking")}</span>
                  ) : null}
                </div>

                <div className={styles.questionBlock}>
                  <p className={styles.theoryLabel}>{t("questionPrompt")}</p>
                  <p className={styles.questionPrompt}>{question.question.questionText}</p>
                </div>

                {question.included === false ? <p>{t("notSubmitted")}</p> : null}

                {lines.map((line) => (
                  <div key={line.key} className={styles.answerBlock}>
                    <p className={styles.theoryLabel}>{line.label ? t("answerLabel", { part: line.label }) : t("yourAnswer")}</p>
                    {line.prompt && line.prompt !== question.question.questionText ? <p className={styles.partPrompt}>{line.prompt}</p> : null}
                    <p className={styles.responseText}>{line.text || t("noResponse")}</p>
                    {result && line.awarded !== null && line.maximum !== null ? (
                      <p className={styles.partResult}>{t("assessed.partMarks", { awarded: format.number(line.awarded), maximum: format.number(line.maximum) })}</p>
                    ) : null}
                  </div>
                ))}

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
      <p><a href={backHref}>{t("backToPapers")}</a></p>

      {assessment ? (
        <CompletionCelebration
          open={celebrateOpen}
          onDismiss={() => setCelebrateOpen(false)}
          percentage={assessment.percentage}
          correct={answered}
          totalQuestions={Math.max(1, totalSelected)}
          subjectName={subjectName}
          modeLabel={t("theoryBadge")}
          timedOut={session.status === "auto_submitted"}
          empty={answered === 0}
        />
      ) : null}
    </div>
  );
}
