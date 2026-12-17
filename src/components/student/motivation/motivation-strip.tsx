import { Flame, Crown, Target, Medal } from "@/components/ui/server-icons";
import { getTranslations } from "next-intl/server";

import type { MotivationSummary } from "@/lib/student/motivation/types";
import styles from "./motivation.module.css";

function badgeLabel(
  t: Awaited<ReturnType<typeof getTranslations>>,
  key: string | null,
) {
  if (!key) return t("badges.completeTitle");
  return t(`badges.${key}.title` as "badges.first_session.title");
}

export async function MotivationStrip({ summary }: { summary: MotivationSummary }) {
  const t = await getTranslations("student.motivation");
  const daysMet = summary.weeklyGoal.daysMet;
  const target = summary.weeklyGoal.targetDays;
  const remaining = Math.max(0, target - daysMet);
  const nextKey = summary.nextBadge.key;
  const nextProgress =
    summary.nextBadge.state === "complete"
      ? t("nextBadgeComplete")
      : t("nextBadgeProgress", {
          have: summary.nextBadge.have,
          need: summary.nextBadge.need,
        });

  return (
    <section className={styles.motivationStrip} aria-label={t("stripLabel")}>
      <article className={styles.cell}>
        <span className={`${styles.icon} ${styles.tintFlame}`} aria-hidden="true">
          <Flame size={18} />
        </span>
        <div>
          <p className={styles.label}>{t("currentStreak")}</p>
          <p className={styles.value}>{t("daysCount", { count: summary.currentStreak })}</p>
          <p className={styles.hint}>{t("currentStreakHint")}</p>
        </div>
      </article>

      <article className={styles.cell}>
        <span className={`${styles.icon} ${styles.tintGold}`} aria-hidden="true">
          <Crown size={18} />
        </span>
        <div>
          <p className={styles.label}>{t("bestStreak")}</p>
          <p className={styles.value}>{t("daysCount", { count: summary.bestStreak })}</p>
        </div>
      </article>

      <article className={styles.cell}>
        <span className={`${styles.icon} ${styles.tintGreen}`} aria-hidden="true">
          <Target size={18} />
        </span>
        <div>
          <p className={styles.label}>{t("weeklyGoal")}</p>
          <p className={styles.value}>{t("weeklyDays", { met: daysMet, target })}</p>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(summary.weeklyGoal.progress * 100)}
            aria-label={t("weeklyGoal")}
          >
            <div
              className={styles.progressFill}
              style={{ width: `${Math.round(summary.weeklyGoal.progress * 100)}%` }}
            />
          </div>
          <p className={styles.hint}>
            {remaining === 0 ? t("weeklyGoalDone") : t("weeklyGoalRemaining", { count: remaining })}
          </p>
        </div>
      </article>

      <article className={styles.cell}>
        <span className={`${styles.icon} ${styles.tintBlue}`} aria-hidden="true">
          <Medal size={18} />
        </span>
        <div>
          <p className={styles.label}>{t("nextBadge")}</p>
          <p className={styles.value}>{badgeLabel(t, nextKey)}</p>
          <p className={styles.hint}>{nextProgress}</p>
        </div>
      </article>
    </section>
  );
}
