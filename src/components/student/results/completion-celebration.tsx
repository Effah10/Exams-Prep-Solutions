"use client";

import { ArrowRight } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { Dialog } from "@/components/ui/dialog";
import { formatNumber } from "@/i18n/display";
import { celebrationScoreBand } from "@/lib/student/results/celebration-bands";
import { cn } from "@/utils/cn";

import styles from "./completion-celebration.module.css";

const AUTO_DISMISS_MS = 4000;
const EXIT_MS = 220;
const CIRCUMFERENCE = 2 * Math.PI * 42;

const PARTICLES: { tone: "navy" | "green" | "gold"; dx: string; dy: string; delay: string }[] = [
  { tone: "gold", dx: "-2.6rem", dy: "-2.3rem", delay: "0ms" },
  { tone: "green", dx: "2.5rem", dy: "-2.4rem", delay: "40ms" },
  { tone: "navy", dx: "-3rem", dy: "0.15rem", delay: "70ms" },
  { tone: "gold", dx: "2.9rem", dy: "0.25rem", delay: "90ms" },
  { tone: "green", dx: "-1.8rem", dy: "2.6rem", delay: "110ms" },
  { tone: "navy", dx: "1.7rem", dy: "2.7rem", delay: "130ms" },
  { tone: "gold", dx: "0.15rem", dy: "-3rem", delay: "50ms" },
  { tone: "green", dx: "-0.1rem", dy: "3.05rem", delay: "150ms" },
];

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export type CompletionCelebrationProps = {
  open: boolean;
  onDismiss: () => void;
  percentage: number | null;
  correct: number;
  totalQuestions: number;
  subjectName: string;
  modeLabel: string;
  timedOut: boolean;
  empty: boolean;
  /** Released theory (or similar): marks line + score-band titles; never “correct answers”. */
  resultKind?: "session" | "released" | "pending";
  awarded?: number | null;
  maximum?: number | null;
  /** Dev/fixture: keep the dialog open for visual QA (no auto-dismiss). */
  holdOpen?: boolean;
  /** Mock/results: no auto-dismiss and no backdrop dismiss until explicit close or View results. */
  persistUntilDismissed?: boolean;
};

export function CompletionCelebration({
  open,
  onDismiss,
  percentage,
  correct,
  totalQuestions,
  subjectName,
  modeLabel,
  timedOut,
  empty,
  resultKind = "session",
  awarded = null,
  maximum = null,
  holdOpen = false,
  persistUntilDismissed = false,
}: CompletionCelebrationProps) {
  const stayOpen = holdOpen || persistUntilDismissed;
  const t = useTranslations("student.practice.celebration");
  const locale = useLocale();
  const [exiting, setExiting] = useState(false);
  const [autoPaused, setAutoPaused] = useState(false);
  const [autoCancelled, setAutoCancelled] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const dismissTimer = useRef<number | null>(null);
  const exitTimer = useRef<number | null>(null);
  const remainingMs = useRef(AUTO_DISMISS_MS);
  const startedAt = useRef<number | null>(null);
  const beginExitRef = useRef<() => void>(() => undefined);

  const released = resultKind === "released";
  const pending = resultKind === "pending";
  const score = percentage == null || empty || pending ? null : Math.max(0, Math.min(100, Math.round(percentage)));
  const offset = score == null ? CIRCUMFERENCE : CIRCUMFERENCE * (1 - score / 100);
  const band = celebrationScoreBand(score);
  const title = pending
    ? t("pendingTitle")
    : released
      ? band === "high"
        ? t("excellentTitle")
        : t("resultsReadyTitle")
      : timedOut
        ? t("timeUpTitle")
        : t("completeTitle");
  const lede = pending
    ? t("pendingLede")
    : released
      ? band === "high"
        ? t("encourageLede")
        : t("resultsReadyLede")
      : timedOut
        ? t("timeUpLede")
        : empty
          ? t("emptyLede")
          : t("encourageLede");
  const showMarks =
    released &&
    !empty &&
    awarded != null &&
    maximum != null &&
    Number.isFinite(awarded) &&
    Number.isFinite(maximum) &&
    maximum > 0;
  const showCorrect = !released && !empty && totalQuestions > 0;

  const clearDismissTimer = useCallback(() => {
    if (dismissTimer.current != null) {
      window.clearTimeout(dismissTimer.current);
      dismissTimer.current = null;
    }
  }, []);

  const clearExitTimer = useCallback(() => {
    if (exitTimer.current != null) {
      window.clearTimeout(exitTimer.current);
      exitTimer.current = null;
    }
  }, []);

  const finishDismiss = useCallback(() => {
    clearDismissTimer();
    clearExitTimer();
    setExiting(false);
    onDismiss();
  }, [clearDismissTimer, clearExitTimer, onDismiss]);

  const beginExit = useCallback(() => {
    if (exiting) return;
    clearDismissTimer();
    if (prefersReducedMotion()) {
      finishDismiss();
      return;
    }
    setExiting(true);
    exitTimer.current = window.setTimeout(finishDismiss, EXIT_MS);
  }, [clearDismissTimer, exiting, finishDismiss]);

  useEffect(() => {
    beginExitRef.current = beginExit;
  }, [beginExit]);

  const armAutoDismiss = useCallback(() => {
    if (stayOpen || autoCancelled || prefersReducedMotion() || exiting) return;
    clearDismissTimer();
    startedAt.current = performance.now();
    dismissTimer.current = window.setTimeout(() => {
      beginExitRef.current();
    }, remainingMs.current);
  }, [autoCancelled, clearDismissTimer, exiting, stayOpen]);

  useEffect(() => {
    if (!open) {
      remainingMs.current = AUTO_DISMISS_MS;
      startedAt.current = null;
      clearDismissTimer();
      clearExitTimer();
      return;
    }

    // Defer presentation state so open sync stays free of cascading renders.
    const boot = window.setTimeout(() => {
      setExiting(false);
      setAutoPaused(false);
      setAutoCancelled(false);
      const reduced = prefersReducedMotion();
      setReduceMotion(reduced);
      remainingMs.current = AUTO_DISMISS_MS;
      if (!reduced && !stayOpen) {
        clearDismissTimer();
        startedAt.current = performance.now();
        dismissTimer.current = window.setTimeout(() => {
          beginExitRef.current();
        }, remainingMs.current);
      }
    }, 0);

    return () => {
      window.clearTimeout(boot);
      clearDismissTimer();
      clearExitTimer();
    };
  }, [clearDismissTimer, clearExitTimer, stayOpen, open]);

  const pauseAuto = () => {
    if (autoCancelled || reduceMotion || exiting) return;
    if (startedAt.current != null) {
      remainingMs.current = Math.max(0, remainingMs.current - (performance.now() - startedAt.current));
      startedAt.current = null;
    }
    clearDismissTimer();
    setAutoPaused(true);
  };

  const resumeAuto = () => {
    if (autoCancelled || reduceMotion || exiting) return;
    setAutoPaused(false);
    armAutoDismiss();
  };

  const cancelAuto = () => {
    if (autoCancelled) return;
    setAutoCancelled(true);
    setAutoPaused(false);
    clearDismissTimer();
  };

  const onUserKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") return;
    cancelAuto();
  };

  if (!open) return null;

  return (
    <Dialog
      open={open}
      title={title}
      description={lede}
      onClose={beginExit}
      closeOnBackdrop={!persistUntilDismissed}
      chrome="bare"
      className={cn(styles.celebrationDialog, exiting && styles.celebrationExiting)}
      backdropClassName={cn(styles.backdropNavy, exiting && styles.backdropExiting)}
    >
      <div
        className={styles.content}
        data-testid="completion-celebration"
        onPointerEnter={pauseAuto}
        onPointerLeave={resumeAuto}
        onPointerDown={cancelAuto}
        onKeyDown={onUserKeyDown}
      >
        <div className={styles.trophyStage} aria-hidden="true">
          {!reduceMotion ? (
            <div className={styles.burst}>
              {PARTICLES.map((particle, index) => (
                <span
                  key={index}
                  className={styles.particle}
                  data-tone={particle.tone}
                  style={
                    {
                      "--dx": particle.dx,
                      "--dy": particle.dy,
                      animationDelay: `calc(280ms + ${particle.delay})`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          ) : null}
          <Image
            src="/brand/celebration-trophy.svg"
            alt=""
            width={168}
            height={184}
            className={styles.trophy}
            priority
            unoptimized
          />
        </div>

        <p className={styles.title} aria-hidden="true">
          {title}
        </p>
        <p className={styles.lede} aria-hidden="true">
          {lede}
        </p>
        <p className={styles.meta}>{t("sessionMeta", { subject: subjectName, mode: modeLabel })}</p>
        {released && timedOut ? <p className={styles.lede}>{t("autoSubmittedNote")}</p> : null}

        <div className={styles.ringBlock}>
          <div className={styles.ringWrap} aria-hidden="true">
            <svg className={styles.ring} viewBox="0 0 100 100" role="presentation">
              <circle className={styles.ringTrack} cx="50" cy="50" r="42" />
              <circle
                className={styles.ringValue}
                data-animate={reduceMotion ? "false" : "true"}
                data-tone={empty || score == null ? "neutral" : undefined}
                cx="50"
                cy="50"
                r="42"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={reduceMotion ? offset : CIRCUMFERENCE}
                transform="rotate(-90 50 50)"
                style={
                  {
                    "--ring-circumference": CIRCUMFERENCE,
                    "--ring-offset": offset,
                  } as CSSProperties
                }
              />
            </svg>
            <p className={styles.ringLabel}>
              {score == null ? "—" : t("percent", { percent: formatNumber(score, locale) })}
            </p>
          </div>
          {showMarks ? (
            <p className={styles.correctLine}>
              {t("marksLine", {
                awarded: formatNumber(awarded ?? 0, locale),
                maximum: formatNumber(maximum ?? 0, locale),
              })}
            </p>
          ) : null}
          {showCorrect ? (
            <p className={styles.correctLine}>
              {t("correctLine", {
                correct: formatNumber(correct, locale),
                total: formatNumber(totalQuestions, locale),
              })}
            </p>
          ) : null}
        </div>

        <button type="button" className={styles.viewResults} onClick={beginExit}>
          {t("viewResults")}
          <ArrowRight size={16} aria-hidden="true" />
        </button>

        {!reduceMotion && !autoCancelled && !stayOpen ? (
          <div className={styles.dismissTrack} aria-hidden="true" data-testid="celebration-auto-dismiss">
            <span
              className={styles.dismissFill}
              data-running="true"
              data-paused={autoPaused ? "true" : "false"}
              style={{ "--celebrate-auto-ms": `${AUTO_DISMISS_MS}ms` } as CSSProperties}
            />
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
