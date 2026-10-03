"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/content/exam-paper.module.css";

export function DetailsToggle({
  open,
  controls,
  showLabel,
  hideLabel,
  onToggle,
}: {
  open: boolean;
  controls: string;
  showLabel: string;
  hideLabel: string;
  onToggle: () => void;
}) {
  return (
    <button type="button" className={styles.linkButton} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      {open ? hideLabel : showLabel}
      <ChevronDown aria-hidden="true" size={15} className={styles.chevron} data-open={open || undefined} />
    </button>
  );
}

export type ActionMenuItem = {
  key: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  tone?: "danger";
  disabled?: boolean;
  onSelect?: () => void;
  submit?: { form: string; name?: string; value?: string };
};

export function ActionMenu({
  label,
  trigger,
  items,
  iconOnly = false,
}: {
  label: string;
  trigger: ReactNode;
  items: ActionMenuItem[];
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<"first" | "last">("first");

  const enabledItems = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []);

  useLayoutEffect(() => {
    const panel = menuRef.current;
    const anchor = triggerRef.current;
    if (!open || !panel || !anchor) return;
    const below = window.innerHeight - anchor.getBoundingClientRect().bottom;
    const above = anchor.getBoundingClientRect().top;
    const needed = panel.getBoundingClientRect().height + 8;
    panel.dataset.placement = below < needed && above > below ? "top" : "bottom";
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const list = enabledItems();
    (focusOnOpen.current === "last" ? list[list.length - 1] : list[0])?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusOnOpen.current = event.key === "ArrowUp" ? "last" : "first";
      setOpen(true);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = enabledItems();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      list[(index + step + list.length) % list.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      (event.key === "Home" ? list[0] : list[list.length - 1])?.focus();
    }
  };

  return (
    <div ref={rootRef} className={styles.menuRoot}>
      <button
        ref={triggerRef}
        type="button"
        className={iconOnly ? styles.iconButton : cn(styles.btn, styles.btnSecondary)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => {
          focusOnOpen.current = "first";
          setOpen((value) => !value);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        {trigger}
      </button>
      {open ? (
        <div ref={menuRef} id={menuId} role="menu" aria-label={label} className={styles.menuPanel} onKeyDown={onMenuKeyDown}>
          {items.map((item) => (
            <button
              key={item.key}
              role="menuitem"
              type={item.submit ? "submit" : "button"}
              form={item.submit?.form}
              name={item.submit?.name}
              value={item.submit?.value}
              disabled={item.disabled}
              className={styles.menuItem}
              data-tone={item.tone}
              onClick={(event) => {
                if (item.submit) {
                  event.preventDefault();
                  const form = document.getElementById(item.submit.form);
                  if (form instanceof HTMLFormElement) form.requestSubmit(event.currentTarget);
                }
                close(true);
                item.onSelect?.();
              }}
            >
              {item.icon ? <span className={styles.menuIcon}>{item.icon}</span> : null}
              <span>
                <span className={styles.menuLabel}>{item.label}</span>
                {item.hint ? <span className={styles.menuHint}>{item.hint}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AdminDialog({
  open,
  title,
  description,
  onClose,
  wide,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} title={title} description={description} onClose={onClose} className={cn(styles.dialog, wide && styles.dialogWide)}>
      {children}
    </Dialog>
  );
}
