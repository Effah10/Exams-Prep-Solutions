"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "@/utils/cn";
import styles from "@/components/admin/content/admin-select.module.css";

export type AdminSelectOption = {
  value: string;
  label: string;
  /** Small muted tag after the label, e.g. "Inactive". */
  tag?: string;
  /** Coloured dot before the label. */
  tone?: "green" | "amber" | "red" | "muted" | "blue";
  /** Heading shown above the first option of each consecutive group. */
  group?: string;
  /** Extra search strings. A typed query never becomes a new option. */
  aliases?: string[];
};

type AdminSelectProps = {
  /** Value of the "All …" / placeholder choice, shown muted and set apart. Null when there is none. */
  allValue?: string | null;
  id: string;
  /** Id of the visible label; announced together with the current value. */
  labelId: string;
  /** Omit when the value is submitted some other way (or not at all). */
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: AdminSelectOption[];
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** Adds a filter box above the list. Pass the translated labels; the box shows once the list is longer than `searchFrom`. */
  search?: { label: string; noMatches: string; searchFrom?: number };
};

const MENU_MAX = 280;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

function optionMatches(option: AdminSelectOption, query: string) {
  if (fold(option.label).includes(query)) return true;
  return option.aliases?.some((alias) => fold(alias).includes(query)) ?? false;
}

/** Uncontrolled variant for server-rendered GET forms and simple fields. */
export function AdminSelectField({ defaultValue, ...props }: Omit<AdminSelectProps, "value" | "onChange"> & { defaultValue: string }) {
  const [value, setValue] = useState(defaultValue);
  return <AdminSelect {...props} value={value} onChange={setValue} />;
}

/**
 * Styled single-select that submits like a native <select> (hidden input with `name`).
 * Keyboard: arrows, Home/End, PageUp/PageDown, Enter/Space, Escape, Tab and type-ahead. With `search`,
 * typing filters the list instead. The menu opens above when there is more room there and never
 * grows past the viewport. A disabled select submits nothing.
 */
export function AdminSelect({
  id,
  labelId,
  name,
  value,
  onChange,
  options,
  disabled = false,
  invalid = false,
  describedBy,
  allValue = "",
  search,
}: AdminSelectProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const [placement, setPlacement] = useState<"below" | "above">("below");
  const [align, setAlign] = useState<"start" | "end">("start");
  const [maxHeight, setMaxHeight] = useState(MENU_MAX);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const searchable = Boolean(search) && options.length > (search?.searchFrom ?? 8);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const selected = options[selectedIndex];

  const visible = useMemo(() => {
    const all = [...options.keys()];
    const q = fold(query.trim());
    if (!searchable || !q) return all;
    return all.filter((i) => (allValue !== null && options[i].value === allValue) || optionMatches(options[i], q));
  }, [options, query, searchable, allValue]);

  const openList = (index = selectedIndex) => {
    if (disabled) return;
    setQuery("");
    setActive(index);
    setOpen(true);
  };
  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };
  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    if (option.value !== value) onChange(option.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < 220 && above > below;
      setPlacement(up ? "above" : "below");
      setMaxHeight(Math.max(140, Math.min(MENU_MAX, up ? above : below)));
      const width = listRef.current?.offsetWidth ?? rect.width;
      setAlign(rect.left + width > window.innerWidth - 8 ? "end" : "start");
    }
    (searchRef.current ?? listRef.current)?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!open || !list || !item) return;
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 4;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 4;
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const typeAhead = (key: string, at: number) => {
    typed.current = { text: at - typed.current.at > 600 ? key : typed.current.text + key, at };
    const q = fold(typed.current.text);
    const start = open ? active : selectedIndex;
    const order = [...options.keys()].map((i) => (start + 1 + i) % options.length);
    return order.find((i) => fold(options[i].label).startsWith(q));
  };

  const onTriggerKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      openList(event.key === "ArrowUp" ? Math.max(0, selectedIndex - 1) : selectedIndex);
    } else if (event.key.length === 1 && /\S/.test(event.key)) {
      const match = typeAhead(event.key, event.timeStamp);
      if (match !== undefined && options[match].value !== value) onChange(options[match].value);
    }
  };

  /** Shared by the list and the search box: moves within the visible (filtered) options. */
  const onMenuKey = (event: KeyboardEvent<HTMLElement>, fromSearch: boolean) => {
    const position = Math.max(0, visible.indexOf(active));
    const last = visible.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(last, position + 1),
      ArrowUp: Math.max(0, position - 1),
      PageDown: Math.min(last, position + 6),
      PageUp: Math.max(0, position - 6),
      ...(fromSearch ? {} : { Home: 0, End: last }),
    };
    if (event.key in moves) {
      event.preventDefault();
      if (visible.length) setActive(visible[moves[event.key]]);
    } else if (event.key === "Enter" || (event.key === " " && !fromSearch)) {
      event.preventDefault();
      if (visible.includes(active)) choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (!fromSearch && event.key.length === 1 && /\S/.test(event.key)) {
      const match = typeAhead(event.key, event.timeStamp);
      if (match !== undefined) setActive(match);
    }
  };

  const activeVisible = visible.includes(active);

  return (
    <div ref={rootRef} className={styles.root} data-open={open || undefined}>
      {disabled || !name ? null : <input type="hidden" name={name} value={value} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={styles.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={`${labelId} ${id}`}
        aria-describedby={describedBy}
        data-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onTriggerKey}
      >
        {selected?.tone ? <span className={styles.dot} data-tone={selected.tone} aria-hidden="true" /> : null}
        <span className={cn(styles.value, allValue !== null && selected?.value === allValue && styles.placeholder)}>{selected?.label}</span>
        {selected?.tag ? <span className={styles.tag}>{selected.tag}</span> : null}
        <ChevronDown aria-hidden="true" size={17} className={styles.chevron} />
      </button>

      {open ? (
        <div className={styles.menu} data-placement={placement} data-align={align} style={{ maxHeight }}>
          {searchable && search ? (
            <div className={styles.searchRow}>
              <Search aria-hidden="true" size={15} className={styles.searchIcon} />
              <input
                ref={searchRef}
                type="text"
                role="combobox"
                className={styles.search}
                value={query}
                placeholder={search.label}
                aria-label={search.label}
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={activeVisible ? `${listId}-${active}` : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  const next = event.target.value;
                  setQuery(next);
                  const q = fold(next.trim());
                  const first = [...options.keys()].find((i) => !q || optionMatches(options[i], q));
                  if (first !== undefined) setActive(first);
                }}
                onKeyDown={(event) => onMenuKey(event, true)}
              />
            </div>
          ) : null}
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={searchable ? undefined : -1}
            aria-labelledby={labelId}
            aria-activedescendant={!searchable && activeVisible ? `${listId}-${active}` : undefined}
            className={styles.list}
            onKeyDown={searchable ? undefined : (event) => onMenuKey(event, false)}
          >
            {visible.length === 0 || (visible.length === 1 && allValue !== null && options[visible[0]].value === allValue && query) ? (
              <li role="presentation" className={styles.empty}>
                {search?.noMatches}
              </li>
            ) : null}
            {visible.flatMap((index, position) => {
              const option = options[index];
              const isSelected = option.value === value;
              const previous = position > 0 ? options[visible[position - 1]] : undefined;
              const heading =
                option.group && option.group !== previous?.group ? (
                  <li key={`group-${index}`} role="presentation" className={styles.groupLabel}>
                    {option.group}
                  </li>
                ) : null;
              return [
                heading,
                <li
                  key={option.value || "__all"}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  data-index={index}
                  data-active={index === active || undefined}
                  className={cn(styles.option, allValue !== null && option.value === allValue && styles.optionAll)}
                  onPointerMove={() => setActive(index)}
                  onClick={() => choose(index)}
                >
                  {option.tone ? <span className={styles.dot} data-tone={option.tone} aria-hidden="true" /> : null}
                  <span className={styles.optionLabel}>{option.label}</span>
                  {option.tag ? <span className={styles.tag}>{option.tag}</span> : null}
                  <Check aria-hidden="true" size={16} className={styles.check} />
                </li>,
              ];
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
