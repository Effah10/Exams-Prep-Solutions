"use client";

import { useFormatter, useTranslations } from "next-intl";

import { theoryPastPaperCounts, type TheoryPastPaperQuestion, type TheoryPastPaperSession } from "@/lib/student/past-papers/types";

import styles from "@/components/student/practice/practice.module.css";

function responseLines(question: TheoryPastPaperQuestion) {
  return question.question.nodes
    .filter((node) => node.answerable)
    .map((node) => ({
      key: node.key || question.attemptQuestionId,
      label: node.label,
      text: question.responses[node.key]?.text.trim() ?? "",
    }));
}

export function TheoryResultsView({
  session,
  subjectName,
  backHref,
}: {
  session: TheoryPastPaperSession;
  subjectName: string;
  backHref: string;
}) {
  const t = useTranslations("student.pastPapers");
  const format = useFormatter();
  const counts = theoryPastPaperCounts(session.questions);
  const submitted = session.submittedAt
    ? format.dateTime(new Date(session.submittedAt), { dateStyle: "medium", timeStyle: "short" })
    : null;

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <p className={styles.meta}><span className={styles.badge}>{t("theoryBadge")}</span><span>{subjectName}</span></p>
        <h1 className={styles.title}>{session.paper.title ?? t("fallbackTitle", { year: session.paper.year })}</h1>
      </header>
      <section className={styles.awaiting} data-testid="theory-awaiting">
        <h2>{session.status === "auto_submitted" ? t("autoSubmitted") : t("submittedState")}</h2>
        <p>{t("awaitingTitle")}</p>
        <p>{t("awaitingBody")}</p>
        {submitted ? <p>{t("submittedOn", { when: submitted })}</p> : null}
        <p>{t("theoryCounts", counts)}</p>
        <p>{t("paperLine", { year: session.paper.year, duration: session.paper.durationMinutes, count: session.questions.length })}</p>
      </section>
      <ol className={styles.responseList}>
        {session.questions.map((question, index) => (
          <li key={question.attemptQuestionId} className={styles.responseItem}>
            <h2 className={styles.responseTitle}>{t("progress", { current: question.question.sourceNumber ?? index + 1, total: session.questions.length })}</h2>
            {question.included === false ? <p>{t("notSubmitted")}</p> : null}
            {responseLines(question).map((line) => (
              <div key={line.key}>
                {line.label ? <p className={styles.theoryLabel}>{line.label}</p> : null}
                <p className={styles.responseText}>{line.text || t("noResponse")}</p>
              </div>
            ))}
          </li>
        ))}
      </ol>
      <p><a href={backHref}>{t("backToPapers")}</a></p>
    </div>
  );
}
