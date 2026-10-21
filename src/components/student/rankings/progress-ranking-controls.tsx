"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { RankingNicknameDialog } from "@/components/student/rankings/ranking-nickname-dialog";
import { Button } from "@/components/ui/button";
import { studentRoutes } from "@/lib/constants/routes";
import type { RankingParticipation, RankingSummary } from "@/lib/student/rankings/types";
import { rankingHref } from "@/lib/student/rankings/links";
import styles from "../progress/student-progress.module.css";

export function ProgressRankingControls({
  ranking,
  fixture = false,
}: {
  ranking: RankingSummary | null;
  fixture?: boolean;
}) {
  const t = useTranslations("student.rankings");
  const tProgress = useTranslations("student.progress");
  const [open, setOpen] = useState(false);
  const [participation, setParticipation] = useState<RankingParticipation | null>(
    ranking?.participation ?? null,
  );

  if (!ranking && !participation) {
    return (
      <div className={styles.rankingControls}>
        <Button href={fixture ? "/dev/student-rankings" : studentRoutes.rankings} variant="brandOutline" className="!min-h-10">
          {tProgress("openRankings")}
        </Button>
      </div>
    );
  }

  const current = participation ?? ranking!.participation;
  const recent = ranking?.recent ?? null;
  const rankingsHref = recent
    ? rankingHref({
        subject: recent.subjectSlug,
        paper: recent.paperId,
        cohort: recent.cohortId,
      })
    : fixture
      ? "/dev/student-rankings"
      : studentRoutes.rankings;

  return (
    <div className={styles.rankingControls}>
      <div className={styles.nicknameControl}>
        <p className={styles.nicknameLabel}>{t("nickname")}</p>
        <p className={styles.nicknameValue}>{current.nickname || t("nicknameUnset")}</p>
        <Button variant="brandOutline" className="!min-h-9" onClick={() => setOpen(true)}>
          {current.participate && !current.withdrawn ? t("editNickname") : t("setNickname")}
        </Button>
      </div>
      <Link href={rankingsHref} className={styles.rankingsLink}>
        {tProgress("openRankings")}
      </Link>
      <RankingNicknameDialog
        open={open}
        onClose={() => setOpen(false)}
        participation={current}
        fixture={fixture}
        onSaved={setParticipation}
      />
    </div>
  );
}
