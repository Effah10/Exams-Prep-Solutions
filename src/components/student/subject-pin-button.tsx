"use client";

import { Pin, PinOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { pinSubjectAction, unpinSubjectAction } from "@/lib/student/subject-pins-actions";
import { STUDENT_PIN_LIMIT, type PinErrorCode } from "@/lib/student/subject-pins";
import { cn } from "@/utils/cn";
import styles from "@/components/student/subject-pin-button.module.css";

type SubjectPinButtonProps = {
  slug: string;
  subjectLabel: string;
  pinned: boolean;
  /** Total pins already saved for this account (for client-side limit messaging). */
  pinnedCount: number;
  /** Called with the authoritative slug list returned by the server after a successful write. */
  onPinsChange?: (slugs: string[]) => void;
  /** Called when a pin action fails so the parent can show a contained status message. */
  onError?: (message: string) => void;
  /** Called when a pin is added successfully (for accessible confirmation). */
  onAnnounced?: (message: string) => void;
  className?: string;
  /** Icon-only control (catalogue footer / mobile trailing slot). */
  compact?: boolean;
};

export function SubjectPinButton({
  slug,
  subjectLabel,
  pinned: pinnedProp,
  pinnedCount,
  onPinsChange,
  onError,
  onAnnounced,
  className,
  compact = true,
}: SubjectPinButtonProps) {
  const t = useTranslations("student.pins");
  const router = useRouter();
  const statusId = useId();
  /** Local override while a save is in flight; otherwise follow parent state. */
  const [override, setOverride] = useState<boolean | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const pinned = override ?? pinnedProp;

  const label = pinned
    ? t("unpin", { subject: subjectLabel })
    : t("pin", { subject: subjectLabel });

  const messageForCode = (code: PinErrorCode) => {
    if (code === "limit") {
      return t("limitReached", { max: STUDENT_PIN_LIMIT });
    }
    if (code === "invalid_slug") {
      return t("invalid");
    }
    if (code === "unavailable" || code === "forbidden") {
      return t("unavailable");
    }
    return t("saveFailed");
  };

  const reportError = (message: string) => {
    setLocalError(message);
    onError?.(message);
  };

  const onToggle = () => {
    if (pending) {
      return;
    }
    const previous = pinned;
    const next = !previous;
    if (next && !previous && pinnedCount >= STUDENT_PIN_LIMIT) {
      reportError(t("limitReached", { max: STUDENT_PIN_LIMIT }));
      return;
    }

    setOverride(next);
    setLocalError(null);

    startTransition(async () => {
      const result = next ? await pinSubjectAction(slug) : await unpinSubjectAction(slug);
      if (result.status !== "ok") {
        setOverride(previous);
        reportError(messageForCode(result.code));
        return;
      }
      setOverride(null);
      onPinsChange?.(result.slugs);
      if (next) {
        onAnnounced?.(t("added", { subject: subjectLabel }));
      } else {
        onAnnounced?.(t("removed", { subject: subjectLabel }));
      }
      router.refresh();
    });
  };

  return (
    <div className={cn(styles.wrap, className)}>
      <button
        type="button"
        className={cn(styles.button, pinned && styles.buttonPinned, compact && styles.buttonCompact)}
        aria-pressed={pinned}
        aria-label={label}
        aria-describedby={localError ? statusId : undefined}
        title={label}
        disabled={pending}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }}
      >
        {pinned ? (
          <PinOff size={compact ? 15 : 16} aria-hidden="true" strokeWidth={2.25} />
        ) : (
          <Pin size={compact ? 15 : 16} aria-hidden="true" strokeWidth={2} />
        )}
        {compact ? null : (
          <span className={styles.buttonLabel}>{pinned ? t("unpinShort") : t("pinShort")}</span>
        )}
      </button>
      {/* Visually hidden fallback when parent does not render a status region. */}
      {localError && !onError ? (
        <p id={statusId} className={styles.error} role="alert">
          {localError}
        </p>
      ) : null}
    </div>
  );
}
