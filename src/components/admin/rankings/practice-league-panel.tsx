"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import operations from "@/components/admin/operations.module.css";
import { LeagueAvatar } from "@/components/student/league/league-avatar";
import { LeagueFlag } from "@/components/student/league/league-flag";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LEAGUE_LIMITS, type AdminLeagueMember, type AdminPracticeLeague } from "@/lib/admin/practice-league";
import { savePracticeLeagueAction, setPracticeCompetitorAction, setPracticeLeagueMemberAction, type PracticeLeagueActionResult } from "@/lib/admin/practice-league-actions";
import styles from "./admin-rankings.module.css";

export function PracticeLeaguePanel({ league }: { league: AdminPracticeLeague }) {
  const t = useTranslations("admin.rankings.league");
  const router = useRouter();
  const [target, setTarget] = useState(String(league.targetParticipants));
  const [competitors, setCompetitors] = useState(String(league.maxCompetitors));
  const [member, setMember] = useState<AdminLeagueMember | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, start] = useTransition();

  const run = (action: () => Promise<PracticeLeagueActionResult>, done?: () => void) => {
    setMessage(null);
    start(async () => {
      const result = await action();
      setMessage(result.status === "ok" ? { text: t("saved"), error: false } : { text: t(`errors.${result.code}`), error: true });
      if (result.status === "ok") {
        done?.();
        router.refresh();
      }
    });
  };
  const save = (enabled: boolean) => run(() => savePracticeLeagueAction({ enabled, target: Number(target), maxCompetitors: Number(competitors), updatedAt: league.updatedAt }));

  return (
    <section className={`${operations.panel} ${styles.league}`} aria-labelledby="practice-league-settings" data-testid="practice-league-admin">
      <div className={styles.leagueHead}>
        <div>
          <h2 id="practice-league-settings">{t("title")} <span className={operations.badge}>{t(league.enabled ? "on" : "off")}</span></h2>
          <p>{t("body")}</p>
        </div>
        <Button variant={league.enabled ? "danger" : "brand"} className="!min-h-10" disabled={pending} onClick={() => save(!league.enabled)}>
          {t(league.enabled ? "disable" : "enable")}
        </Button>
      </div>
      <dl className={operations.summary}>
        <div><dt>{t("members")}</dt><dd>{league.memberCount}</dd></div>
        <div><dt>{t("active")}</dt><dd>{league.activeThisWeek}</dd></div>
        <div><dt>{t("leagues")}</dt><dd>{league.leaguesThisWeek}</dd></div>
      </dl>
      <form className={operations.filters} onSubmit={(event) => { event.preventDefault(); save(league.enabled); }}>
        <label>{t("target")}<Input type="number" min={LEAGUE_LIMITS.target[0]} max={LEAGUE_LIMITS.target[1]} value={target} onChange={(event) => setTarget(event.target.value)} /></label>
        <label>{t("maxCompetitors")}<Input type="number" min={LEAGUE_LIMITS.competitors[0]} max={LEAGUE_LIMITS.competitors[1]} value={competitors} onChange={(event) => setCompetitors(event.target.value)} /></label>
        <Button type="submit" variant="brandOutline" disabled={pending}>{t("save")}</Button>
      </form>
      <p>{t("settingsHelp")}</p>
      {message ? <p role={message.error ? "alert" : "status"}>{message.text}</p> : null}

      <details>
        <summary>{t("rulesTitle")}</summary>
        <p>{t("rulesBody")}</p>
      </details>
      <details>
        <summary>{t("competitorsTitle", { active: league.competitors.filter((item) => item.active).length, total: league.competitors.length })}</summary>
        <p>{t("competitorsHelp")}</p>
        <ul className={styles.leagueList}>
          {league.competitors.map((item) => (
            <li key={item.id}>
              <span className={styles.leagueName}><LeagueAvatar seed={item.avatarSeed} size={28} />{item.nickname}<LeagueFlag code={item.countryCode} /></span>
              <span className={operations.note}>{t("competitorMeta", { points: item.points, pace: item.pace })}</span>
              <Button variant="brandOutline" className="!min-h-9" disabled={pending} aria-label={t(item.active ? "restName" : "useName", { name: item.nickname })} onClick={() => run(() => setPracticeCompetitorAction(item.id, !item.active))}>
                {t(item.active ? "rest" : "use")}
              </Button>
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>{t("membersTitle", { count: league.members.length })}</summary>
        {league.members.length === 0 ? <p>{t("membersEmpty")}</p> : (
          <ul className={styles.leagueList}>
            {league.members.map((item) => (
              <li key={item.studentId}>
                <span className={styles.leagueName}>{item.nickname ?? "—"}<LeagueFlag code={item.countryCode} /></span>
                <span className={operations.note}>{item.removed ? t("removedFor", { reason: item.removalReason ?? "—" }) : t("memberMeta", { points: item.points, unscored: item.unscored })}</span>
                <Button variant={item.removed ? "brandOutline" : "danger"} className="!min-h-9" disabled={pending} onClick={() => { setMember(item); setReason(""); }}>
                  {t(item.removed ? "restore" : "remove")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </details>

      <Dialog open={member !== null} onClose={() => setMember(null)} title={t(member?.removed ? "restoreTitle" : "removeTitle", { name: member?.nickname ?? "—" })} description={t("reasonHelp")}>
        <label className={styles.reason}>
          <span>{t("reason")}</span>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} />
        </label>
        <div className={styles.actions}>
          <Button variant="brand" disabled={pending || reason.trim().length < 8} onClick={() => member && run(() => setPracticeLeagueMemberAction(member.studentId, !member.removed, reason), () => setMember(null))}>
            {t(member?.removed ? "restore" : "remove")}
          </Button>
          <Button variant="brandOutline" disabled={pending} onClick={() => setMember(null)}>{t("cancel")}</Button>
        </div>
      </Dialog>
    </section>
  );
}
