"use client";

import { Check, ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { Input } from "@/components/ui/input";
import { displayCountryName } from "@/i18n/display";
import {
  listCallingCountries,
  matchesCallingCountry,
  sortCallingCountries,
} from "@/lib/phone/countries";
import {
  DEFAULT_PHONE_COUNTRY,
  detectCallingCountry,
  formatCallingCodeTrigger,
  isCallingCountry,
  parseRegisterPhone,
  type CallingCountry,
} from "@/lib/phone/parse";
import { cn } from "@/utils/cn";
import loginStyles from "@/components/forms/login-form.module.css";
import styles from "@/components/forms/phone-field.module.css";

type PhoneFieldProps = {
  id: string;
  name?: string;
  countryName?: string;
  value: string;
  country: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
  onCountryChange: (country: CallingCountry) => void;
  onResolved?: (result: ReturnType<typeof parseRegisterPhone>) => void;
};

type MenuPosition = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

export function PhoneField({
  id,
  name = "phone",
  countryName = "phoneCountry",
  value,
  country,
  required,
  disabled,
  invalid,
  describedBy,
  onChange,
  onCountryChange,
  onResolved,
}: PhoneFieldProps) {
  const locale = useLocale();
  const t = useTranslations("auth.register");
  const selected = isCallingCountry(country) ? country : DEFAULT_PHONE_COUNTRY;
  const options = useMemo(() => {
    const items = listCallingCountries().map((item) => ({
      ...item,
      name: displayCountryName(item.iso, locale),
    }));
    return sortCallingCountries(items);
  }, [locale]);
  const listId = useId();
  const searchId = useId();
  const liveId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const filtered = useMemo(
    () => options.filter((option) => matchesCallingCountry(query, option)),
    [options, query],
  );

  const closeMenu = () => {
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };

  const choose = (next: CallingCountry) => {
    if (next !== selected) {
      onCountryChange(next);
      setAnnouncement(t("phoneCountryAnnouncement", { country: displayCountryName(next, locale) }));
    }

    closeMenu();
  };

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const root = rootRef.current;
    if (!trigger || !root) {
      return;
    }

    const rootBox = root.getBoundingClientRect();
    const triggerBox = trigger.getBoundingClientRect();
    const width = Math.min(Math.max(rootBox.width, 280), window.innerWidth - 24);
    const left = Math.min(Math.max(12, rootBox.left), window.innerWidth - width - 12);
    const gap = 8;
    const spaceBelow = window.innerHeight - triggerBox.bottom - 12;
    const spaceAbove = triggerBox.top - 12;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(360, Math.max(160, openUp ? spaceAbove : spaceBelow));
    const top = openUp ? Math.max(12, triggerBox.top - maxHeight - gap) : triggerBox.bottom + gap;

    setPosition({ top, left, width, maxHeight });
  };

  const openMenu = () => {
    const selectedIndex = Math.max(
      0,
      options.findIndex((option) => option.iso === selected),
    );
    setQuery("");
    setActiveIndex(selectedIndex);
    updatePosition();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      searchRef.current?.focus();
    });

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) {
        return;
      }

      const menu = document.getElementById(listId)?.parentElement;
      if (menu?.contains(target)) {
        return;
      }

      setOpen(false);
      setQuery("");
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        setQuery("");
        triggerRef.current?.focus();
      }
    };

    const onReposition = () => updatePosition();

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);

    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [listId, open]);

  const focusOption = (index: number) => {
    if (filtered.length === 0) {
      return;
    }

    const next = (index + filtered.length) % filtered.length;
    setActiveIndex(next);
    optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu();
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(activeIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusOption(activeIndex - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusOption(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusOption(filtered.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = filtered[activeIndex];
      if (option) {
        choose(option.iso);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "Tab") {
      setOpen(false);
      setQuery("");
    }
  };

  const onNumberBlur = () => {
    if (!value.trim()) {
      return;
    }

    const parsed = parseRegisterPhone(value, selected);
    onResolved?.(parsed);
    if (!parsed.ok) {
      return;
    }

    if (parsed.country !== selected) {
      onCountryChange(parsed.country);
      setAnnouncement(
        t("phoneCountryAnnouncement", { country: displayCountryName(parsed.country, locale) }),
      );
    }

    if (parsed.national !== value) {
      onChange(parsed.national);
    }
  };

  const onNumberChange = (next: string) => {
    onChange(next);
    const detected = detectCallingCountry(next);
    if (detected && detected !== selected) {
      onCountryChange(detected);
      setAnnouncement(t("phoneCountryAnnouncement", { country: displayCountryName(detected, locale) }));
    }
  };

  const activeOption = filtered[activeIndex];
  const menu =
    open && position
      ? createPortal(
          <div
            className={styles.menu}
            style={{
              top: position.top,
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
          >
            <input
              ref={searchRef}
              id={searchId}
              type="search"
              role="searchbox"
              className={styles.search}
              value={query}
              placeholder={t("phoneSearch")}
              aria-label={t("phoneSearch")}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeOption ? `${listId}-${activeOption.iso}` : undefined}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setActiveIndex(0);
              }}
              onKeyDown={onSearchKeyDown}
            />
            <div id={listId} role="listbox" className={styles.list} aria-label={t("phoneCountry")}>
              {filtered.length === 0 ? (
                <p className={styles.empty}>{t("phoneSearchEmpty")}</p>
              ) : (
                filtered.map((option, index) => {
                  const isSelected = option.iso === selected;
                  return (
                    <button
                      key={option.iso}
                      id={`${listId}-${option.iso}`}
                      ref={(node) => {
                        optionRefs.current[index] = node;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={cn(
                        styles.option,
                        isSelected && styles.optionSelected,
                        index === activeIndex && styles.optionActive,
                      )}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(option.iso)}
                    >
                      <span className={styles.optionName}>{option.name}</span>
                      <span className={styles.optionCode}>+{option.callingCode}</span>
                      {isSelected ? <Check className={styles.check} size={16} strokeWidth={2.5} aria-hidden="true" /> : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className={styles.field}>
      <input type="hidden" name={countryName} value={selected} />
      <div className={styles.country}>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          className={cn(
            styles.trigger,
            open && styles.triggerOpen,
            invalid && styles.triggerInvalid,
          )}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t("phoneCountry")}
          aria-required={required || undefined}
          disabled={disabled}
          onClick={() => {
            if (open) {
              closeMenu();
              return;
            }

            openMenu();
          }}
          onKeyDown={onTriggerKeyDown}
        >
          <span className={styles.value}>{formatCallingCodeTrigger(selected)}</span>
          <ChevronDown className={styles.chevron} size={16} strokeWidth={2.25} aria-hidden="true" />
        </button>
      </div>
      <Input
        id={id}
        name={name}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required={required}
        value={value}
        disabled={disabled}
        invalid={invalid}
        aria-describedby={describedBy}
        className={cn(loginStyles.input, styles.number)}
        onChange={(event) => onNumberChange(event.currentTarget.value)}
        onBlur={onNumberBlur}
      />
      {menu}
      <p id={liveId} className={styles.live} aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
