import { getLocale, getTranslations } from "next-intl/server";

import { ProgressRankingControls } from "@/components/student/rankings/progress-ranking-controls";
import { Button } from "@/components/ui/button";
import { PerformanceTrend } from "./performance-trend";
import { loadPerformanceTrend } from "@/lib/student/progress/queries";
import { formatNumber } from "@/i18n/display";
import { studentRoutes } from "@/lib/constants/routes";
import { progressPracticeHref, type ProgressMode } from "@/lib/student/progress/links";
import type { RankingSummary } from "@/lib/student/rankings/types";
import type { ProgressHistory, ProgressSummary, ProgressTopic } from "@/lib/student/progress/parse";
import type { ProgressNewResult } from "@/lib/student/results/progress-notifications";
import { ProgressHistory as ProgressHistoryPanel } from "./progress-history";
import { ProgressNewResults } from "./progress-new-results";
import styles from "./student-progress.module.css";

export function StudentProgressView({
  summary,
  history,
  mode,
  subject,
  page,
  hidden = false,
  status,
  fixture = false,
  ranking = null,
  newResults = [],
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  hidden?: boolean;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture?: boolean;
  ranking?: RankingSummary | null;
  newResults?: ProgressNewResult[];
}) {
  return (
    <ProgressBody
      summary={summary}
      history={history}
      mode={mode}
      subject={subject}
      page={page}
      hidden={hidden}
      status={status}
      fixture={fixture}
      ranking={ranking}
      newResults={newResults}
    />
  );
}

async function ProgressBody({
  summary,
  history,
  mode,
  subject,
  page,
  hidden,
  status,
  fixture,
  ranking,
  newResults,
}: {
  summary: ProgressSummary | null;
  history: ProgressHistory | null;
  mode: ProgressMode;
  subject: string;
  page: number;
  hidden: boolean;
  status: "ok" | "unavailable" | "error" | "forbidden";
  fixture: boolean;
  ranking: RankingSummary | null;
  newResults: ProgressNewResult[];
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
        <div className={styles.headRow}>
          <div>
            <h1>{t("title")}</h1>
            <p>{t("description")}</p>
          </div>
          <div className={styles.headActions}>
            <ProgressRankingControls ranking={ranking} fixture={fixture} />
            <Button href={studentRoutes.revisionPlan} className={`${styles.planLink} !min-h-10`}>
              {t("openRevisionPlan")}
            </Button>
          </div>
        </div>
      </header>

      {!fixture && newResults.length > 0 ? <ProgressNewResults results={newResults} locale={locale} /> : null}

      <section className={styles.stats} aria-label={t("totalsLabel")}>
        <article className={styles.stat}>
          <span>{t("completed")}</span>
          <strong>{formatNumber(completedTotal, locale)}</strong>
        </article>
        <article className={styles.stat}>
          <span id="progress-answered-label">{t("answered")}</span>
          <strong aria-describedby="progress-answered-help">{formatNumber(summary.scoredAnswers, locale)}</strong>
          <p id="progress-answered-help" className={styles.srOnly}>{t("answeredHelp")}</p>
        </article>
        <article className={styles.stat}>
          <span id="progress-accuracy-label">{t("accuracy")}</span>
          <strong aria-describedby="progress-accuracy-help">{summary.accuracy === null ? t("none") : t("percent", { value: formatNumber(summary.accuracy, locale) })}</strong>
          <p id="progress-accuracy-help" className={styles.srOnly}>{t("accuracyHelp")}</p>
        </article>
        <article className={styles.stat}>
          <span>{t("unanswered")}</span>
          <strong aria-describedby="progress-unanswered-help">{formatNumber(summary.unanswered, locale)}</strong>
          <p id="progress-unanswered-help" className={styles.srOnly}>{t("unansweredHelp")}</p>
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
          <div className={styles.panelBody} tabIndex={0} role="region" aria-label={t("subjectsTitle")}>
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
        key={`${mode}:${subject}:${page}:${hidden}:${history.offset}`}
        history={history}
        mode={mode}
        subject={subject}
        page={page}
        hidden={hidden}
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
