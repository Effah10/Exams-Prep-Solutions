"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";

import styles from "@/components/student/student-settings.module.css";

type Props = {
  open: boolean;
  imageUrl: string | null;
  fullName: string;
  onClose: () => void;
};

function subscribeNoop() {
  return () => undefined;
}

export function AvatarPreviewDialog({ open, imageUrl, fullName, onClose }: Props) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const t = useTranslations("student.settings");
  const tA11y = useTranslations("a11y");
  const titleId = useId();
  const captionId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || !imageUrl) {
      return;
    }
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus();
    };
  }, [imageUrl, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, open]);

  if (!mounted || !open || !imageUrl) {
    return null;
  }

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") {
      return;
    }
    // Single focusable control — keep focus on close.
    event.preventDefault();
    closeRef.current?.focus();
  };

  return createPortal(
    <div className={styles.previewRoot} role="presentation">
      <button
        type="button"
        className={styles.previewBackdrop}
        aria-label={tA11y("closeDialog")}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={captionId}
        className={styles.previewStage}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
      >
        <button
          ref={closeRef}
          type="button"
          className={styles.previewClose}
          onClick={onClose}
          aria-label={tA11y("closeDialog")}
        >
          <X size={22} strokeWidth={1.75} aria-hidden="true" />
        </button>

        <div className={styles.previewContent}>
          <div className={styles.previewAvatarRing}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt="" className={styles.previewAvatarImage} />
          </div>
          <p id={titleId} className={styles.previewName}>
            {fullName}
          </p>
          <p id={captionId} className={styles.previewCaption}>
            {t("profilePhoto")}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
