import { getLocale, getTranslations } from "next-intl/server";

import { ProgressRankingControls } from "@/components/student/rankings/progress-ranking-controls";
import { Button } from "@/components/ui/button";
import { CalendarDays } from "@/components/ui/server-icons";
import { PerformanceTrend } from "./performance-trend";
import { loadPerformanceTrend } from "@/lib/student/progress/queries";
import { formatNumber } from "@/i18n/display";
import { studentRoutes } from "@/lib/constants/routes";
import { progressPracticeHref, type ProgressHistoryView, type ProgressMode } from "@/lib/student/progress/links";
import type { RankingSummary } from "@/lib/student/rankings/types";
import type { ProgressHistory, ProgressSummary, ProgressTopic } from "@/lib/student/progress/parse";
import { ProgressHistory as ProgressHistoryPanel } from "./progress-history";
import styles from "./student-progress.module.css";

export function StudentProgressView({
  summary,
  history,
  mode,
  subject,
  page,
  view = "all",
  unread = 0,
  status,
  fixture = false,
  ranking = null,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  view?: ProgressHistoryView;
  unread?: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture?: boolean;
  ranking?: RankingSummary | null;
}) {
  return (
    <ProgressBody
      summary={summary}
      history={history}
      mode={mode}
      subject={subject}
      page={page}
      view={view}
      unread={unread}
      status={status}
      fixture={fixture}
      ranking={ranking}
    />
  );
}

async function ProgressBody({
  summary,
  history,
  mode,
  subject,
  page,
  view,
  unread,
  status,
  fixture,
  ranking,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  view: ProgressHistoryView;
  unread: number;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture: boolean;
  ranking: RankingSummary | null;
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
  const percent = (value: number | null) => (value === null ? t("none") : t("percent", { value: formatNumber(value, locale) }));

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.headRow}>
          <div>
            <h1>{t("title")}</h1>
            <p>{t("description")}</p>
          </div>
          <div className={styles.headActions}>
            <ProgressRankingControls ranking={ranking} fixture={fixture} />
            <Button href={studentRoutes.revisionPlan} className="!min-h-10">
              <CalendarDays size={16} aria-hidden="true" />
              {t("openRevisionPlan")}
            </Button>
          </div>
        </div>
      </header>

      <section className={styles.stats} aria-label={t("totalsLabel")}>
        <article className={styles.stat}>
          <span>{t("completed")}</span>
          <strong>{formatNumber(completedTotal, locale)}</strong>
          <p>{t("completedHelp")}</p>
        </article>
        <article className={styles.stat}>
          <span>{t("answered")}</span>
          <strong>{formatNumber(summary.scoredAnswers, locale)}</strong>
          <p>{t("answeredHelp", { count: summary.unanswered })}</p>
        </article>
        <article className={styles.stat}>
          <span>{t("accuracy")}</span>
          <strong>{percent(summary.accuracy)}</strong>
          <p>{t("accuracyHelp")}</p>
        </article>
        <article className={styles.stat}>
          <span>{t("theoryAverage")}</span>
          <strong>{percent(summary.theory.percentage)}</strong>
          <p>{summary.theory.assessed > 0
            ? t("theoryAverageHelp", { awarded: formatNumber(summary.theory.awarded, locale), maximum: formatNumber(summary.theory.maximum, locale), count: summary.theory.assessed })
            : t("theoryAverageEmpty")}</p>
        </article>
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
          {summary.theory.awaiting > 0 ? <p className={styles.note}>{t("theoryAwaiting", { count: summary.theory.awaiting })}</p> : null}
          <div className={styles.panelBody} tabIndex={0} role="region" aria-label={t("subjectsTitle")}>
          {summary.subjects.length === 0 ? <p className={styles.note}>{t("subjectsEmpty")}</p> : summary.subjects.map((item) => (
              <div key={item.id} className={styles.barRow}>
                <span>{item.name}</span>
                {item.assessmentScored > 0 ? (
                  <SubjectBar label={t("subjectObjective", { correct: item.assessmentCorrect, scored: item.assessmentScored })} value={percent(item.assessmentAccuracy)} width={item.assessmentAccuracy} />
                ) : null}
                {item.theoryAssessed > 0 ? (
                  <SubjectBar theory label={t("subjectTheory", { awarded: formatNumber(item.theoryAwarded, locale), maximum: formatNumber(item.theoryMaximum, locale) })} value={percent(item.theoryPercentage)} width={item.theoryPercentage} />
                ) : null}
                {item.assessmentScored === 0 && item.theoryAssessed === 0 ? <p className={styles.meta}>{t("subjectNoAssessment")}</p> : null}
                {item.theoryAwaiting > 0 ? <p className={styles.note}>{t("subjectTheoryAwaiting", { count: item.theoryAwaiting })}</p> : null}
                <p className={styles.note}>{t("subjectLearning", { scored: item.scored, unanswered: item.unanswered })}</p>
              </div>
          ))}
          </div>
        </section>

        <PerformanceTrend rows={fixture ? [] : await loadPerformanceTrend()} subjects={summary.subjects.map(({ id, name }) => ({ id, name }))} />

        <section className={styles.panel}>
          <h2>{t("weakTitle")}</h2>
          <p className={styles.note}>{t("weakHint", { minimum: summary.minimumEvidence, weak: summary.weakAccuracyBelow })}</p>
          <div className={styles.panelBody} tabIndex={0} role="region" aria-label={t("weakTitle")}>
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
          </div>
        </section>
      </div>

      <ProgressHistoryPanel
        key={`${mode}:${subject}:${page}:${view}:${history.offset}`}
        history={history}
        mode={mode}
        subject={subject}
        page={page}
        view={view}
        unread={unread}
        subjects={summary.subjects.map((item) => ({ id: item.id, name: item.name, slug: item.slug }))}
        fixture={fixture}
      />
    </div>
  );
}

/** The same words for everyone: the label says which kind of work the percentage belongs to. */
function SubjectBar({ label, value, width, theory = false }: { label: string; value: string; width: number | null; theory?: boolean }) {
  return (
    <div className={styles.barLine}>
      <p><span>{label}</span><strong>{value}</strong></p>
      <div className={styles.barTrack} aria-hidden="true">
        <div className={theory ? styles.barTheory : styles.bar} style={{ width: `${Math.max(0, Math.min(100, width ?? 0))}%` }} />
      </div>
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
