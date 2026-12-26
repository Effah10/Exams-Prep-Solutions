import { getTranslations } from "next-intl/server";

import { ExamPaperStructureForm, type StructureFormValues } from "@/components/admin/content/exam-paper-structure-form";
import { STRUCTURE_PROFILES, parseExamStructure, type ExamStructure, type StructureProfileKey } from "@/lib/content/exam-structure";
import { parsePaperSourceClassification } from "@/lib/content/paper-source";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "@/components/admin/content/exam-paper.module.css";

function initialValues(structure: ExamStructure | null, row: { candidate_category: string | null; exam_version: string | null; source_classification: string | null }): StructureFormValues {
  const profile = STRUCTURE_PROFILES.find((key) => key === structure?.profile) as StructureProfileKey | undefined;
  const sections = structure?.parts.flatMap((part) => part.sections) ?? [];
  const section = (key: string) => sections.find((item) => item.key === key);
  const span = (key: string) => {
    const item = section(key);
    return item ? item.to - item.from + 1 : null;
  };
  const pick = (key: string) => {
    const rule = section(key)?.rule;
    return rule?.mode === "choose" ? rule.pick : null;
  };
  const partA = structure?.parts.find((part) => part.key === "A");
  const partB = structure?.parts.find((part) => part.key === "B");
  return {
    profile: profile ?? "none",
    partATo: partA ? Math.max(...partA.sections.map((item) => item.to)) : 50,
    partBTo: partB ? Math.max(...partB.sections.map((item) => item.to)) : 80,
    essays: profile === "english_language_paper2" ? (span("A") ?? 5) : 5,
    essayPick: profile === "english_language_paper2" ? (pick("A") ?? 1) : 1,
    questions: profile === "core_mathematics_paper1" ? (span("OBJ") ?? 50) : 50,
    sectionA: profile === "core_mathematics_paper2" ? (span("A") ?? 5) : 5,
    sectionB: profile === "core_mathematics_paper2" ? (span("B") ?? 8) : 8,
    sectionBPick: profile === "core_mathematics_paper2" ? (pick("B") ?? 5) : 5,
    candidateCategory: row.candidate_category === "school" || row.candidate_category === "private" ? row.candidate_category : "",
    examVersion: row.exam_version ?? "",
    source: parsePaperSourceClassification(row.source_classification),
  };
}

/** Examination structure, candidate category, version and source of one paper. */
export async function ExamPaperStructurePanel({
  paperId,
  canModify,
  canPublish,
}: {
  paperId: string;
  canModify: boolean;
  canPublish: boolean;
}) {
  const t = await getTranslations("admin.examStructure");
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("exam_papers")
    .select("structure, instructions, duration_minutes, expected_question_count, question_selection_rule, candidate_category, exam_version, source_classification")
    .eq("id", paperId)
    .maybeSingle();
  if (!data) return null;
  const structure = parseExamStructure(data.structure);
  const hasSelectionRule = Boolean(structure?.parts.some((part) => part.sections.some((section) => section.rule.mode === "choose")));
  return (
    <section className={styles.panel} data-testid="exam-structure-panel" aria-labelledby="exam-structure-title">
      <h2 id="exam-structure-title" className={styles.panelTitle}>
        {t("title")}
      </h2>
      <p className={styles.hint}>{t("lead")}</p>
      {data.instructions ? <p data-testid="exam-paper-confirmed-instructions">{data.instructions}</p> : null}
      {data.duration_minutes ? <p className={styles.hint}>{t("confirmedDuration", { minutes: data.duration_minutes })}</p> : null}
      {data.expected_question_count ? <p className={styles.hint}>{t("confirmedCount", { count: data.expected_question_count })}</p> : null}
      {!data.question_selection_rule ? <p className={styles.hint}>{t("selectionUnconfirmed")}</p> : null}
      {structure ? (
        <ol className={styles.hint} data-testid="exam-structure-outline">
          {structure.parts.flatMap((part) =>
            part.sections.map((section) => (
              <li key={`${part.key}-${section.key}`}>
                {t("outlineRow", {
                  part: part.label,
                  section: section.title ? `${section.label}: ${section.title}` : section.label,
                  from: section.from,
                  to: section.to,
                })}
                {section.rule.mode === "choose" ? ` · ${t("outlineChoose", { pick: section.rule.pick, total: section.to - section.from + 1 })}` : ` · ${t("outlineAll")}`}
              </li>
            )),
          )}
        </ol>
      ) : (
        <p className={styles.hint}>{t("noStructure")}</p>
      )}
      <ExamPaperStructureForm
        paperId={paperId}
        initial={initialValues(structure, data)}
        readOnly={!canModify || !canPublish}
        canEditSource={canModify}
        hasSelectionRule={hasSelectionRule}
      />
    </section>
  );
}
