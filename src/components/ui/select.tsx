"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { cn } from "@/utils/cn";

import styles from "@/components/ui/select.module.css";

type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type SelectChangeEvent = {
  target: {
    name: string;
    value: string;
  };
};

type SelectProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  children: ReactNode;
  "aria-describedby"?: string;
  "data-testid"?: string;
  onChange?: (event: SelectChangeEvent) => void;
  /** When set, the open menu includes a filter field (always shown). */
  search?: { label: string; noMatches: string };
};

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

export function Select({
  id,
  name = "",
  value,
  defaultValue,
  required,
  disabled,
  invalid,
  className,
  children,
  onChange,
  "aria-describedby": describedBy,
  "data-testid": testId,
  search,
}: SelectProps) {
  const options = useMemo(() => optionsFromChildren(children), [children]);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? value ?? ""));
  const selectedValue = isControlled ? String(value) : internalValue;
  const selected = options.find((option) => option.value === selectedValue) ?? null;
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, options.findIndex((option) => option.value === selectedValue)),
  );

  const visible = useMemo(() => {
    if (!search) return options.map((_, index) => index);
    const q = fold(query.trim());
    if (!q) return options.map((_, index) => index);
    return options.flatMap((option, index) => (fold(option.label).includes(q) ? [index] : []));
  }, [options, query, search]);

  const choose = (next: string) => {
    if (!isControlled) {
      setInternalValue(next);
    }

    onChange?.({ target: { name, value: next } });
    setQuery("");
    setOpen(false);
    buttonRef.current?.focus();
  };

  const openMenu = () => {
    const trigger = buttonRef.current;
    const spaceBelow = trigger ? window.innerHeight - trigger.getBoundingClientRect().bottom : 0;

    setOpenUp(spaceBelow < 220);
    setQuery("");
    setActiveIndex(Math.max(0, options.findIndex((option) => option.value === selectedValue)));
    setOpen(true);
  };

  const closeMenu = (restoreFocus = true) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        closeMenu(false);
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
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

    const frame = window.requestAnimationFrame(() => {
      if (search) {
        searchRef.current?.focus();
        return;
      }
      const selectedIndex = Math.max(0, options.findIndex((option) => option.value === selectedValue));
      optionRefs.current[selectedIndex]?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [open, options, search, selectedValue]);

  const focusVisibleOption = (visiblePos: number) => {
    if (visible.length === 0) return;
    const nextPos = (visiblePos + visible.length) % visible.length;
    const optionIndex = visible[nextPos];
    setActiveIndex(optionIndex);
    optionRefs.current[optionIndex]?.focus();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu();
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLElement>, fromSearch: boolean) => {
    const position = Math.max(0, visible.indexOf(activeIndex));
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusVisibleOption(position + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusVisibleOption(position - 1);
    } else if (event.key === "Home" && !fromSearch) {
      event.preventDefault();
      focusVisibleOption(0);
    } else if (event.key === "End" && !fromSearch) {
      event.preventDefault();
      focusVisibleOption(visible.length - 1);
    } else if (event.key === "Enter" || (event.key === " " && !fromSearch)) {
      event.preventDefault();
      const option = options[activeIndex];
      if (option && !option.disabled && visible.includes(activeIndex)) {
        choose(option.value);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const empty = selectedValue === "";
  const displayLabel = selected?.label ?? "";

  return (
    <div ref={rootRef} className={cn(styles.root, open && styles.rootOpen, className)}>
      <input type="hidden" name={name} value={selectedValue} />
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        className={cn(styles.trigger, open && styles.triggerOpen, invalid && styles.triggerInvalid)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-testid={testId}
        disabled={disabled}
        onClick={() => {
          if (open) {
            closeMenu(true);
            return;
          }

          openMenu();
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className={cn(styles.value, empty && styles.placeholder)}>{displayLabel}</span>
        <span className={styles.chevronWrap} aria-hidden="true">
          <ChevronDown className={styles.chevron} size={16} strokeWidth={2.25} />
        </span>
      </button>
      {open ? (
        <div className={cn(styles.menu, openUp && styles.menuUp)}>
          {search ? (
            <div className={styles.searchRow}>
              <Search aria-hidden="true" size={15} className={styles.searchIcon} />
              <input
                ref={searchRef}
                type="search"
                className={styles.search}
                value={query}
                placeholder={search.label}
                aria-label={search.label}
                aria-controls={listId}
                aria-autocomplete="list"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  const next = event.target.value;
                  setQuery(next);
                  const q = fold(next.trim());
                  const first = options.findIndex((option) => !q || fold(option.label).includes(q));
                  if (first >= 0) setActiveIndex(first);
                }}
                onKeyDown={(event) => onMenuKeyDown(event, true)}
              />
            </div>
          ) : null}
          <div id={listId} role="listbox" className={styles.list} onKeyDown={(event) => onMenuKeyDown(event, false)}>
            {visible.length === 0 ? (
              <p className={styles.empty} role="status">
                {search?.noMatches}
              </p>
            ) : (
              visible.map((index) => {
                const option = options[index];
                const isSelected = option.value === selectedValue;

                return (
                  <button
                    key={`${option.value}-${index}`}
                    ref={(node) => {
                      optionRefs.current[index] = node;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    className={cn(
                      styles.option,
                      isSelected && styles.optionSelected,
                      index === activeIndex && styles.optionActive,
                    )}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => {
                      if (!option.disabled) choose(option.value);
                    }}
                  >
                    <span className={styles.optionLabel}>{option.label}</span>
                    {isSelected ? <Check className={styles.check} size={16} strokeWidth={2.5} aria-hidden="true" /> : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function optionsFromChildren(children: ReactNode): SelectOption[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child) || child.type !== "option") {
      return [];
    }

    const props = child.props as { value?: string | number; disabled?: boolean; children?: ReactNode };

    return [
      {
        value: String(props.value ?? ""),
        label: labelFromNode(props.children),
        disabled: props.disabled,
      },
    ];
  });
}

function labelFromNode(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(labelFromNode).join("");
  }

  return "";
}
