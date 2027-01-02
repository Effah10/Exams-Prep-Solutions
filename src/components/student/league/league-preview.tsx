"use client";

import { ArrowRight, Medal } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { studentRoutes } from "@/lib/constants/routes";
import { leagueMessage, leaguePreview, type PracticeLeague } from "@/lib/student/league/league";
import { LeagueCountdown } from "./league-countdown";
import { LeagueMessageText, LeagueRows } from "./league-rows";
import styles from "./league.module.css";

/** Dashboard: the top three, the student's own neighbourhood, and the way to everything else. */
export function LeaguePreview({ league, rankingsHref }: { league: PracticeLeague; rankingsHref?: string }) {
  const t = useTranslations("student.league");
  return (
    <section className={styles.league} aria-labelledby="league-preview" data-testid="league-preview">
      <div className={styles.head}>
        <h2 id="league-preview"><Medal size={18} aria-hidden="true" />{t("title")}</h2>
        <LeagueCountdown resetsAt={league.resetsAt} serverTime={league.serverTime} />
      </div>
      {league.joined ? <LeagueMessageText message={leagueMessage(league.rows)} /> : <p className={styles.lede}>{t("previewJoin")}</p>}
      <LeagueRows rows={leaguePreview(league.rows)} label={t("previewLabel")} />
      <div className={styles.actions}>
        <Button href={`${studentRoutes.rankings}?view=league`} className="!min-h-10">{t(league.joined ? "viewFull" : "viewAndJoin")}<ArrowRight size={16} aria-hidden="true" /></Button>
        <Button href={rankingsHref ?? `${studentRoutes.rankings}?view=exams`} variant="secondary" className="!min-h-10">{t("examRankings")}</Button>
      </div>
    </section>
  );
}
