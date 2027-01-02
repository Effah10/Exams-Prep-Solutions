import { getTranslations } from "next-intl/server";

import { ExamPaperSections } from "@/components/admin/content/exam-paper-sections";
import type { ExamPaperRecord } from "@/lib/content/exam-paper-rules";
import { parseExamStructure, sectionRows } from "@/lib/content/exam-structure";
import { listPaperDocuments } from "@/lib/import/reconcile-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "@/components/admin/content/exam-paper.module.css";

/** Instructions, sections and answer rules of one paper, for every subject. */
export async function ExamPaperStructurePanel({ paper, readOnly }: { paper: ExamPaperRecord; readOnly: boolean }) {
  const t = await getTranslations("admin.paperSections");
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("exam_papers")
    .select("structure, instructions, expected_question_count, question_selection_rule, question_selection_config, updated_at")
    .eq("id", paper.id)
    .maybeSingle();
  if (!data) return null;
  const documents = readOnly || paper.paperType === "objective" ? [] : await listPaperDocuments(supabase, paper.id);
  const members = paper.members.map((member) => ({ questionId: member.questionId, number: member.sourceNumber }));
  const structure = parseExamStructure(data.structure);
  return (
    <section id="paper-sections" className={styles.panel} data-testid="exam-sections-panel" aria-labelledby="paper-sections-title">
      <h2 id="paper-sections-title">{t("title")}</h2>
      <p className={styles.hint}>{t(paper.status === "published" ? "ledePublished" : "lede")}</p>
      <ExamPaperSections
        key={data.updated_at}
        paperId={paper.id}
        updatedAt={data.updated_at}
        theory={paper.paperType === "theory"}
        readOnly={readOnly}
        instructions={data.instructions ?? ""}
        rows={sectionRows({ structure, rule: data.question_selection_rule, config: data.question_selection_config, members, expectedCount: data.expected_question_count })}
        numbers={members.flatMap((member) => (member.number ? [member.number] : []))}
        documents={documents}
        confirmed={Boolean(data.question_selection_rule)}
      />
    </section>
  );
}
