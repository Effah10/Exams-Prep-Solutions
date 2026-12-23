"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/utils/cn";
import common from "@/components/admin/content/admin-content.module.css";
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
  floating = false,
}: {
  label: string;
  trigger: ReactNode;
  items: ActionMenuItem[];
  iconOnly?: boolean;
  /** Position against the viewport so scrolling containers (tables) cannot clip the menu. */
  floating?: boolean;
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
    if (floating) {
      const rect = anchor.getBoundingClientRect();
      const height = panel.getBoundingClientRect().height;
      const top = panel.dataset.placement === "top" ? rect.top - height - 6 : rect.bottom + 6;
      panel.style.position = "fixed";
      panel.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
      panel.style.bottom = "auto";
      panel.style.left = "auto";
      panel.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    }
  }, [open, floating]);

  useEffect(() => {
    if (!open || !floating) return;
    const dismiss = (event: Event) => {
      if (event.type === "scroll" && menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, floating]);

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

export type ConfirmDialogAction = { label: string; onSelect: () => void; disabled?: boolean; testId?: string };

/**
 * Confirmation on the shared dialog. While `pending`, every way of closing is ignored and the
 * actions are disabled; a second click before the pending state renders is dropped.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  cancelLabel,
  confirmLabel,
  pendingLabel,
  tone = "primary",
  pending = false,
  confirmDisabled = false,
  error,
  alternative,
  onConfirm,
  onCancel,
  testId,
  confirmTestId,
  wide,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  cancelLabel: string;
  confirmLabel: string;
  pendingLabel?: string;
  tone?: "primary" | "danger";
  pending?: boolean;
  confirmDisabled?: boolean;
  error?: string | null;
  alternative?: ConfirmDialogAction;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
  confirmTestId?: string;
  wide?: boolean;
  children?: ReactNode;
}) {
  const submitted = useRef(false);
  useEffect(() => {
    if (!pending) submitted.current = false;
  });

  const once = (action: () => void) => () => {
    if (pending || submitted.current) return;
    submitted.current = true;
    action();
  };
  const cancel = () => {
    if (!pending) onCancel();
  };

  return (
    <AdminDialog open={open} title={title} description={description} onClose={cancel} wide={wide}>
      <div className={styles.dialogStack} data-testid={testId} aria-busy={pending || undefined}>
        {children}
        {error ? <p className={cn(common.banner, common.bannerError)} role="alert">{error}</p> : null}
        <div className={styles.dialogFoot}>
          <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} onClick={cancel}>
            {cancelLabel}
          </button>
          {alternative ? (
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending || alternative.disabled}
              data-testid={alternative.testId}
              onClick={once(alternative.onSelect)}
            >
              {alternative.label}
            </button>
          ) : null}
          <button
            type="button"
            className={cn(styles.btn, tone === "danger" ? styles.btnDanger : styles.btnPrimary)}
            disabled={pending || confirmDisabled}
            aria-busy={pending || undefined}
            data-testid={confirmTestId}
            onClick={once(onConfirm)}
          >
            {pending && pendingLabel ? pendingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </AdminDialog>
  );
}
