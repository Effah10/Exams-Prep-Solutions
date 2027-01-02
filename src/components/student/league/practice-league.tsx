"use client";

import { LogOut, Medal, UserPlus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { RankingNicknameDialog } from "@/components/student/rankings/ranking-nickname-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { studentRoutes } from "@/lib/constants/routes";
import { setPracticeLeagueMembershipAction } from "@/lib/student/league/actions";
import { leagueMessage, yourRow, type PracticeLeague as League } from "@/lib/student/league/league";
import type { RankingParticipation } from "@/lib/student/rankings/types";
import { LeagueCountdown } from "./league-countdown";
import { LeagueMessageText, LeagueRows } from "./league-rows";
import styles from "./league.module.css";

/** The full weekly league. Examination rankings live in their own view and never share a row with it. */
export function PracticeLeague({ initial, participation, onParticipation, fixture = false }: {
  initial: League;
  participation: RankingParticipation;
  onParticipation: (participation: RankingParticipation) => void;
  fixture?: boolean;
}) {
  const t = useTranslations("student.league");
  const format = useFormatter();
  const [league, setLeague] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [pending, start] = useTransition();
  const you = yourRow(league.rows);
  const hasNickname = Boolean(participation.participate && !participation.withdrawn && participation.nickname);

  const change = (join: boolean) => {
    setError(null);
    if (fixture) return;
    start(async () => {
      const result = await setPracticeLeagueMembershipAction(join);
      setLeaveOpen(false);
      if (result.status === "error") setError(t(`errors.${result.code}`));
      else if (result.league) setLeague(result.league);
    });
  };

  return (
    <section className={styles.league} aria-labelledby="practice-league" data-testid="practice-league">
      <div className={styles.head}>
        <div>
          <h2 id="practice-league"><Medal size={20} aria-hidden="true" />{t("title")}</h2>
          <p className={styles.lede}>{t("description")}</p>
        </div>
        <LeagueCountdown resetsAt={league.resetsAt} serverTime={league.serverTime} />
      </div>

      {you ? (
        <div className={styles.summary}>
          <dl>
            <div><dt>{t("yourPosition")}</dt><dd>{t("positionOf", { position: you.position, total: league.rows.length })}</dd></div>
            <div><dt>{t("weekPoints")}</dt><dd>{t("xp", { points: format.number(you.points) })}</dd></div>
            <div><dt>{t("todayPoints")}</dt><dd>{t("todayOf", { points: format.number(league.todayPoints ?? 0), limit: league.dailyLimit })}</dd></div>
          </dl>
          <LeagueMessageText message={leagueMessage(league.rows)} />
          <Button href={studentRoutes.exams} className="!min-h-10">{t("earn")}</Button>
        </div>
      ) : (
        <div className={styles.join}>
          <h3>{t(league.removed ? "removedTitle" : "joinTitle")}</h3>
          <p>{t(league.removed ? "removedBody" : "joinBody")}</p>
          {league.removed ? null : (
            <Button className="!min-h-10" pending={pending} onClick={() => (hasNickname ? change(true) : setNicknameOpen(true))}>
              <UserPlus size={16} aria-hidden="true" />
              {t("join")}
            </Button>
          )}
        </div>
      )}
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}

      <LeagueRows rows={league.rows} label={t("tableLabel")} />
      {league.rows.some((row) => row.practice) ? <p className={styles.note}>{t("practiceNote")}</p> : null}

      <div className={styles.foot}>
        <details className={styles.rules}>
          <summary>{t("rulesTitle")}</summary>
          <ul>
            {(["exams", "practice", "effort", "repeat", "limit", "separate", "competitors"] as const).map((rule) => <li key={rule}>{t(`rules.${rule}`)}</li>)}
          </ul>
        </details>
        {you ? (
          <Button variant="secondary" className="!min-h-9" disabled={pending} onClick={() => setLeaveOpen(true)}>
            <LogOut size={16} aria-hidden="true" />
            {t("leave")}
          </Button>
        ) : null}
      </div>

      <Dialog open={leaveOpen} onClose={() => setLeaveOpen(false)} title={t("leaveTitle")} description={t("leaveBody")}>
        <div className={styles.actions}>
          <Button variant="danger" className="!min-h-10" pending={pending} onClick={() => change(false)}>{t("leave")}</Button>
          <Button variant="secondary" className="!min-h-10" disabled={pending} onClick={() => setLeaveOpen(false)}>{t("stay")}</Button>
        </div>
      </Dialog>
      <RankingNicknameDialog
        open={nicknameOpen}
        onClose={() => setNicknameOpen(false)}
        participation={participation}
        fixture={fixture}
        onSaved={(saved) => {
          onParticipation(saved);
          change(true);
        }}
      />
    </section>
  );
}
