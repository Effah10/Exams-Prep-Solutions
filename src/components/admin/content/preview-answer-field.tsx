"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { countWords } from "@/lib/student/attempt-layout";

export function PreviewAnswerField({ essay }: { essay: boolean }) {
  const t = useTranslations("admin.examPapers");
  const [value, setValue] = useState("");
  return (
    <label>
      <span>{t("previewAnswerField")}</span>
      <textarea value={value} onChange={(event) => setValue(event.target.value)} rows={essay ? 8 : 4} data-testid="preview-answer-field" />
      {essay ? <span>{t("previewWordCount", { count: countWords(value) })}</span> : null}
    </label>
  );
}
