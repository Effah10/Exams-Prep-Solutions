"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  englishPaper2Structure,
  examStructureIssues,
  mathsPaper2Structure,
  type ExamStructure,
  type SectionRow,
} from "@/lib/content/exam-structure";
import { proposeSelectionRules, recoverImportedInstructions, type SectionInstructionInput } from "@/lib/import/exam-instructions";
import { isUuid } from "@/lib/content/question-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RecoveredImportInstructions = {
  instructions: string;
  durationMinutes: number | null;
  paperNumber: string | null;
  sections: SectionInstructionInput[];
};

async function readStoredInstructions(batchId: string): Promise<(RecoveredImportInstructions & { planSections: { ordinal: number; detected: unknown }[]; questionNumbers: number[] }) | { error: "permission" | "notFound" | "invalid" }> {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { error: "permission" };
  const supabase = await createSupabaseServerClient();
  const { data: batch } = await supabase
    .from("import_batches")
    .select("id, storage_path, summary, source_kind")
    .eq("id", batchId)
    .maybeSingle();
  if (!batch?.storage_path) return { error: "notFound" };
  if (batch.source_kind && batch.source_kind !== "docx") return { error: "invalid" };
  const { downloadImportSource } = await import("@/lib/import/import-storage");
  const { extractPaperDocx } = await import("@/lib/import/docx");
  const { buildPaperImportPlan, paperHasTheorySection } = await import("@/lib/import/theory-stage");
  const bytes = await downloadImportSource(String(batch.storage_path));
  const summary = batch.summary && typeof batch.summary === "object" ? batch.summary as { declaredContentKind?: string; contentKind?: string } : {};
  const declared = summary.declaredContentKind === "theory" || summary.contentKind === "theory" ? "theory" as const : undefined;
  const paper = extractPaperDocx(bytes, { declaredKind: declared });
  if (paper.status !== "ok" || !paperHasTheorySection(paper.result)) return { error: "invalid" };
  const plan = buildPaperImportPlan(paper.result);
  const theory = plan.sections.find((section) => section.kind === "theory");
  const instructions = recoverImportedInstructions(
    theory?.detected.instructions ?? null,
    theory?.detected.sharedPrompts ?? [],
  );
  const sections = (theory?.detected.sectionPrompts ?? []).map((part) => ({
    label: part.label.replace(/^SECTION\s+/i, ""),
    title: part.title,
    prompts: part.prompts,
    questionNumbers: plan.theoryItems
      .filter((item) => item.sectionOrdinal === theory?.ordinal && item.extracted.section?.toUpperCase().includes(`SECTION ${part.label}`))
      .map((item) => item.sourceNumber)
      .filter((value): value is number => value != null),
  }));
  return {
    instructions,
    durationMinutes: theory?.detected.durationMinutes ?? null,
    paperNumber: theory?.detected.paperNumber ?? null,
    sections,
    questionNumbers: plan.theoryItems.map((item) => item.sourceNumber).filter((value): value is number => value != null),
    planSections: plan.sections.map((section) => ({ ordinal: section.ordinal, detected: section.detected })),
  };
}

export async function previewImportInstructionRecoveryAction(batchId: string) {
  if (!batchId) return { error: "invalid" as const };
  const recovered = await readStoredInstructions(batchId);
  if ("error" in recovered) return recovered;
  const preview = {
    instructions: recovered.instructions,
    durationMinutes: recovered.durationMinutes,
    paperNumber: recovered.paperNumber,
    sections: recovered.sections,
  };
  return { ok: true as const, preview };
}

/** Instructions and sections read from the stored document. Nothing is saved: the administrator reviews them first. */
export async function readPaperSectionsAction(batchId: string): Promise<{ ok: true; instructions: string; durationMinutes: number | null; rows: SectionRow[]; confident: boolean } | { ok: false }> {
  if (!isUuid(batchId)) return { ok: false };
  const recovered = await readStoredInstructions(batchId).catch(() => null);
  if (!recovered || "error" in recovered) return { ok: false };
  const lines = recovered.instructions.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const sections = recovered.sections.length || !recovered.questionNumbers.length
    ? recovered.sections
    : [{ label: "A", title: null, prompts: lines, questionNumbers: recovered.questionNumbers }];
  const proposal = proposeSelectionRules(lines, sections);
  return {
    ok: true,
    instructions: recovered.instructions,
    durationMinutes: recovered.durationMinutes,
    confident: proposal.confident,
    rows: proposal.sections.filter((section) => section.from > 0).map((section) => ({
      key: "",
      label: `Section ${section.label}`,
      instructions: recovered.sections.length ? section.instruction ?? "" : "",
      from: section.from,
      to: section.to,
      pick: section.mode === "choose" ? section.pick : null,
      questionMarks: null,
    })),
  };
}

export async function applyImportInstructionRecoveryAction(batchId: string) {
  const write = await requireAdminPermission("content.draftWrite");
  if (!write.ok) return { error: "permission" as const };
  const recovered = await readStoredInstructions(batchId);
  if ("error" in recovered) return recovered;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_recover_import_instructions", {
    p_batch_id: batchId,
    p_sections: recovered.planSections,
    p_instructions: recovered.instructions || null,
  });
  if (error) {
    console.error("[import-instruction-recovery]", error.code ?? "unknown");
    return { error: "saveFailed" as const };
  }
  revalidatePath(`${adminRoutes.questions}/import/${batchId}`);
  const preview = {
    instructions: recovered.instructions,
    durationMinutes: recovered.durationMinutes,
    paperNumber: recovered.paperNumber,
    sections: recovered.sections,
  };
  return { ok: true as const, preview };
}

function structureFromProposal(
  proposal: ReturnType<typeof proposeSelectionRules>,
  instructions: string,
  expectedQuestionCount: number | null,
): ExamStructure {
  const labels = proposal.sections.map((section) => section.label);
  const english = labels.includes("A") && labels.includes("B") && labels.includes("C")
    && proposal.sections.find((section) => section.label === "A")?.mode === "choose"
    && proposal.sections.filter((section) => section.label === "B" || section.label === "C").every((section) => section.mode === "all");
  const maths = labels.includes("A") && labels.includes("B")
    && proposal.sections.find((section) => section.label === "A")?.mode === "all"
    && proposal.sections.find((section) => section.label === "B")?.mode === "choose";
  const essays = proposal.sections.find((section) => section.label === "A");
  const base = english && essays
    ? englishPaper2Structure({ essays: essays.to - essays.from + 1, essayPick: essays.pick ?? 1 })
    : maths
      ? mathsPaper2Structure({
          sectionA: (proposal.sections.find((section) => section.label === "A")?.to ?? 1) - (proposal.sections.find((section) => section.label === "A")?.from ?? 1) + 1,
          sectionB: (proposal.sections.find((section) => section.label === "B")?.to ?? 1) - (proposal.sections.find((section) => section.label === "B")?.from ?? 1) + 1,
          sectionBPick: proposal.sections.find((section) => section.label === "B")?.pick ?? 1,
        })
      : null;
  const structure: ExamStructure = base ?? {
    version: 1,
    profile: "imported_sections",
    totalQuestions: expectedQuestionCount ?? undefined,
    parts: [{
      key: "P",
      label: "Paper",
      sections: proposal.sections.map((section) => ({
        key: section.label,
        label: `Section ${section.label}`,
        title: section.title ?? undefined,
        from: section.from,
        to: section.to,
        kind: section.title && /essay/i.test(section.title) ? "essay" : section.title && /comprehension/i.test(section.title) ? "comprehension" : section.title && /summary/i.test(section.title) ? "summary" : "theory",
        rule: section.mode === "choose" ? { mode: "choose", pick: section.pick ?? 1 } : { mode: "all" },
      })),
    }],
  };
  structure.instructions = instructions.slice(0, 4000);
  structure.totalQuestions = expectedQuestionCount ?? structure.totalQuestions;
  for (const part of structure.parts) {
    for (const section of part.sections) {
      const proposed = proposal.sections.find((item) => item.label === section.key || item.label === section.label.replace(/^Section\s+/i, ""));
      if (proposed?.instruction) section.instructions = proposed.instruction;
      if (proposed) {
        section.from = proposed.from;
        section.to = proposed.to;
        section.rule = proposed.mode === "choose" ? { mode: "choose", pick: proposed.pick ?? 1 } : { mode: "all" };
      }
    }
  }
  return structure;
}

export async function confirmImportPaperSetupAction(input: {
  paperId: string;
  batchId: string;
  instructions: string;
  durationMinutes: number | null;
  expectedQuestionCount: number | null;
  sections: SectionInstructionInput[];
  replace: boolean;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  const proposal = proposeSelectionRules(
    input.instructions.split(/\n+/).map((line) => line.trim()).filter(Boolean),
    input.sections,
  );
  if (!proposal.confident) return { error: "needsAdmin" as const, proposal };
  const structure = structureFromProposal(proposal, input.instructions, input.expectedQuestionCount);
  if (examStructureIssues(structure).length) return { error: "invalid" as const };
  const supabase = await createSupabaseServerClient();
  const { data: paper } = await supabase
    .from("exam_papers")
    .select("status, question_selection_rule")
    .eq("id", input.paperId)
    .maybeSingle();
  if (!paper || paper.status !== "draft") return { error: "saveFailed" as const };
  const { error } = await supabase.rpc("admin_confirm_import_paper_setup", {
    p_paper_id: input.paperId,
    p_instructions: input.instructions,
    p_duration_minutes: input.durationMinutes,
    p_expected_question_count: input.expectedQuestionCount,
    p_structure: structure,
    p_replace: input.replace,
  });
  if (error) {
    console.error("[import-setup]", error.code ?? "unknown");
    return { error: error.message?.includes("IMPORT_SETUP_REPLACE_REQUIRED") ? "needsReplace" as const : "saveFailed" as const };
  }
  if (!paper.question_selection_rule || input.replace) {
    const { count } = await supabase.from("exam_paper_questions").select("question_id", { count: "exact", head: true }).eq("paper_id", input.paperId);
    if ((count ?? 0) > 0) {
      const applied = await supabase.rpc("admin_apply_exam_structure_selection", { p_paper_id: input.paperId });
      if (applied.error) console.error("[import-setup] selection", applied.error.code ?? "unknown");
    }
  }
  revalidatePath(`${adminRoutes.questions}/import/${input.batchId}`);
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return { ok: true as const, proposal };
}
