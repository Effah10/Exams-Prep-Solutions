"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { AdminSelect } from "./admin-select";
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
  const [selected, setSelected] = useState(value ?? "");
  const current = onChange ? value ?? "" : selected;
  const custom = current.startsWith("custom:");
  const select = {
    id, labelId: `${id}-label`,
    options: [
      { value: "", label: t("componentPlaceholder") },
      { value: "custom", label: t("customComponent") },
      ...options.map(({ key }) => ({ value: key, label: t(`componentLabels.${key as keyof typeof examComponentNumbers}`) })),
      ...(profile === "english_language" && paperType === "theory"
        ? [{ value: "p2_complete_combined", label: t("componentTheoryCombinedSitting") }] : []),
    ],
  };
  return (
    <div>
      <label id={select.labelId} htmlFor={id} className={common.label}>{t("associateComponent")}</label>
      <AdminSelect {...select}
        value={custom ? "custom" : select.options.some(option => option.value === current) ? current : ""}
        onChange={(key) => (onChange ?? setSelected)(key === "custom" ? "custom:" : key)}
      />
      <input type="hidden" name="confirmedComponent" value={custom ? "custom" : current} />
      {custom && <input className={common.input} aria-label={t("customComponent")} name="customComponent"
        required maxLength={52} value={current.slice(7)}
        onChange={event => (onChange ?? setSelected)("custom:" + event.target.value)} />}
    </div>
  );
}
