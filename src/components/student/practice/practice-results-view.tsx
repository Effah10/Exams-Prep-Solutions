"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import type { PracticeSessionPayload } from "@/lib/student/practice/types";
import { studentRoutes } from "@/lib/constants/routes";
import { formatNumber } from "@/i18n/display";
import styles from "@/components/student/practice/practice.module.css";

type Props = {
  subjectName: string;
  subjectHref: string;
  session: PracticeSessionPayload;
};

export function PracticeResultsView({ subjectName, subjectHref, session }: Props) {
  const t = useTranslations("student.practice");
  const locale = useLocale();
  const review = session.review ?? [];
  const correct = session.counts?.correct ?? review.filter((item) => item.isCorrect === true).length;
  const incorrect =
    session.counts?.incorrect ?? review.filter((item) => item.isCorrect === false).length;
  const unanswered =
    session.counts?.unanswered ?? review.filter((item) => item.selection == null).length;
  const total = session.questions.length;
  const percentage = session.percentage ?? 0;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t("resultsTitle", { subject: subjectName })}</h1>
          <p className={styles.meta}>
            <span className={styles.badge}>{t("untimed")}</span>
          </p>
        </div>
      </header>

      <section className={styles.panel}>
        <div className={styles.scoreHero}>
          <p className={styles.scoreValue}>
            {t("scoreLine", {
              correct: formatNumber(correct, locale),
              total: formatNumber(total, locale),
            })}
          </p>
          <p className={styles.meta}>
            {t("percentageLine", { percent: formatNumber(percentage, locale) })}
          </p>
        </div>
        <ul className={styles.counts}>
          <li>{t("countCorrect", { count: formatNumber(correct, locale) })}</li>
          <li>{t("countIncorrect", { count: formatNumber(incorrect, locale) })}</li>
          <li>{t("countUnanswered", { count: formatNumber(unanswered, locale) })}</li>
        </ul>
        <div className={styles.actions}>
          <Link href={subjectHref} className={styles.primary}>
            {t("backToSubject")}
          </Link>
          <Link href={studentRoutes.dashboard} className={styles.secondary}>
            {t("backToDashboard")}
          </Link>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="practice-review-heading">
        <h2 id="practice-review-heading" className={styles.title}>
          {t("reviewTitle")}
        </h2>
        {review.map((item, index) => {
          const tone =
            item.selection == null ? "unanswered" : item.isCorrect ? "correct" : "incorrect";
          const correctOption = item.question.options.find(
            (option) => option.id === item.correctOptionId,
          );
          return (
            <article key={item.attemptQuestionId} className={styles.reviewCard}>
              <p className={styles.progress}>{t("progress", { current: index + 1, total })}</p>
              <p className={styles.reviewStatus} data-tone={tone}>
                {tone === "correct"
                  ? t("statusCorrect")
                  : tone === "incorrect"
                    ? t("statusIncorrect")
                    : t("statusUnanswered")}
              </p>
              <p className={styles.questionText}>{item.question.questionText}</p>
              <p className={styles.hint}>
                {t("yourAnswer")}:{" "}
                {item.selection
                  ? `${item.selection.label}. ${item.selection.text}`
                  : t("noAnswer")}
              </p>
              <p className={styles.hint}>
                {t("correctAnswer")}:{" "}
                {correctOption
                  ? `${correctOption.label}. ${correctOption.text}`
                  : item.correctLabel ?? t("correctUnavailable")}
              </p>
              <p className={styles.hint}>
                {t("explanation")}:{" "}
                {item.explanation && item.explanation.trim().length > 0
                  ? item.explanation
                  : t("explanationMissing")}
              </p>
            </article>
          );
        })}
      </section>
    </div>
  );
}
