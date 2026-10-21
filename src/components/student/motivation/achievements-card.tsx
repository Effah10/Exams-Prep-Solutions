"use client";

import { Flame, Trophy, Star, Lock, Medal } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";

import { Dialog } from "@/components/ui/dialog";
import type { MotivationBadgeKey, MotivationSummary } from "@/lib/student/motivation/types";
import styles from "./motivation.module.css";

const ORDER: MotivationBadgeKey[] = [
  "first_session",
  "seven_day_streak",
  "hundred_questions",
  "consistency_bronze",
];

function Glyph({ badgeKey, state }: { badgeKey: MotivationBadgeKey; state: string }) {
  if (state === "locked") return <Lock size={18} aria-hidden="true" />;
  if (badgeKey === "first_session") return <Trophy size={18} aria-hidden="true" />;
  if (badgeKey === "seven_day_streak") return <Flame size={18} aria-hidden="true" />;
  if (badgeKey === "hundred_questions") return <Star size={18} aria-hidden="true" />;
  return <Medal size={18} aria-hidden="true" />;
}

function glyphClass(state: string) {
  if (state === "earned") return styles.badgeEarned;
  if (state === "in_progress") return styles.badgeProgress;
  return styles.badgeLocked;
}

export function AchievementsCard({ summary }: { summary: MotivationSummary }) {
  const t = useTranslations("student.motivation");
  const [open, setOpen] = useState(false);
  const byKey = new Map(summary.badges.map((badge) => [badge.key, badge]));
  const nextKey = summary.nextBadge.key;

  return (
    <section className={styles.achievements} aria-labelledby="student-achievements">
      <div className={styles.achievementsHead}>
        <h2 id="student-achievements">{t("achievementsTitle")}</h2>
        <button type="button" className={styles.viewAll} onClick={() => setOpen(true)}>
          {t("viewAll")}
        </button>
      </div>
      <ul className={styles.badgeRow}>
        {ORDER.map((key) => {
          const row = byKey.get(key);
          const state = row?.state ?? "locked";
          const meta =
            state === "earned"
              ? t("stateEarned")
              : state === "in_progress" && key === nextKey
                ? t("stateNext")
                : state === "in_progress"
                  ? t("stateInProgress")
                  : t("stateLocked");
          return (
            <li key={key} className={styles.badgeItem}>
              <span className={`${styles.badgeGlyph} ${glyphClass(state)}`}>
                <Glyph badgeKey={key} state={state} />
              </span>
              <p className={styles.badgeName}>{t(`badges.${key}.short`)}</p>
              <p className={styles.badgeMeta}>{meta}</p>
            </li>
          );
        })}
      </ul>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("achievementsTitle")}
        description={t("achievementsDialogLede")}
      >
        <div className={styles.dialogBody}>
          {ORDER.map((key) => {
            const row = byKey.get(key);
            const state = row?.state ?? "locked";
            return (
              <article key={key} className={styles.dialogItem}>
                <span className={`${styles.badgeGlyph} ${glyphClass(state)}`}>
                  <Glyph badgeKey={key} state={state} />
                </span>
                <div>
                  <h3 className={styles.dialogTitle}>{t(`badges.${key}.title`)}</h3>
                  <p className={styles.dialogReq}>{t(`badges.${key}.requirement`)}</p>
                  <p className={styles.dialogReq}>
                    {state === "earned"
                      ? t("stateEarned")
                      : t("badgeProgress", { have: row?.have ?? 0, need: row?.need ?? 1 })}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </Dialog>
    </section>
  );
}
