"use client";

import { CircleHelp, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import styles from "./page-tutorial.module.css";

export type PageTutorialStep = { title: string; body: string };
export type PageTutorialNote = { term: string; body: string };

export function PageTutorial({
  label,
  title,
  introduction,
  steps,
  notes,
  notesTitle,
  closeLabel,
  compact = false,
}: {
  label: string;
  title: string;
  introduction: string;
  steps: PageTutorialStep[];
  notes?: PageTutorialNote[];
  notesTitle?: string;
  closeLabel: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const returnTarget = triggerRef.current;
    const panel = panelRef.current;
    panel?.focus();
    const focusable = () => {
      if (!panel) return [] as HTMLElement[];
      return Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !panel?.contains(document.activeElement)) return;
      const nodes = focusable();
      if (!nodes.length) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      returnTarget?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={compact ? styles.triggerIcon : styles.trigger}
        aria-label={label}
        title={label}
        data-testid="page-tutorial"
        onClick={() => setOpen(true)}
      >
        <CircleHelp aria-hidden="true" size={compact ? 18 : 16} />
        {compact ? <span className={styles.srOnly}>{label}</span> : label}
      </button>
      {open ? (
        <div className={styles.root}>
          <button type="button" className={styles.backdrop} aria-label={closeLabel} onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            className={styles.panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
          >
            <div className={styles.panelHead}>
              <h2 id={titleId}>{title}</h2>
              <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label={closeLabel}>
                <X aria-hidden="true" size={16} />
              </button>
            </div>
            <div className={styles.panelBody}>
              <p className={styles.intro}>{introduction}</p>
              <ol className={styles.steps}>
                {steps.map((step) => (
                  <li key={step.title}>
                    <strong>{step.title}</strong>
                    <span>{step.body}</span>
                  </li>
                ))}
              </ol>
              {notes?.length ? (
                <section className={styles.notes}>
                  {notesTitle ? <h3>{notesTitle}</h3> : null}
                  <dl>
                    {notes.map((note) => (
                      <div key={note.term}>
                        <dt>{note.term}</dt>
                        <dd>{note.body}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
