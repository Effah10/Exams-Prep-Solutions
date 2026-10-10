import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { formatDate, formatNumber } from "@/i18n/display";
import { progressHref, progressPracticeHref, type ProgressMode } from "@/lib/student/progress/links";
import type { ProgressHistory, ProgressSummary, ProgressTopic } from "@/lib/student/progress/parse";
import { studentRoutes } from "@/lib/constants/routes";
import styles from "./student-progress.module.css";

const MODES: ProgressMode[] = ["all", "learn", "past_paper", "mock_instant", "mock_end"];

export function StudentProgressView({
  summary,
  history,
  mode,
  subject,
  page,
  status,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
}) {
  return (
    <ProgressBody summary={summary} history={history} mode={mode} subject={subject} page={page} status={status} />
  );
}

async function ProgressBody({
  summary,
  history,
  mode,
  subject,
  page,
  status,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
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

  const completedTotal = summary.completed.learn + summary.completed.pastPaper + summary.completed.mockInstant + summary.completed.mockEnd;
  const pages = Math.max(1, Math.ceil(history.total / history.limit));
  const selected = summary.subjects.find((item) => item.slug === subject);

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>{t("title")}</h1>
        <p>{t("description")}</p>
      </header>

      <section className={styles.stats} aria-label={t("totalsLabel")}>
        <article className={styles.stat}><span>{t("completed")}</span><strong>{formatNumber(completedTotal, locale)}</strong></article>
        <article className={styles.stat}><span>{t("answered")}</span><strong>{formatNumber(summary.scoredAnswers, locale)}</strong></article>
        <article className={styles.stat}><span>{t("accuracy")}</span><strong>{summary.accuracy === null ? t("none") : t("percent", { value: formatNumber(summary.accuracy, locale) })}</strong></article>
        <article className={styles.stat}><span>{t("unanswered")}</span><strong>{formatNumber(summary.unanswered, locale)}</strong></article>
      </section>
      <p className={styles.note}>{t("definitions", { minimum: summary.minimumEvidence, weak: summary.weakAccuracyBelow })}</p>

      <section className={styles.section} aria-label={t("modesLabel")}>
        <h2>{t("modesTitle")}</h2>
        <div className={styles.modes}>
          <p className={styles.mode}><span>{t("modeLearn")}</span><strong>{formatNumber(summary.completed.learn, locale)}</strong></p>
          <p className={styles.mode}><span>{t("modePast")}</span><strong>{formatNumber(summary.completed.pastPaper, locale)}</strong></p>
          <p className={styles.mode}><span>{t("modeMockInstant")}</span><strong>{formatNumber(summary.completed.mockInstant, locale)}</strong></p>
          <p className={styles.mode}><span>{t("modeMockEnd")}</span><strong>{formatNumber(summary.completed.mockEnd, locale)}</strong></p>
        </div>
        <p className={styles.note}>{t("modeNote")}</p>
      </section>

      <section className={styles.section}>
        <h2>{t("subjectsTitle")}</h2>
        <p className={styles.note}>{t("subjectsNote")}</p>
        <p className={styles.meta}>
          {summary.assessment.scored === 0
            ? t("assessmentEmpty")
            : t("assessmentSummary", {
                correct: summary.assessment.correct,
                scored: summary.assessment.scored,
                value: summary.assessment.accuracy === null ? t("none") : t("percent", { value: formatNumber(summary.assessment.accuracy, locale) }),
              })}
        </p>
        {summary.subjects.length === 0 ? <p className={styles.note}>{t("subjectsEmpty")}</p> : summary.subjects.map((item) => (
          <div key={item.id} className={styles.barRow}>
            <span>{item.name}</span>
            <div className={styles.barTrack} role="img" aria-label={t("subjectBar", { subject: item.name, value: item.assessmentAccuracy === null ? t("none") : t("percent", { value: formatNumber(item.assessmentAccuracy, locale) }) })}>
              <div className={styles.bar} style={{ width: `${Math.max(0, Math.min(100, item.assessmentAccuracy ?? 0))}%` }} />
            </div>
            <p className={styles.meta}>{item.assessmentScored === 0 ? t("subjectNoAssessment") : t("subjectMeta", { correct: item.assessmentCorrect, scored: item.assessmentScored })}</p>
            <p className={styles.note}>{t("subjectLearning", { scored: item.scored, unanswered: item.unanswered })}</p>
          </div>
        ))}
      </section>

      <section className={styles.section}>
        <h2>{t("weakTitle")}</h2>
        <p className={styles.note}>{t("weakRule", { minimum: summary.minimumEvidence, weak: summary.weakAccuracyBelow })}</p>
        {summary.weakTopics.length === 0 ? <p className={styles.note}>{t("weakEmpty")}</p> : (
          <ul className={styles.list}>
            {summary.weakTopics.map((topic) => <Topic key={`${topic.subjectId}:${topic.topicId}`} topic={topic} locale={locale} practise />)}
          </ul>
        )}
        {summary.limitedTopics.length > 0 ? (
          <>
            <h2>{t("limitedTitle")}</h2>
            <ul className={styles.list}>
              {summary.limitedTopics.map((topic) => <Topic key={`${topic.subjectId}:${topic.topicId}`} topic={topic} locale={locale} practise={false} />)}
            </ul>
          </>
        ) : null}
      </section>

      <section className={styles.section}>
        <h2>{t("historyTitle")}</h2>
        <div className={styles.filters}>
          {MODES.map((item) => (
            <Link key={item} className={styles.chip} href={progressHref({ mode: item, subject, page: 1 })} aria-current={item === mode ? "page" : undefined}>
              {t(`filter_${item}`)}
            </Link>
          ))}
          <form className={styles.subjectFilter} method="get" action={studentRoutes.progress}>
            {mode !== "all" ? <input type="hidden" name="mode" value={mode} /> : null}
            <label htmlFor="progress-subject">{t("subject")}</label>
            <select id="progress-subject" name="subject" defaultValue={subject}>
              <option value="">{t("allSubjects")}</option>
              {summary.subjects.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}
            </select>
            <button type="submit">{t("apply")}</button>
          </form>
        </div>
        {history.items.length === 0 ? <p className={styles.note}>{t("historyEmpty")}</p> : (
          <ul className={styles.list}>
            {history.items.map((item) => (
              <li key={item.id} className={styles.attempt}>
                <div>
                  <h3>{item.subjectName}</h3>
                  <p className={styles.meta}>{t(modeKey(item.learningMode, item.feedbackMode))} · {item.submittedAt ? formatDate(item.submittedAt, locale) : t("none")}</p>
                </div>
                <div>
                  <p className={styles.score}>{item.percentage === null ? t("none") : t("percent", { value: formatNumber(item.percentage, locale) })}</p>
                  <Link href={item.href}>{t("results")}</Link>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.pager}>
          {page > 1 ? <Link href={progressHref({ mode, subject, page: page - 1 })}>{t("previous")}</Link> : <span />}
          <span>{t("page", { page, pages })}</span>
          {page < pages ? <Link href={progressHref({ mode, subject: selected?.slug ?? subject, page: page + 1 })}>{t("next")}</Link> : <span />}
        </div>
      </section>
    </div>
  );
}

function modeKey(learningMode: string, feedbackMode: "instant" | "end" | null) {
  if (learningMode === "past_paper") return "modePast";
  if (learningMode === "mock" && feedbackMode === "instant") return "modeMockInstant";
  if (learningMode === "mock") return "modeMockEnd";
  return "modeLearn";
}

async function Topic({ topic, locale, practise }: { topic: ProgressTopic; locale: string; practise: boolean }) {
  const t = await getTranslations("student.progress");
  return (
    <li className={styles.topic}>
      <h3>{topic.topicName ?? t("untitledTopic")}</h3>
      <p className={styles.meta}>{t("topicMeta", { scored: topic.scored, correct: topic.correct, value: formatNumber(topic.accuracy, locale) })}</p>
      {practise && topic.practiseAvailable ? <Link className={styles.practice} href={progressPracticeHref(topic.subjectSlug, topic.topicId)}>{t("practise")}</Link> : null}
      {practise && !topic.practiseAvailable ? <p className={styles.note}>{t("practiseUnavailable")}</p> : null}
    </li>
  );
}
