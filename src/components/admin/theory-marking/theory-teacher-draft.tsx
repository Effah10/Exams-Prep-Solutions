"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { finaliseTheoryAssessmentAction, saveTheoryMarksAction } from "@/lib/admin/theory-marking-actions";
import { THEORY_COMMENT_MAX, parseMarkInput, type TheoryAssessmentDetail } from "@/lib/admin/theory-marking";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

/**
 * Finishes a paper that a person had already started marking before AI marking became
 * the rule. AI never overwrites those marks, so they are completed here. The form only
 * appears for such drafts.
 */
export function TheoryTeacherDraft({ detail }: { detail: TheoryAssessmentDetail }) {
  const t = useTranslations("admin.theoryMarking");
  const f = useFormatter();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState(() => Object.fromEntries(detail.questions.map((question) => [question.attemptQuestionId, {
    comment: question.comment,
    marks: Object.fromEntries(question.scheme.targets.map((target) => [target.key, question.marks[target.key]?.toString() ?? ""])),
  }])));
  const complete = detail.questions.every((question) => question.scheme.targets.every((target) => {
    const parsed = parseMarkInput(values[question.attemptQuestionId].marks[target.key], target.maximum);
    return parsed.ok && parsed.value !== null;
  }));

  const finish = () => startTransition(async () => {
    setError(null);
    let revision = detail.assessment.revision;
    for (const question of detail.questions) {
      const draft = values[question.attemptQuestionId];
      const marks = Object.fromEntries(question.scheme.targets.map((target) => {
        const parsed = parseMarkInput(draft.marks[target.key], target.maximum);
        return [target.key, parsed.ok ? parsed.value : null];
      }));
      const saved = await saveTheoryMarksAction({ attemptId: detail.attemptId, attemptQuestionId: question.attemptQuestionId, marks, comment: draft.comment, revision });
      if (!saved.ok) return setError(t("draft.failed"));
      revision = saved.revision;
    }
    const result = await finaliseTheoryAssessmentAction({ attemptId: detail.attemptId, revision });
    if (!result.ok) return setError(t("draft.failed"));
    router.refresh();
  });

  return (
    <section className={cn(team.card, styles.question)} data-testid="teacher-draft">
      <h2 className={styles.questionTitle}>{t("draft.title")}</h2>
      <p className={styles.subtle}>{t("draft.body")}</p>
      {detail.questions.map((question, index) => {
        const draft = values[question.attemptQuestionId];
        const set = (next: Partial<typeof draft>) => setValues((current) => ({ ...current, [question.attemptQuestionId]: { ...current[question.attemptQuestionId], ...next } }));
        return (
          <fieldset key={question.attemptQuestionId} className={styles.draftQuestion}>
            <legend>{t("questionNumber", { number: question.sourceNumber ?? index + 1 })}</legend>
            {question.nodes.filter((node) => node.answerable).map((node) => (
              <p key={node.key} className={styles.responseText}>{node.label ? <strong>({node.label}) </strong> : null}{question.responses[node.key]?.trim() || t("noResponse")}</p>
            ))}
            {question.scheme.targets.map((target) => {
              const id = `draft-${question.attemptQuestionId}-${target.key || "whole"}`;
              const parsed = parseMarkInput(draft.marks[target.key], target.maximum);
              return (
                <div key={target.key} className={styles.markField}>
                  <label htmlFor={id} className={styles.markLabel}>{target.label ? t("marksForPart", { label: target.label }) : t("marksAwarded")}</label>
                  <div className={styles.markInputRow}>
                    <input id={id} className={styles.markInput} inputMode="decimal" value={draft.marks[target.key]} aria-invalid={parsed.ok ? undefined : true}
                      onChange={(event) => set({ marks: { ...draft.marks, [target.key]: event.target.value } })} />
                    <span className={styles.markMax}>{t("outOf", { maximum: f.number(target.maximum) })}</span>
                  </div>
                </div>
              );
            })}
            <div className={styles.commentField}>
              <label className={styles.markLabel} htmlFor={`comment-${question.attemptQuestionId}`}>{t("commentLabel")}</label>
              <textarea id={`comment-${question.attemptQuestionId}`} className={styles.comment} rows={2} maxLength={THEORY_COMMENT_MAX} value={draft.comment} onChange={(event) => set({ comment: event.target.value })} />
            </div>
          </fieldset>
        );
      })}
      {error ? <p className={styles.fieldError} role="alert">{error}</p> : null}
      <button type="button" className={team.primary} disabled={!complete || pending} onClick={finish}>{t("draft.finish")}</button>
    </section>
  );
}
