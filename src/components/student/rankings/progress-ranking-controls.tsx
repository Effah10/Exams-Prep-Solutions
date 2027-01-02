"use client";

import { PencilLine, Trophy } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";

import { RankingNicknameDialog } from "@/components/student/rankings/ranking-nickname-dialog";
import { Button } from "@/components/ui/button";
import { studentRoutes } from "@/lib/constants/routes";
import type { RankingParticipation, RankingSummary } from "@/lib/student/rankings/types";
import styles from "../progress/student-progress.module.css";

/** Nickname and Rankings, sized like every other action in the header. */
export function ProgressRankingControls({ ranking, fixture = false }: { ranking: RankingSummary | null; fixture?: boolean }) {
  const t = useTranslations("student.rankings");
  const tProgress = useTranslations("student.progress");
  const [open, setOpen] = useState(false);
  const [participation, setParticipation] = useState<RankingParticipation | null>(ranking?.participation ?? null);
  const active = participation?.participate && !participation.withdrawn;

  return (
    <>
      {participation ? (
        <>
          {active && participation.nickname ? (
            <p className={styles.nickname}><span>{t("nickname")}</span> {participation.nickname}</p>
          ) : null}
          <Button variant="secondary" className="!min-h-10" onClick={() => setOpen(true)}>
            <PencilLine size={16} aria-hidden="true" />
            {active ? t("editNickname") : t("setNickname")}
          </Button>
        </>
      ) : null}
      <Button href={fixture ? "/dev/student-rankings" : studentRoutes.rankings} variant="secondary" className="!min-h-10">
        <Trophy size={16} aria-hidden="true" />
        {tProgress("openRankings")}
      </Button>
      {participation ? (
        <RankingNicknameDialog open={open} onClose={() => setOpen(false)} participation={participation} fixture={fixture} onSaved={setParticipation} />
      ) : null}
    </>
  );
}
