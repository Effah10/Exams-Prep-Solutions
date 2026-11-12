"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/utils/cn";
import styles from "@/components/ui/dialog.module.css";

type DialogProps = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Backdrop button class (celebration uses blurred navy). */
  backdropClassName?: string;
  /**
   * bare: screen-reader title only, close floats top-right (celebration chrome).
   * default: standard header with visible title.
   */
  chrome?: "default" | "bare";
  /** When false, backdrop clicks do not call onClose (celebration persist mode). */
  closeOnBackdrop?: boolean;
};

export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
  className,
  backdropClassName,
  chrome = "default",
  closeOnBackdrop = true,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const tA11y = useTranslations("a11y");

  const close = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }

    previouslyFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialogRef.current;
    const focusable = node?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable?.[0]?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);

  if (!open) {
    return null;
  }

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !dialogRef.current) {
      return;
    }

    const focusable = [
      ...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true");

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

  const bare = chrome === "bare";

  return (
    <div className={styles.root} role="presentation" data-chrome={chrome}>
      <button
        type="button"
        className={cn(styles.backdrop, backdropClassName)}
        aria-label={tA11y("closeDialog")}
        onClick={closeOnBackdrop ? close : undefined}
        tabIndex={closeOnBackdrop ? 0 : -1}
        aria-hidden={closeOnBackdrop ? undefined : true}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(styles.dialog, bare && styles.dialogBare, className)}
        onKeyDown={onDialogKeyDown}
      >
        {bare ? (
          <>
            <h2 id={titleId} className={styles.srOnly}>
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className={styles.srOnly}>
                {description}
              </p>
            ) : null}
            <button
              type="button"
              className={cn(styles.close, styles.closeBare)}
              onClick={close}
              aria-label={tA11y("closeDialog")}
            >
              ×
            </button>
            <div className={styles.bodyBare}>{children}</div>
          </>
        ) : (
          <>
            <div className={styles.header}>
              <div>
                <h2 id={titleId} className={styles.title}>
                  {title}
                </h2>
                {description ? (
                  <p id={descriptionId} className={styles.description}>
                    {description}
                  </p>
                ) : null}
              </div>
              <button type="button" className={styles.close} onClick={close} aria-label={tA11y("closeDialog")}>
                ×
              </button>
            </div>
            <div className={styles.body}>{children}</div>
          </>
        )}
      </div>
    </div>
  );
}
