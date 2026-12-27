"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { correctPublishedTheoryInstructionsAction } from "@/lib/content/exam-structure-actions";
import styles from "@/components/admin/content/exam-paper.module.css";

export function ExamPaperTheoryCorrection({
  paperId,
  canPublish,
  instructions,
}: {
  paperId: string;
  canPublish: boolean;
  instructions: string | null;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [essays, setEssays] = useState("");
  const [essayPick, setEssayPick] = useState("");
  const [text, setText] = useState(instructions ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  if (!canPublish) return null;
  const essaysValue = Number(essays);
  const pickValue = Number(essayPick);
  const ready = confirmed && Number.isInteger(essaysValue) && Number.isInteger(pickValue) && essaysValue >= 1 && pickValue >= 1 && pickValue <= essaysValue && text.trim().length >= 8;
  return (
    <section className={styles.panel} data-testid="exam-theory-correction">
      <h2>{t("theoryCorrectionTitle")}</h2>
      <p>{t("theoryCorrectionBody")}</p>
      <label>
        <span>{t("theoryCorrectionEssays")}</span>
        <input type="number" min={1} max={10} value={essays} onChange={(event) => setEssays(event.target.value)} />
      </label>
      <label>
        <span>{t("theoryCorrectionPick")}</span>
        <input type="number" min={1} max={essaysValue || 10} value={essayPick} onChange={(event) => setEssayPick(event.target.value)} />
      </label>
      <label>
        <span>{t("theoryCorrectionInstructions")}</span>
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} />
      </label>
      <label className={styles.inlineCheck}>
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        {t("theoryCorrectionConfirm")}
      </label>
      <Button
        type="button"
        disabled={!ready || pending}
        onClick={() => start(async () => {
          const result = await correctPublishedTheoryInstructionsAction({
            paperId,
            essays: essaysValue,
            essayPick: pickValue,
            instructions: text,
            confirmed,
          });
          if (!result.ok) {
            setError(result.error === "permission" ? t("associateErrors.permission") : t("theoryCorrectionFailed"));
            return;
          }
          setSaved(true);
          setError(null);
          router.refresh();
        })}
      >
        {pending ? t("saving") : t("theoryCorrectionSave")}
      </Button>
      {saved ? <p role="status">{t("theoryCorrectionSaved")}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
