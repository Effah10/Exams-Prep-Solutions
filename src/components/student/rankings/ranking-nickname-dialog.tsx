"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { setRankingParticipationAction } from "@/lib/student/rankings/actions";
import type { RankingParticipation } from "@/lib/student/rankings/types";
import styles from "./rankings.module.css";

type Props = {
  open: boolean;
  onClose: () => void;
  participation: RankingParticipation;
  fixture?: boolean;
  onSaved?: (participation: RankingParticipation) => void;
};

export function RankingNicknameDialog({
  open,
  onClose,
  participation,
  fixture = false,
  onSaved,
}: Props) {
  const t = useTranslations("student.rankings");
  const [nickname, setNickname] = useState(participation.nickname ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const firstSetup = !participation.participate || participation.withdrawn;

  const save = () => {
    if (fixture) {
      setMessage(t("fixtureOnly"));
      return;
    }
    setMessage(null);
    start(async () => {
      const result = await setRankingParticipationAction({ participate: true, nickname });
      if (result.status === "error") {
        setMessage(t(`errors.${result.code}` as "errors.generic"));
        return;
      }
      if (result.participation) {
        onSaved?.(result.participation);
        setNickname(result.participation.nickname ?? nickname);
      }
      onClose();
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={firstSetup ? t("nicknameSetupTitle") : t("nicknameEditTitle")}
      description={t("nicknameSetupBody")}
    >
      <label className={styles.field}>
        <span>{t("nickname")}</span>
        <Input
          value={nickname}
          maxLength={20}
          onChange={(event) => setNickname(event.target.value)}
          autoComplete="off"
          autoFocus
        />
      </label>
      {message ? (
        <p className={styles.note} role="status">
          {message}
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button variant="brand" className="!min-h-10" disabled={pending} onClick={save}>
          {firstSetup ? t("saveNicknameJoin") : t("saveNickname")}
        </Button>
        <Button variant="brandOutline" className="!min-h-10" disabled={pending} onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </Dialog>
  );
}
