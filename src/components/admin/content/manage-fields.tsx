"use client";

import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";

import type { ManageFieldError, ManageFormState } from "@/lib/content/manage-rules";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/content/admin-content.module.css";

type FieldControl = { describedBy: string | undefined; invalid: boolean };

export function ManageField({
  id,
  label,
  hint,
  error,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: ManageFieldError;
  required?: boolean;
  children: (control: FieldControl) => ReactNode;
}) {
  const t = useTranslations("admin.manage");
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div>
      <label id={`${id}-label`} htmlFor={id} className={styles.label}>
        {label}
        {required ? (
          <span className={styles.requiredMark}>
            <span aria-hidden="true"> *</span>
            <span className="sr-only"> ({t("common.required")})</span>
          </span>
        ) : (
          <span className={styles.optional}> ({t("common.optional")})</span>
        )}
      </label>
      {children({ describedBy, invalid: Boolean(error) })}
      {error ? (
        <p id={errorId} className={styles.fieldError}>
          {t(`fieldErrors.${error}`)}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Announces and receives focus after each failed save so keyboard and screen reader users land on it. */
export function ManageErrorSummary({ state }: { state: ManageFormState }) {
  const t = useTranslations("admin.manage");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.error) ref.current?.focus();
  }, [state.attempt, state.error]);

  if (!state.error) return null;

  return (
    <div ref={ref} tabIndex={-1} role="alert" className={cn(styles.banner, styles.bannerError)}>
      <AlertCircle aria-hidden="true" size={17} />
      <span>{t(`errors.${state.error}`)}</span>
    </div>
  );
}

export function ActiveCheckbox({
  defaultChecked,
  label,
  hint,
}: {
  defaultChecked: boolean;
  label: string;
  hint: string;
}) {
  return (
    <label className={styles.check}>
      <input type="checkbox" name="isActive" defaultChecked={defaultChecked} aria-describedby="isActive-hint" />
      <span className={styles.checkText}>
        <span className={styles.checkLabel}>{label}</span>
        <span id="isActive-hint" className={styles.hint}>
          {hint}
        </span>
      </span>
    </label>
  );
}
