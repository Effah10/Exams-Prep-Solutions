"use client";

import { Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type KeyboardEvent } from "react";

import styles from "@/components/student/tour/student-tour.module.css";
import { cn } from "@/utils/cn";

type TourWelcomeProps = {
  open: boolean;
  onStart: () => void;
  onSkip: () => void;
  onClose: () => void;
};

export function TourWelcome({ open, onStart, onSkip, onClose }: TourWelcomeProps) {
  const t = useTranslations("student.tutorial");
  const tA11y = useTranslations("a11y");
  const titleId = useId();
  const descriptionId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    previouslyFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusable = cardRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    focusable?.[0]?.focus();

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const onCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !cardRef.current) {
      return;
    }
    const focusable = [
      ...cardRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ];
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={styles.welcomeRoot} role="presentation">
      <button
        type="button"
        className={styles.welcomeBackdrop}
        aria-label={tA11y("closeDialog")}
        onClick={onClose}
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={styles.welcomeCard}
        onKeyDown={onCardKeyDown}
      >
        <div className={styles.welcomeHeader}>
          <div className={styles.welcomeMeta}>
            <span className={styles.icon} aria-hidden="true">
              <Sparkles size={16} />
            </span>
            <p className={styles.welcomeStep}>{t("stepOfShort", { current: 1, total: 7 })}</p>
          </div>
          <button
            type="button"
            className={styles.close}
            aria-label={tA11y("closeDialog")}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <h2 id={titleId} className={styles.welcomeTitle}>
          {t("welcomeTitle")}
        </h2>
        <p id={descriptionId} className={styles.welcomeBody}>
          {t("welcomeBody")}
        </p>
        <ul className={styles.progress} aria-hidden="true">
          {Array.from({ length: 7 }, (_, i) => (
            <li key={i} className={cn(styles.progressSeg, i === 0 && styles.progressSegActive)} />
          ))}
        </ul>
        <div className={styles.welcomeActions}>
          <button type="button" className={styles.skip} onClick={onSkip}>
            {t("skipForNow")}
          </button>
          <button type="button" className={cn(styles.button, styles.buttonPrimary)} onClick={onStart}>
            {t("startTour")}
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    </div>
  );
}
