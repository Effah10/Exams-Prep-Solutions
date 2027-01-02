"use client";

import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Fragment } from "react";

import type { LeagueRow } from "@/lib/student/league/league";
import { LeagueAvatar } from "./league-avatar";
import { LeagueFlag } from "./league-flag";
import styles from "./league.module.css";

const MEDALS: Record<number, string | undefined> = { 1: styles.gold, 2: styles.silver, 3: styles.bronze };

function Change({ value }: { value: number | null }) {
  const t = useTranslations("student.league");
  if (value === null) return null;
  const Icon = value > 0 ? ArrowUp : value < 0 ? ArrowDown : Minus;
  return (
    <span className={styles.change} data-direction={value > 0 ? "up" : value < 0 ? "down" : "same"}>
      <Icon size={13} aria-hidden="true" />
      {value === 0 ? null : <span aria-hidden="true">{Math.abs(value)}</span>}
      <span className={styles.srOnly}>{t(value > 0 ? "changeUp" : value < 0 ? "changeDown" : "changeSame", { count: Math.abs(value) })}</span>
    </span>
  );
}

/** The table itself. Rows that do not follow each other are separated, so a preview never looks like the full order. */
export function LeagueRows({ rows, label }: { rows: LeagueRow[]; label: string }) {
  const t = useTranslations("student.league");
  const format = useFormatter();
  return (
    <ol className={styles.rows} aria-label={label} data-testid="league-rows">
      {rows.map((row, index) => (
        <Fragment key={row.key}>
          {index > 0 && row.position > (rows[index - 1]?.position ?? 0) + 1 ? <li className={styles.gap} aria-hidden="true">···</li> : null}
          <li className={styles.row} data-you={row.isYou} data-practice={row.practice}>
            <span className={`${styles.place} ${row.points > 0 ? MEDALS[row.position] ?? "" : ""}`}>
              <span className={styles.srOnly}>{t("position")} </span>{row.position}
            </span>
            <LeagueAvatar seed={row.avatarSeed} />
            <span className={styles.who}>
              <span className={styles.name}>{row.nickname ?? t("student")} <LeagueFlag code={row.countryCode} /></span>
              <span className={styles.kind}>{t(row.isYou ? "you" : row.practice ? "practiceCompetitor" : "student")}</span>
            </span>
            <Change value={row.change} />
            <span className={styles.points}>{t("xp", { points: format.number(row.points) })}</span>
          </li>
        </Fragment>
      ))}
    </ol>
  );
}

export function LeagueMessageText({ message }: { message: { key: string; points?: number; position?: number } | null }) {
  const t = useTranslations("student.league");
  if (!message) return null;
  return <p className={styles.message} data-testid="league-message">{t(`message.${message.key}` as "message.close", { points: message.points ?? 0, position: message.position ?? 0 })}</p>;
}
