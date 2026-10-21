"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { withdrawRankingsAction } from "@/lib/student/rankings/actions";
import type { RankingParticipation } from "@/lib/student/rankings/types";
import styles from "./rankings.module.css";

export function RankingWithdrawalSettings({
  initial,
}: {
  initial: RankingParticipation | null;
}) {
  const t = useTranslations("student.rankings");
  const tSettings = useTranslations("student.settings");
  const [participation, setParticipation] = useState(initial);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!participation) {
    return (
      <section className={styles.rankedPapers} aria-labelledby="settings-rankings">
        <h2 id="settings-rankings">{tSettings("rankingsTitle")}</h2>
        <p className={styles.note}>{tSettings("rankingsUnavailable")}</p>
      </section>
    );
  }

  const leave = () => {
    setMessage(null);
    start(async () => {
      const result = await withdrawRankingsAction();
      setOpen(false);
      if (result.status === "error") {
        setMessage(t(`errors.${result.code}` as "errors.generic"));
        return;
      }
      setParticipation({
        ...participation,
        participate: false,
        withdrawn: true,
        nickname: null,
        hiddenEntryCount: Math.max(
          participation.hiddenEntryCount,
          result.participation?.hiddenEntryCount ?? participation.hiddenEntryCount,
        ),
      });
      setMessage(t("left"));
    });
  };

  return (
    <section className={styles.rankedPapers} aria-labelledby="settings-rankings">
      <h2 id="settings-rankings">{tSettings("rankingsTitle")}</h2>
      <p className={styles.note}>{tSettings("rankingsBody")}</p>
      {participation.withdrawn ? (
        <p className={styles.note}>{t("withdrawnNote")}</p>
      ) : (
        <Button variant="danger" className="!min-h-10" disabled={pending} onClick={() => setOpen(true)}>
          {t("leave")}
        </Button>
      )}
      {message ? (
        <p className={styles.note} role="status">
          {message}
        </p>
      ) : null}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("leaveTitle")} description={t("leaveBody")}>
        <div className={styles.actions}>
          <Button variant="danger" disabled={pending} onClick={leave}>
            {t("leaveConfirm")}
          </Button>
          <Button variant="brandOutline" disabled={pending} onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
