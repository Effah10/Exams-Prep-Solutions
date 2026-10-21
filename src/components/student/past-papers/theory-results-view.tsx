"use client";

import { useFormatter, useTranslations } from "next-intl";

import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { theoryPastPaperCounts, type TheoryPastPaperQuestion, type TheoryPastPaperSession } from "@/lib/student/past-papers/types";
import { cn } from "@/utils/cn";

import styles from "@/components/student/practice/practice.module.css";

function responseLines(question: TheoryPastPaperQuestion) {
  return question.question.nodes
    .filter((node) => node.answerable)
    .map((node) => ({
      key: node.key || question.attemptQuestionId,
      label: node.label,
      text: question.responses[node.key]?.text.trim() ?? "",
      awarded: node.key ? question.result?.marks[node.key] ?? null : null,
      maximum: node.marks,
    }));
}

export function TheoryResultsView({
  session,
  subjectName,
  backHref,
  watermarkName,
}: {
  session: TheoryPastPaperSession;
  subjectName: string;
  backHref: string;
  watermarkName?: string;
}) {
  const t = useTranslations("student.pastPapers");
  const format = useFormatter();
  const counts = theoryPastPaperCounts(session.questions);
  const when = (value: string | null) => (value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : null);
  const submitted = when(session.submittedAt);
  const assessment = session.assessment?.status === "marked" ? session.assessment : null;
  const markedOn = assessment ? when(assessment.assessedAt) : null;

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <p className={styles.meta}><span className={styles.badge}>{t("theoryBadge")}</span><span>{subjectName}</span></p>
        <h1 className={styles.title}>{session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}</h1>
      </header>
      {assessment ? (
        <section className={styles.assessed} data-testid="theory-assessed">
          <h2>{t("assessed.title")}</h2>
          <p className={styles.assessedScore}>
            {t("assessed.score", { awarded: format.number(assessment.awarded), maximum: format.number(assessment.maximum) })}
            <span>{t("assessed.percentage", { percentage: format.number(assessment.percentage) })}</span>
          </p>
          {markedOn ? <p>{t("assessed.markedOn", { when: markedOn })}</p> : null}
          {submitted ? <p>{t("submittedOn", { when: submitted })}</p> : null}
          <p>{t("theoryCounts", counts)}</p>
        </section>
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
          const result = assessment ? question.result ?? null : null;
          return (
            <li
              key={question.attemptQuestionId}
              className={cn(styles.responseItem, watermarkName && studentExamWatermarkHost)}
            >
              {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
              <div className={styles.questionSurface}>
                <div className={styles.responseHead}>
                  <h2 className={styles.responseTitle}>{t("progress", { current: question.question.sourceNumber ?? index + 1, total: session.questions.length })}</h2>
                  {result && result.maximum !== null ? (
                    <span className={styles.resultMarks}>{t("assessed.questionMarks", { awarded: format.number(result.awarded), maximum: format.number(result.maximum) })}</span>
                  ) : null}
                </div>
                {question.included === false ? <p>{t("notSubmitted")}</p> : null}
                {responseLines(question).map((line) => (
                  <div key={line.key}>
                    {line.label ? <p className={styles.theoryLabel}>{line.label}</p> : null}
                    <p className={styles.responseText}>{line.text || t("noResponse")}</p>
                    {result && line.awarded !== null && line.maximum !== null ? (
                      <p className={styles.partResult}>{t("assessed.partMarks", { awarded: format.number(line.awarded), maximum: format.number(line.maximum) })}</p>
                    ) : null}
                  </div>
                ))}
                {result?.comment ? (
                  <div className={styles.markerComment}>
                    <p className={styles.theoryLabel}>{t("assessed.comment")}</p>
                    <p className={styles.responseText}>{result.comment}</p>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <p><a href={backHref}>{t("backToPapers")}</a></p>
    </div>
  );
}
