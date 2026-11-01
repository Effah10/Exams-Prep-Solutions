"use client";

import { Target } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { RankingChallenge } from "@/lib/student/rankings/challenge";

import styles from "./rankings.module.css";

function formatScore(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function actionLabel(
  t: ReturnType<typeof useTranslations<"student.rankings">>,
  action: RankingChallenge["action"],
) {
  if (action === "reviewFeedback") return t("challengeActionReview");
  if (action === "practiseSubject") return t("challengeActionPractiseSubject");
  return t("challengeActionContinue");
}

export function RankingChallengeCard({ challenge }: { challenge: RankingChallenge }) {
  const t = useTranslations("student.rankings");
  const locale = useLocale();
  const percent = Math.round(challenge.progress * 100);

  let body: string;
  if (challenge.kind === "weeklyGoal" && challenge.weekly) {
    body =
      challenge.progress >= 1
        ? t("challengeWeeklyDone", {
            met: challenge.weekly.met,
            target: challenge.weekly.target,
          })
        : t("challengeWeeklyBody", {
            met: challenge.weekly.met,
            target: challenge.weekly.target,
          });
  } else if (challenge.kind === "waitingRanks" && challenge.waiting && challenge.personalBest) {
    body = t("challengeWaitingBody", {
      score: formatScore(challenge.personalBest.score, locale),
      count: challenge.waiting.participants,
      needed: challenge.waiting.needed,
    });
  } else if (challenge.kind === "personalBest" && challenge.personalBest) {
    body = t("challengePersonalBestBody", {
      score: formatScore(challenge.personalBest.score, locale),
      subject: challenge.personalBest.subjectName,
    });
  } else {
    body = t("challengeStartBody");
  }

  const target =
    challenge.kind === "weeklyGoal" && challenge.weekly
      ? t("challengeWeeklyTarget", {
          met: challenge.weekly.met,
          target: challenge.weekly.target,
        })
      : challenge.kind === "waitingRanks" && challenge.waiting
        ? t("challengeWaitingTarget", {
            count: challenge.waiting.participants,
            needed: challenge.waiting.needed,
          })
        : challenge.kind === "personalBest" && challenge.personalBest
          ? t("challengePersonalBestTarget", {
              score: formatScore(challenge.personalBest.score, locale),
            })
          : t("challengeStartTarget");

  return (
    <section className={styles.challengeCard} aria-labelledby="ranking-next-challenge">
      <div className={styles.challengeHead}>
        <span className={`${styles.summaryIcon} ${styles.tintGreen}`} aria-hidden="true">
          <Target size={18} />
        </span>
        <div className={styles.challengeCopy}>
          <h2 id="ranking-next-challenge">{t("challengeTitle")}</h2>
          <p className={styles.challengeTarget}>{target}</p>
          <p className={styles.note}>{body}</p>
        </div>
      </div>
      <div
        className={styles.challengeTrack}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={t("challengeProgressLabel")}
      >
        <div className={styles.challengeFill} style={{ width: `${percent}%` }} />
      </div>
      <p className={styles.challengeMeta}>{t("challengeProgressValue", { value: percent })}</p>
      <Button href={challenge.href} className={`!min-h-9 ${styles.challengeAction}`}>
        {actionLabel(t, challenge.action)}
      </Button>
    </section>
  );
}
