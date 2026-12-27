"use client";

import { useTranslations } from "next-intl";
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
  const profile = profileForSubject(subject);
  const options = subject && profile !== "custom"
    ? ORGANISATION_PROFILES[profile].components.filter((component) => component.paperType === paperType)
    : [];
  if (!options.length) return null;
  return (
    <label>
      {t("associateComponent")}
      <select name="confirmedComponent" value={value} defaultValue={value === undefined ? "" : undefined}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined} key={`${subject}:${paperType}`}>
        <option value="">—</option>
        {options.map(({ key }) => (
          <option key={key} value={key}>{t(`componentLabels.${key as keyof typeof examComponentNumbers}`)}</option>
        ))}
        {profile === "english_language" && paperType === "theory" ? (
          <option value="p2_complete_combined">{t("componentLabels.p2_complete")} + {t("componentLabels.p1_complete")}</option>
        ) : null}
      </select>
    </label>
  );
}
