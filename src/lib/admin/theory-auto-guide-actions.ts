"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import { parseTheoryAutoGuide, type TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { adminRoutes } from "@/lib/constants/routes";
import { validateAutoGuide } from "@/lib/ai/theory-assessment/auto-guide";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAutoGuideError = "stale" | "invalid" | "forbidden" | "unsupported" | "unavailable" | "not_found";
export type TheoryAutoGuideResult =
  | { ok: true; guideRevision: string; questionRevision: string; markingMode?: string }
  | { ok: false; error: TheoryAutoGuideError };

export type TheoryAutoBulkItem = {
  questionId?: string;
  attemptQuestionId?: string;
  ok: boolean;
  skipped: boolean;
  reason?: string;
  revision?: string;
  jobId?: string;
  markingMode?: string;
};

export type TheoryAutoBulkResult =
  | { ok: true; results: TheoryAutoBulkItem[] }
  | { ok: false; error: TheoryAutoGuideError };

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const approveInput = z.object({
  questionId: z.string().uuid(),
  maximum: z.number().positive(),
  partialCreditRules: z.string().trim().max(2000),
  units: z.string().trim().max(80).nullable(),
  roundingRule: z.string().trim().max(200).nullable(),
  expectedQuestionRevision: revision,
  expectedGuideRevision: revision.nullable(),
  criteria: z.array(z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/),
    partKey: z.string().max(80),
    text: z.string().trim().min(1).max(2000),
    marks: z.number().positive(),
    alternatives: z.array(z.string().trim().min(1).max(500)).max(20),
  })).min(1).max(40),
});

const enableFromBankInput = z.object({
  questionId: z.string().uuid(),
  expectedQuestionRevision: revision,
  customPartialCreditRules: z.string().trim().max(2000).nullable().optional(),
  units: z.string().trim().max(80).nullable().optional(),
  roundingRule: z.string().trim().max(200).nullable().optional(),
});

function mapError(error: { message?: string; code?: string }): TheoryAutoGuideError {
  const message = error.message ?? "";
  if (message.includes("AUTO_MARK_STALE")) return "stale";
  if (message.includes("AUTO_MARK_FORBIDDEN") || error.code === "42501") return "forbidden";
  if (message.includes("AUTO_MARK_UNSUPPORTED")) return "unsupported";
  if (message.includes("AUTO_MARK_NOT_FOUND") || error.code === "P0002" || error.code === "PGRST202") return message.includes("AUTO_MARK_NOT_FOUND") ? "not_found" : "unavailable";
  if (message.includes("AUTO_MARK_GUIDE_INVALID")) return "invalid";
  return "unavailable";
}

function parseBulkResults(data: unknown): TheoryAutoBulkItem[] {
  const row = data && typeof data === "object" ? (data as { results?: unknown }) : null;
  if (!row || !Array.isArray(row.results)) return [];
  return row.results.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    return [{
      questionId: typeof entry.questionId === "string" ? entry.questionId : undefined,
      attemptQuestionId: typeof entry.attemptQuestionId === "string" ? entry.attemptQuestionId : undefined,
      ok: entry.ok === true,
      skipped: entry.skipped === true,
      reason: typeof entry.reason === "string" ? entry.reason : undefined,
      revision: typeof entry.revision === "string" ? entry.revision : undefined,
      jobId: typeof entry.jobId === "string" ? entry.jobId : undefined,
      markingMode: typeof entry.markingMode === "string" ? entry.markingMode : undefined,
    }];
  });
}

export async function loadTheoryAutoGuideAction(questionId: string): Promise<{ ok: true; guide: TheoryAutoGuideView } | { ok: false; error: TheoryAutoGuideError }> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.string().uuid().safeParse(questionId).success) return { ok: false, error: "not_found" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_read_theory_auto_guide", { p_question_id: questionId });
  if (error) return { ok: false, error: mapError(error) };
  const guide = parseTheoryAutoGuide(data);
  return guide ? { ok: true, guide } : { ok: false, error: "unavailable" };
}

export async function loadTheoryAutoGuides(attemptId: string): Promise<Record<string, TheoryAutoGuideView> | null> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok || !z.string().uuid().safeParse(attemptId).success) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_theory_auto_guides", { p_attempt_id: attemptId });
    if (error || !Array.isArray(data)) return null;
    return Object.fromEntries(data.flatMap((item) => {
      const guide = parseTheoryAutoGuide(item);
      return guide?.attemptQuestionId ? [[guide.attemptQuestionId, guide]] : [];
    }));
  } catch {
    return null;
  }
}

export async function approveTheoryAutoGuideAction(input: z.input<typeof approveInput>): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = approveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const checked = validateAutoGuide({ answerKind: "typed", markingMode: "criteria", ...parsed.data });
  if (!checked.ok) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_approve_theory_auto_guide", {
    p_question_id: parsed.data.questionId,
    p_answer_kind: "typed",
    p_maximum: parsed.data.maximum,
    p_criteria: parsed.data.criteria,
    p_partial_credit_rules: parsed.data.partialCreditRules || null,
    p_units: parsed.data.units,
    p_rounding_rule: parsed.data.roundingRule,
    p_expected_question_revision: parsed.data.expectedQuestionRevision,
    p_expected_guide_revision: parsed.data.expectedGuideRevision,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown; questionRevision?: unknown };
  if (typeof row.revision !== "string" || typeof row.questionRevision !== "string") return { ok: false, error: "unavailable" };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${parsed.data.questionId}`);
  return { ok: true, guideRevision: row.revision, questionRevision: row.questionRevision, markingMode: "criteria" };
}

export async function enableTheoryAutoFromBankAction(input: z.input<typeof enableFromBankInput>): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = enableFromBankInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enable_theory_auto_from_bank", {
    p_question_id: parsed.data.questionId,
    p_expected_question_revision: parsed.data.expectedQuestionRevision,
    p_custom_partial_credit_rules: parsed.data.customPartialCreditRules ?? null,
    p_units: parsed.data.units ?? null,
    p_rounding_rule: parsed.data.roundingRule ?? null,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown; questionRevision?: unknown; markingMode?: unknown };
  if (typeof row.revision !== "string" || typeof row.questionRevision !== "string") return { ok: false, error: "unavailable" };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${parsed.data.questionId}`);
  return {
    ok: true,
    guideRevision: row.revision,
    questionRevision: row.questionRevision,
    markingMode: typeof row.markingMode === "string" ? row.markingMode : undefined,
  };
}

export async function enableTheoryAutoFromBankBulkAction(input: {
  questionIds: string[];
  customPartialCreditRules?: string | null;
  units?: string | null;
  roundingRule?: string | null;
}): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(input.questionIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enable_theory_auto_from_bank_bulk", {
    p_question_ids: ids.data,
    p_custom_partial_credit_rules: input.customPartialCreditRules ?? null,
    p_units: input.units ?? null,
    p_rounding_rule: input.roundingRule ?? null,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export async function enqueueTheoryAutoBulkAction(attemptQuestionIds: string[]): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(200).safeParse(attemptQuestionIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enqueue_theory_auto_bulk", {
    p_attempt_question_ids: ids.data,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export async function enqueueTheoryAutoBulkAttemptsAction(attemptIds: string[]): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(attemptIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enqueue_theory_auto_bulk_attempts", {
    p_attempt_ids: ids.data,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export async function disableTheoryAutoGuideAction(questionId: string, expectedGuideRevision: string): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.string().uuid().safeParse(questionId).success || !revision.safeParse(expectedGuideRevision).success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_disable_theory_auto_guide", {
    p_question_id: questionId,
    p_expected_guide_revision: expectedGuideRevision,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${questionId}`);
  return { ok: true, guideRevision: typeof row.revision === "string" ? row.revision : expectedGuideRevision, questionRevision: "" };
}
