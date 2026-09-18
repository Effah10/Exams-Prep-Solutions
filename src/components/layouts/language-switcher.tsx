"use client";

import { Check, Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";

import { LOCALES, LOCALE_META, type AppLocale } from "@/i18n/config";
import { setLocaleAction } from "@/i18n/actions";
import { cn } from "@/utils/cn";
import styles from "@/components/layouts/language-switcher.module.css";

type LanguageSwitcherProps = {
  variant?: "onDark" | "onLight";
  align?: "start" | "end";
};

export function LanguageSwitcher({ variant = "onLight", align = "end" }: LanguageSwitcherProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("language");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const selected = Math.max(0, LOCALES.indexOf(locale));
    optionRefs.current[selected]?.focus();
  }, [locale, open]);

  const selectLocale = (next: AppLocale) => {
    setOpen(false);

    if (next === locale) {
      return;
    }

    startTransition(async () => {
      await setLocaleAction(next);
      router.refresh();
    });
  };

  const onListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = Math.max(
      0,
      optionRefs.current.findIndex((node) => node === document.activeElement),
    );
    const focusOption = (nextIndex: number) => {
      const wrapped = (nextIndex + LOCALES.length) % LOCALES.length;
      optionRefs.current[wrapped]?.focus();
    };

    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(currentIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(currentIndex - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusOption(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusOption(LOCALES.length - 1);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cn(styles.root, variant === "onDark" ? styles.onDark : styles.onLight)}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.trigger}
        aria-label={t("label")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={pending}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
              setOpen(true);
            }
            window.requestAnimationFrame(() => {
              const index = event.key === "ArrowUp" ? LOCALES.length - 1 : 0;
              optionRefs.current[index]?.focus();
            });
          }
        }}
      >
        <Globe aria-hidden="true" size={16} />
        <span className={styles.short}>{LOCALE_META[locale].shortLabel}</span>
        <span className="sr-only">{t("current", { name: t(locale) })}</span>
      </button>
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label={t("choose")}
          className={cn(styles.menu, align === "start" ? styles.menuStart : styles.menuEnd)}
          onKeyDown={onListKeyDown}
        >
          {LOCALES.map((code, index) => {
            const selected = code === locale;

            return (
              <button
                key={code}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                type="button"
                role="option"
                aria-selected={selected}
                className={cn(styles.option, selected && styles.optionSelected)}
                onClick={() => selectLocale(code)}
              >
                <span className={styles.optionCopy}>
                  <span className={styles.optionName}>{t(code)}</span>
                  <span className={styles.optionCode}>({LOCALE_META[code].shortLabel})</span>
                </span>
                {selected ? <Check aria-hidden="true" size={16} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
