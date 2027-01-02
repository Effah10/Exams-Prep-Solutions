import { getLocale, getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { rankingHref } from "@/lib/student/rankings/links";
import type { RankingRecent } from "@/lib/student/rankings/types";
import styles from "./rankings.module.css";

function formatScore(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

export async function PaperRankingSummary({
  recent,
  openHref,
}: {
  recent: RankingRecent | null;
  openHref?: string;
}) {
  const t = await getTranslations("student.rankings");
  const locale = await getLocale();
  const href = openHref ?? (recent
    ? rankingHref({ subject: recent.subjectSlug, paper: recent.paperId, cohort: recent.cohortId })
    : rankingHref());
  const title = recent?.title || (recent ? t("paperFallback", { year: recent.year ?? "—" }) : t("summaryEmptyTitle"));

  return (
    <section className={styles.summary} aria-labelledby="paper-ranking-summary">
      <h2 id="paper-ranking-summary">{t("summaryTitle")}</h2>
      {!recent ? <p className={styles.note}>{t("summaryEmpty")}</p> : null}
      {recent && recent.visibility !== "visible" ? (
        <p className={styles.note}>{t(`visibility.${recent.visibility}`)}</p>
      ) : null}
      {recent && recent.visibility === "visible" && !recent.ready ? (
        <p className={styles.note}>
          {t("waitingWithScore", {
            count: recent.participants,
            score: formatScore(recent.score, locale),
          })}
        </p>
      ) : null}
      {recent ? (
        <dl>
          <div><dt>{t("paper")}</dt><dd>{title}</dd></div>
          <div><dt>{t("score")}</dt><dd>{t("percent", { value: formatScore(recent.score, locale) })}</dd></div>
          {recent.visibility === "visible" && recent.ready && recent.rank !== null ? (
            <div><dt>{t("rank")}</dt><dd>{recent.rank}</dd></div>
          ) : recent.visibility === "visible" && !recent.ready ? (
            <div><dt>{t("rank")}</dt><dd>{t("rankWaiting")}</dd></div>
          ) : null}
          {recent.visibility === "visible" && recent.ready && recent.topPercent !== null ? (
            <div><dt>{t("topPercent")}</dt><dd>{t("topPercentValue", { value: recent.topPercent })}</dd></div>
          ) : null}
          <div><dt>{t("participants")}</dt><dd>{recent.participants}</dd></div>
          {recent.average !== null ? (
            <div><dt>{t("average")}</dt><dd>{t("percent", { value: formatScore(recent.average, locale) })}</dd></div>
          ) : null}
        </dl>
      ) : null}
      <Button href={href} variant="secondary" className="!min-h-10 justify-self-start">{t("openRankings")}</Button>
    </section>
  );
}
