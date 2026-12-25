"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { isUuid } from "@/lib/content/question-rules";
import { proposeStemRepair, stemOnlyRepeatsParts } from "@/lib/content/theory-stem-repair";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAuditIssue = { code: string; partKey?: string };

export type TheoryAuditRow = {
  questionId: string;
  paperId: string;
  paperTitle: string | null;
  paperStatus: string;
  subject: string;
  year: number | null;
  sourceNumber: number | null;
  issues: TheoryAuditIssue[];
};

export type TheoryAuditError = "permission" | "notFound" | "changed" | "notDeterministic" | "failed";

export type StemRepairPreview = {
  questionId: string;
  current: string;
  next: string;
  removed: string[];
  published: boolean;
};

function parseRows(value: unknown): TheoryAuditRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const row = raw as Record<string, unknown>;
    if (typeof row.questionId !== "string" || typeof row.paperId !== "string") return [];
    const issues = Array.isArray(row.issues)
      ? row.issues.flatMap((issue) => {
          if (!issue || typeof issue !== "object") return [];
          const value = issue as Record<string, unknown>;
          return typeof value.code === "string"
            ? [{ code: value.code, ...(typeof value.partKey === "string" ? { partKey: value.partKey } : {}) }]
            : [];
        })
      : [];
    return [{
      questionId: row.questionId,
      paperId: row.paperId,
      paperTitle: typeof row.paperTitle === "string" ? row.paperTitle : null,
      paperStatus: String(row.paperStatus ?? ""),
      subject: String(row.subject ?? ""),
      year: typeof row.year === "number" ? row.year : null,
      sourceNumber: typeof row.sourceNumber === "number" ? row.sourceNumber : null,
      issues,
    }];
  });
}

/** Read-only report; nothing is changed. */
export async function loadTheoryAudit(): Promise<{ ok: true; rows: TheoryAuditRow[] } | { ok: false; error: TheoryAuditError }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ok: false, error: "permission" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_theory_structure_audit");
  if (error) return { ok: false, error: error.code === "42501" ? "permission" : "failed" };
  return { ok: true, rows: parseRows(data) };
}

async function loadQuestion(questionId: string) {
  const supabase = await createSupabaseServerClient();
  const [{ data: question }, { data: parts }, { data: papers }] = await Promise.all([
    supabase.from("questions").select("id, question_text, question_type, status").eq("id", questionId).maybeSingle(),
    supabase.from("theory_question_parts").select("source_label, prompt").eq("question_id", questionId),
    supabase.from("exam_paper_questions").select("exam_papers(status)").eq("question_id", questionId),
  ]);
  return { supabase, question, parts: parts ?? [], papers: (papers ?? []) as unknown as { exam_papers: { status?: string } | null }[] };
}

/** Before/after preview of the only repair the server accepts. Read-only. */
export async function previewStemRepairAction(
  questionId: string,
): Promise<{ ok: true; preview: StemRepairPreview | null; stemOnlyRepeats?: boolean } | { ok: false; error: TheoryAuditError }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ok: false, error: "permission" };
  if (!isUuid(questionId)) return { ok: false, error: "notFound" };
  const { question, parts, papers } = await loadQuestion(questionId);
  if (!question || question.question_type !== "theory") return { ok: false, error: "notFound" };
  const current = String(question.question_text ?? "");
  const repairParts = parts.map((part) => ({ label: part.source_label as string | null, prompt: part.prompt as string | null }));
  const proposal = proposeStemRepair(current, repairParts);
  if (!proposal) return { ok: true, preview: null, stemOnlyRepeats: stemOnlyRepeatsParts(current, repairParts) };
  return {
    ok: true,
    preview: {
      questionId,
      current,
      next: proposal.next,
      removed: proposal.removed,
      published: question.status === "published" || papers.some((row) => row.exam_papers?.status === "published"),
    },
  };
}

/**
 * Applies a previewed repair. The server re-checks the stored text, the paragraph rule and
 * permissions; attempt snapshots, parts and marking data are untouched.
 */
export async function applyStemRepairAction(
  questionId: string,
  expectedText: string,
  nextText: string,
): Promise<{ ok: true; version: number } | { ok: false; error: TheoryAuditError }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ok: false, error: "permission" };
  if (!isUuid(questionId) || typeof expectedText !== "string" || typeof nextText !== "string") return { ok: false, error: "notFound" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_apply_theory_stem_repair", {
    p_question_id: questionId,
    p_expected_text: expectedText,
    p_new_text: nextText,
  });
  if (error) {
    const message = error.message ?? "";
    if (error.code === "42501") return { ok: false, error: "permission" };
    if (message.includes("THEORY_REPAIR_QUESTION_CHANGED")) return { ok: false, error: "changed" };
    if (message.includes("THEORY_REPAIR_NOT_DETERMINISTIC") || message.includes("THEORY_REPAIR_NO_PARTS")) {
      return { ok: false, error: "notDeterministic" };
    }
    if (message.includes("QUESTION_NOT_FOUND")) return { ok: false, error: "notFound" };
    return { ok: false, error: "failed" };
  }
  revalidatePath(`${adminRoutes.questions}/theory-audit`);
  revalidatePath(`${adminRoutes.questions}/${questionId}`);
  const version = Number((data as { version?: unknown } | null)?.version);
  return { ok: true, version: Number.isFinite(version) ? version : 0 };
}
