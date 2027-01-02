"use client";

import { Timer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { timeLeft } from "@/lib/student/league/league";
import styles from "./league.module.css";

/** Starts from the server's clock, then follows the minutes passed on this device. */
export function LeagueCountdown({ resetsAt, serverTime }: { resetsAt: string; serverTime: string }) {
  const t = useTranslations("student.league");
  const [now, setNow] = useState(() => Date.parse(serverTime));
  useEffect(() => {
    const offset = Date.parse(serverTime) - Date.now();
    const timer = window.setInterval(() => setNow(Date.now() + offset), 60_000);
    return () => window.clearInterval(timer);
  }, [serverTime]);
  const left = timeLeft(resetsAt, now);
  return (
    <p className={styles.countdown}>
      <Timer size={15} aria-hidden="true" />
      {left.days > 0 ? t("resetsDays", left) : t("resetsHours", left)}
    </p>
  );
}
