"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { AdminSelectField } from "@/components/admin/content/admin-select";
import { ActiveCheckbox, ManageErrorSummary, ManageField } from "@/components/admin/content/manage-fields";
import type { CatalogueOption, ManageFormState } from "@/lib/content/manage-rules";
import styles from "@/components/admin/content/admin-content.module.css";

type SubjectFormAction = (state: ManageFormState, formData: FormData) => Promise<ManageFormState>;

type EditableSubject = {
  id: string;
  name: string;
  description: string | null;
  displayOrder: number;
  isActive: boolean;
};

export function SubjectForm({
  action,
  cancelHref,
  subject,
  catalogue,
}: {
  action: SubjectFormAction;
  cancelHref: string;
  subject?: EditableSubject;
  catalogue?: CatalogueOption[];
}) {
  const t = useTranslations("admin.manage");
  const [state, formAction, pending] = useActionState(action, {});
  const values = state.values;
  const errors = state.fieldErrors ?? {};
  const creating = !subject;
  const value = (key: string, fallback: string) => values?.[key] ?? fallback;
  const core = catalogue?.filter((entry) => entry.isCore) ?? [];
  const elective = catalogue?.filter((entry) => !entry.isCore) ?? [];

  return (
    <div className={styles.form}>
      <ManageErrorSummary state={state} />
      <form key={state.attempt ?? 0} action={formAction} className={styles.form} noValidate aria-busy={pending}>
        {subject ? <input type="hidden" name="id" value={subject.id} /> : null}

        {creating ? (
          <ManageField id="catalogueSlug" label={t("subjectForm.catalogue")} hint={t("subjectForm.catalogueHint")} error={errors.catalogueSlug} required>
            {({ describedBy, invalid }) => (
              <AdminSelectField
                id="catalogueSlug"
                labelId="catalogueSlug-label"
                name="catalogueSlug"
                defaultValue={value("catalogueSlug", "")}
                describedBy={describedBy}
                invalid={invalid}
                options={[
                  { value: "", label: t("subjectForm.cataloguePlaceholder") },
                  ...core.map((entry) => ({ value: entry.slug, label: entry.name, group: t("subjectForm.coreGroup") })),
                  ...elective.map((entry) => ({ value: entry.slug, label: entry.name, group: t("subjectForm.electiveGroup") })),
                ]}
              />
            )}
          </ManageField>
        ) : null}

        <ManageField
          id="name"
          label={t("subjectForm.name")}
          hint={creating ? t("subjectForm.nameCreateHint") : t("subjectForm.nameHint")}
          error={errors.name}
          required={!creating}
        >
          {({ describedBy, invalid }) => (
            <input
              id="name"
              name="name"
              className={styles.input}
              defaultValue={value("name", subject?.name ?? "")}
              maxLength={80}
              autoComplete="off"
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              required={!creating}
            />
          )}
        </ManageField>

        <ManageField id="description" label={t("subjectForm.description")} hint={t("subjectForm.descriptionHint")} error={errors.description}>
          {({ describedBy, invalid }) => (
            <textarea
              id="description"
              name="description"
              className={styles.textarea}
              rows={3}
              maxLength={400}
              defaultValue={value("description", subject?.description ?? "")}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
            />
          )}
        </ManageField>

        <div className={styles.formRow}>
          <ActiveCheckbox
            defaultChecked={values ? values.isActive === "on" : (subject?.isActive ?? true)}
            label={t("subjectForm.active")}
            hint={t("subjectForm.activeHint")}
          />
          <ManageField
            id="displayOrder"
            label={t("subjectForm.order")}
            hint={creating ? t("subjectForm.orderHint") : t("subjectForm.orderEditHint")}
            error={errors.displayOrder}
          >
            {({ describedBy, invalid }) => (
              <input
                id="displayOrder"
                name="displayOrder"
                className={styles.input}
                inputMode="numeric"
                defaultValue={value("displayOrder", subject ? String(subject.displayOrder) : "")}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
              />
            )}
          </ManageField>
        </div>

        <div className={styles.formActions}>
          <button type="submit" className={styles.button} disabled={pending}>
            {pending ? t("common.saving") : creating ? t("subjectForm.create") : t("subjectForm.save")}
          </button>
          <Link href={cancelHref} className={styles.buttonSecondary}>
            {t("common.cancel")}
          </Link>
        </div>
      </form>
    </div>
  );
}
