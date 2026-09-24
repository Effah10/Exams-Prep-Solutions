"use client";

import { useEffect, useId, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";

import styles from "@/components/student/student-settings.module.css";

type Props = {
  open: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

function subscribeNoop() {
  return () => undefined;
}

export function RemovePhotoDialog({ open, pending, onCancel, onConfirm }: Props) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const t = useTranslations("student.settings");
  const tA11y = useTranslations("a11y");
  const titleId = useId();
  const ledeId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = getFocusable(dialogRef.current);
    (focusable.find((el) => el.tagName === "BUTTON" && !el.hasAttribute("disabled")) ??
      dialogRef.current)?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !pending) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onCancel, open, pending]);

  if (!mounted || !open) {
    return null;
  }

  const shell = document.querySelector("[data-student-shell='true']");
  const theme =
    shell instanceof HTMLElement && shell.getAttribute("data-theme") === "dark" ? "dark" : "light";

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !dialogRef.current) {
      return;
    }
    const focusable = getFocusable(dialogRef.current);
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

  return createPortal(
    <div className={styles.dialogRoot} role="presentation" data-theme={theme}>
      <button
        type="button"
        className={styles.dialogBackdrop}
        aria-label={tA11y("closeDialog")}
        disabled={pending}
        onClick={() => {
          if (!pending) {
            onCancel();
          }
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={ledeId}
        className={styles.confirmPanel}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
      >
        <div className={styles.dialogHeader}>
          <div className={styles.dialogHeaderText}>
            <h2 id={titleId} className={styles.dialogTitle}>
              {t("removePhotoTitle")}
            </h2>
            <p id={ledeId} className={styles.dialogLede}>
              {t("removePhotoConfirm")}
            </p>
          </div>
          <button
            type="button"
            className={styles.dialogClose}
            disabled={pending}
            aria-label={tA11y("closeDialog")}
            onClick={() => {
              if (!pending) {
                onCancel();
              }
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.dialogFooter}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={pending}
            onClick={onCancel}
          >
            {t("keepPhoto")}
          </button>
          <button
            type="button"
            className={styles.dangerButton}
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? t("removingPhoto") : t("removePhoto")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function getFocusable(root: HTMLElement | null) {
  if (!root) {
    return [] as HTMLElement[];
  }
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => el.getAttribute("aria-hidden") !== "true");
}
