"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { AdminSelect, AdminSelectField } from "./admin-select";
import common from "./admin-content.module.css";
import { ORGANISATION_PROFILES, profileForSubject } from "@/lib/content/exam-organisation";

export const examComponentNumbers = {
  p1_part_a: "1A",
  p1_part_b: "1B",
  p1_complete: "1",
  p2_complete: "2",
  objective: "1",
  theory: "2",
  practical: "3",
} as const;

export function ExamComponentNumberOptions({ id, subject, paperType }: {
  id: string;
  subject?: string;
  paperType: string;
}) {
  const t = useTranslations("admin.examPapers");
  const profile = profileForSubject(subject);
  const options = subject && profile !== "custom"
    ? ORGANISATION_PROFILES[profile].components.filter((component) => component.paperType === paperType)
    : [];
  return (
    <datalist id={id}>
      {options.map(({ key }) => {
        const component = key as keyof typeof examComponentNumbers;
        return <option key={key} value={examComponentNumbers[component]} label={t(`componentLabels.${component}`)} />;
      })}
    </datalist>
  );
}

export function ConfirmedExamComponentField({ subject, paperType, value, onChange }: {
  subject?: string; paperType: string; value?: string; onChange?: (value: string) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const id = useId();
  const profile = profileForSubject(subject);
  const options = subject && profile !== "custom"
    ? ORGANISATION_PROFILES[profile].components.filter((component) => component.paperType === paperType)
    : [];
  if (!options.length) return null;
  const select = {
    id, labelId: `${id}-label`, name: "confirmedComponent",
    options: [
      { value: "", label: t("componentPlaceholder") },
      ...options.map(({ key }) => ({ value: key, label: t(`componentLabels.${key as keyof typeof examComponentNumbers}`) })),
      ...(profile === "english_language" && paperType === "theory"
        ? [{ value: "p2_complete_combined", label: t("componentTheoryCombinedSitting") }] : []),
    ],
  };
  return (
    <div>
      <label id={select.labelId} htmlFor={id} className={common.label}>{t("associateComponent")}</label>
      {onChange ? (
        <AdminSelect {...select} value={select.options.some((option) => option.value === value) ? value ?? "" : ""} onChange={onChange} />
      ) : (
        <AdminSelectField {...select} defaultValue="" key={`${subject}:${paperType}`} />
      )}
    </div>
  );
}
