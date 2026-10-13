import { getLocale, getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { formatNumber } from "@/i18n/display";
import { progressPracticeHref, type ProgressMode } from "@/lib/student/progress/links";
import type { ProgressHistory, ProgressSummary, ProgressTopic } from "@/lib/student/progress/parse";
import { ProgressHistory as ProgressHistoryPanel } from "./progress-history";
import styles from "./student-progress.module.css";

export function StudentProgressView({
  summary,
  history,
  mode,
  subject,
  page,
  status,
  fixture = false,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture?: boolean;
}) {
  return (
    <ProgressBody summary={summary} history={history} mode={mode} subject={subject} page={page} status={status} fixture={fixture} />
  );
}

async function ProgressBody({
  summary,
  history,
  mode,
  subject,
  page,
  status,
  fixture,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture: boolean;
}) {
  const t = await getTranslations("student.progress");
  const locale = await getLocale();
  if (status !== "ok" || !summary || !history) {
    const key = status === "unavailable" ? "unavailable" : status === "forbidden" ? "forbidden" : "error";
    return (
      <div className={styles.page}>
        <header className={styles.head}><h1>{t("title")}</h1></header>
        <section className={styles.state} role={status === "error" ? "alert" : "status"}>
          <h2>{t(`${key}Title`)}</h2>
          <p>{t(`${key}Body`)}</p>
        </section>
      </div>
    );
  }

  const pastPaperTotal = summary.completed.pastPaper + summary.completed.theoryAssessed;
  const completedTotal = summary.completed.learn + pastPaperTotal + summary.completed.mockInstant + summary.completed.mockEnd;
  const assessmentValue = summary.assessment.accuracy === null ? t("none") : t("percent", { value: formatNumber(summary.assessment.accuracy, locale) });
  const percent = (value: number | null) => (value === null ? t("none") : t("percent", { value: formatNumber(value, locale) }));

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>{t("title")}</h1>
        <p>{t("description")}</p>
        <details className={styles.about}>
          <summary>{t("aboutTitle")}</summary>
          <ul>
            <li>{t("aboutScored")}</li>
            <li>{t("aboutAssessment")}</li>
            <li>{t("aboutTheory")}</li>
            <li>{t("aboutUnanswered")}</li>
            <li>{t("aboutModes")}</li>
            <li>{t("aboutWeak", { minimum: summary.minimumEvidence, weak: summary.weakAccuracyBelow })}</li>
          </ul>
        </details>
      </header>

      <section className={styles.stats} aria-label={t("totalsLabel")}>
        <article className={styles.stat}><span>{t("completed")}</span><strong>{formatNumber(completedTotal, locale)}</strong></article>
        <article className={styles.stat}><span>{t("answered")}</span><strong>{formatNumber(summary.scoredAnswers, locale)}</strong></article>
        <article className={styles.stat}><span>{t("accuracy")}</span><strong>{summary.accuracy === null ? t("none") : t("percent", { value: formatNumber(summary.accuracy, locale) })}</strong></article>
        <article className={styles.stat}><span>{t("unanswered")}</span><strong>{formatNumber(summary.unanswered, locale)}</strong></article>
      </section>

      <section className={styles.modes} aria-label={t("modesLabel")}>
        <p><span>{t("modeLearn")}</span><strong>{formatNumber(summary.completed.learn, locale)}</strong></p>
        <p><span>{t("modePast")}</span><strong>{formatNumber(pastPaperTotal, locale)}</strong></p>
        <p><span>{t("modeMockInstant")}</span><strong>{formatNumber(summary.completed.mockInstant, locale)}</strong></p>
        <p><span>{t("modeMockEnd")}</span><strong>{formatNumber(summary.completed.mockEnd, locale)}</strong></p>
      </section>

      <div className={styles.columns}>
        <section className={styles.panel}>
          <h2>{t("subjectsTitle")}</h2>
          <p className={styles.note}>{t("subjectsNote")}</p>
          <p className={styles.meta}>
            {summary.assessment.scored === 0
              ? t("assessmentEmpty")
              : t("assessmentSummary", { correct: summary.assessment.correct, scored: summary.assessment.scored, value: assessmentValue })}
          </p>
          {summary.theory.assessed > 0 ? (
            <p className={styles.meta}>
              {t("theorySummary", { awarded: formatNumber(summary.theory.awarded, locale), maximum: formatNumber(summary.theory.maximum, locale), value: percent(summary.theory.percentage), count: summary.theory.assessed })}
            </p>
          ) : null}
          {summary.theory.awaiting > 0 ? <p className={styles.note}>{t("theoryAwaiting", { count: summary.theory.awaiting })}</p> : null}
          {summary.subjects.length === 0 ? <p className={styles.note}>{t("subjectsEmpty")}</p> : summary.subjects.map((item) => {
            const assessed = item.assessmentScored > 0;
            const value = item.assessmentAccuracy === null ? t("none") : t("percent", { value: formatNumber(item.assessmentAccuracy, locale) });
            return (
              <div key={item.id} className={styles.barRow}>
                <span>{item.name}</span>
                {assessed ? (
                  <div className={styles.barTrack} role="img" aria-label={t("subjectBar", { subject: item.name, value })}>
                    <div className={styles.bar} style={{ width: `${Math.max(0, Math.min(100, item.assessmentAccuracy ?? 0))}%` }} />
                  </div>
                ) : null}
                {assessed || item.theoryAssessed === 0 ? (
                  <p className={styles.meta}>{assessed ? t("subjectMeta", { correct: item.assessmentCorrect, scored: item.assessmentScored, value }) : t("subjectNoAssessment")}</p>
                ) : null}
                {item.theoryAssessed > 0 ? (
                  <p className={styles.meta}>{t("subjectTheory", { awarded: formatNumber(item.theoryAwarded, locale), maximum: formatNumber(item.theoryMaximum, locale), value: percent(item.theoryPercentage) })}</p>
                ) : null}
                {item.theoryAwaiting > 0 ? <p className={styles.note}>{t("subjectTheoryAwaiting", { count: item.theoryAwaiting })}</p> : null}
                <p className={styles.note}>{t("subjectLearning", { scored: item.scored, unanswered: item.unanswered })}</p>
              </div>
            );
          })}
        </section>

        <section className={styles.panel}>
          <h2>{t("weakTitle")}</h2>
          <p className={styles.note}>{t("weakHint", { minimum: summary.minimumEvidence, weak: summary.weakAccuracyBelow })}</p>
          {summary.weakTopics.length === 0 ? <p className={styles.note}>{t("weakEmpty")}</p> : (
            <ul className={styles.list}>
              {summary.weakTopics.map((topic) => <Topic key={`${topic.subjectId}:${topic.topicId}`} topic={topic} locale={locale} practise />)}
            </ul>
          )}
          {summary.limitedTopics.length > 0 ? (
            <details className={styles.limited}>
              <summary>{t("limitedTitle")}</summary>
              <ul className={styles.list}>
                {summary.limitedTopics.map((topic) => <Topic key={`${topic.subjectId}:${topic.topicId}`} topic={topic} locale={locale} practise={false} />)}
              </ul>
            </details>
          ) : null}
        </section>
      </div>

      <ProgressHistoryPanel
        key={`${mode}:${subject}:${page}:${history.offset}`}
        history={history}
        mode={mode}
        subject={subject}
        page={page}
        subjects={summary.subjects.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        fixture={fixture}
      />
    </div>
  );
}

async function Topic({ topic, locale, practise }: { topic: ProgressTopic; locale: string; practise: boolean }) {
  const t = await getTranslations("student.progress");
  return (
    <li className={styles.topic}>
      <div>
        <h3>{topic.topicName ?? t("untitledTopic")}</h3>
        <p className={styles.meta}>{t("topicMeta", { scored: topic.scored, correct: topic.correct, value: formatNumber(topic.accuracy, locale) })}</p>
      </div>
      {practise && topic.practiseAvailable ? <Button href={progressPracticeHref(topic.subjectSlug, topic.topicId)} variant="secondary" className={styles.results}>{t("practise")}</Button> : null}
      {practise && !topic.practiseAvailable ? <p className={styles.note}>{t("practiseUnavailable")}</p> : null}
    </li>
  );
}
