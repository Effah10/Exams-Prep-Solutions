"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { tutorPublisherOptions } from "@/lib/tutor/knowledge/desk-state.ts";

type PublisherFieldProps = {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  requiredMark: ReactNode;
  onChange: (value: string) => void;
};

/** The same grid cell as the other document fields. Suggestions never replace a typed name on their own. */
export function PublisherField({ id, label, value, placeholder, required, disabled, error, requiredMark, onChange }: PublisherFieldProps) {
  const t = useTranslations("admin.tutorSources");
  const listId = useId();
  const errorId = `${id}-error`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [above, setAbove] = useState(false);
  const options = tutorPublisherOptions(value);
  const items = [
    ...options.suggestions.map((name) => ({ key: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label: name, value: name })),
    ...(options.custom ? [{ key: "custom", label: t("publisherUse", { value: options.custom }), value: options.custom }] : []),
  ];
  const activeIndex = items.length === 0 ? 0 : Math.min(active, items.length - 1);

  useLayoutEffect(() => {
    if (!open) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    setAbove(below < 180 && rect.top > below);
  }, [open, items.length]);

  function choose(next: string) {
    onChange(next);
    setOpen(false);
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setActive(0);
        setOpen(true);
        return;
      }
      setActive((current) => Math.min(current + 1, Math.max(items.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setActive(0);
        setOpen(true);
        return;
      }
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Home" && open) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End" && open) {
      event.preventDefault();
      setActive(Math.max(items.length - 1, 0));
    } else if (event.key === "Enter" && open && items[activeIndex]) {
      event.preventDefault();
      choose(items[activeIndex].value);
    } else if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={styles.publisher}>
      <label className={team.filterLabel} htmlFor={id}>
        {label}
        {required ? requiredMark : null}
      </label>
      <div className={styles.publisherControl}>
        <input
          ref={inputRef}
          id={id}
          className={content.input}
          role="combobox"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && items[activeIndex] ? `${listId}-${items[activeIndex].key}` : undefined}
          aria-describedby={error ? errorId : undefined}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onBlur={(event) => {
            if (!rootRef.current?.contains(event.relatedTarget)) setOpen(false);
          }}
          onChange={(event) => {
            setActive(0);
            setOpen(true);
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        {open && !disabled && items.length > 0 ? (
          <ul id={listId} className={styles.publisherList} role="listbox" aria-label={t("publisherSuggestions")} data-placement={above ? "above" : "below"}>
            {items.map((item, index) => (
              <li key={item.key} role="presentation">
                <button
                  id={`${listId}-${item.key}`}
                  type="button"
                  role="option"
                  className={styles.publisherOption}
                  data-active={index === activeIndex ? "true" : "false"}
                  aria-selected={index === activeIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(item.value)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {error ? <p id={errorId} className={styles.fieldError} role="alert">{error}</p> : null}
    </div>
  );
}
