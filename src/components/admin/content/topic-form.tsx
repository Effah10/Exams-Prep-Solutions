"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { AdminSelectField } from "@/components/admin/content/admin-select";
import { ActiveCheckbox, ManageErrorSummary, ManageField } from "@/components/admin/content/manage-fields";
import type { ManageFormState } from "@/lib/content/manage-rules";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/content/admin-content.module.css";

type TopicFormAction = (state: ManageFormState, formData: FormData) => Promise<ManageFormState>;

type EditableTopic = {
  id: string;
  subjectName: string;
  name: string;
  syllabusReference: string | null;
  description: string | null;
  displayOrder: number;
  isActive: boolean;
};

export function TopicForm({
  action,
  cancelHref,
  topic,
  subjects,
  defaultSubjectId,
}: {
  action: TopicFormAction;
  cancelHref: string;
  topic?: EditableTopic;
  subjects?: { id: string; name: string; isActive: boolean }[];
  defaultSubjectId?: string;
}) {
  const t = useTranslations("admin.manage");
  const [state, formAction, pending] = useActionState(action, {});
  const values = state.values;
  const errors = state.fieldErrors ?? {};
  const creating = !topic;
  const value = (key: string, fallback: string) => values?.[key] ?? fallback;

  return (
    <div className={styles.form}>
      <ManageErrorSummary state={state} />
      <form key={state.attempt ?? 0} action={formAction} className={styles.formSections} noValidate aria-busy={pending}>
        {topic ? <input type="hidden" name="id" value={topic.id} /> : null}

        <fieldset className={styles.formSection}>
          <legend className={styles.formSectionTitle}>{t("topicForm.sectionInfo")}</legend>
          <div className={styles.fieldPair}>
            {creating ? (
              <ManageField id="subjectId" label={t("topicForm.subject")} error={errors.subjectId} required>
                {({ describedBy, invalid }) => (
                  <AdminSelectField
                    id="subjectId"
                    labelId="subjectId-label"
                    name="subjectId"
                    defaultValue={value("subjectId", defaultSubjectId ?? "")}
                    describedBy={describedBy}
                    invalid={invalid}
                    search={{ label: t("common.searchList"), noMatches: t("common.noListMatches") }}
                    options={[
                      { value: "", label: t("topicForm.subjectPlaceholder") },
                      ...(subjects ?? []).map((subject) => ({
                        value: subject.id,
                        label: subject.name,
                        tag: subject.isActive ? undefined : t("common.inactive"),
                      })),
                    ]}
                  />
                )}
              </ManageField>
            ) : (
              <div>
                <label htmlFor="subjectLocked" className={styles.label}>
                  {t("topicForm.subject")}
                </label>
                <input id="subjectLocked" className={styles.input} value={topic.subjectName} readOnly aria-describedby="subjectLocked-hint" />
                <p id="subjectLocked-hint" className={styles.hint}>
                  {t("topicForm.subjectLocked")}
                </p>
              </div>
            )}

            <ManageField id="name" label={t("topicForm.name")} error={errors.name} required>
              {({ describedBy, invalid }) => (
                <input
                  id="name"
                  name="name"
                  className={styles.input}
                  defaultValue={value("name", topic?.name ?? "")}
                  maxLength={120}
                  autoComplete="off"
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  required
                />
              )}
            </ManageField>
          </div>

          <ManageField id="description" label={t("topicForm.description")} hint={t("topicForm.descriptionHint")} error={errors.description}>
            {({ describedBy, invalid }) => (
              <textarea
                id="description"
                name="description"
                className={cn(styles.textarea, styles.textareaCompact)}
                rows={3}
                maxLength={400}
                defaultValue={value("description", topic?.description ?? "")}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
              />
            )}
          </ManageField>
        </fieldset>

        <fieldset className={styles.formSection}>
          <legend className={styles.formSectionTitle}>{t("topicForm.sectionOrganisation")}</legend>
          <div className={styles.fieldPair}>
            <ManageField id="syllabusReference" label={t("topicForm.reference")} hint={t("topicForm.referenceHint")} error={errors.syllabusReference}>
              {({ describedBy, invalid }) => (
                <input
                  id="syllabusReference"
                  name="syllabusReference"
                  className={styles.input}
                  defaultValue={value("syllabusReference", topic?.syllabusReference ?? "")}
                  maxLength={80}
                  autoComplete="off"
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                />
              )}
            </ManageField>
            <ManageField
              id="displayOrder"
              label={t("topicForm.order")}
              hint={creating ? t("topicForm.orderHint") : t("topicForm.orderEditHint")}
              error={errors.displayOrder}
            >
              {({ describedBy, invalid }) => (
                <input
                  id="displayOrder"
                  name="displayOrder"
                  className={styles.input}
                  inputMode="numeric"
                  defaultValue={value("displayOrder", topic ? String(topic.displayOrder) : "")}
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                />
              )}
            </ManageField>
          </div>
          <ActiveCheckbox
            defaultChecked={values ? values.isActive === "on" : (topic?.isActive ?? true)}
            label={t("topicForm.active")}
            hint={t("topicForm.activeHint")}
          />
        </fieldset>

        <div className={styles.formActions}>
          <button type="submit" className={styles.button} disabled={pending}>
            {pending ? t("common.saving") : creating ? t("topicForm.create") : t("topicForm.save")}
          </button>
          <Link href={cancelHref} className={styles.buttonSecondary}>
            {t("common.cancel")}
          </Link>
        </div>
      </form>
    </div>
  );
}
