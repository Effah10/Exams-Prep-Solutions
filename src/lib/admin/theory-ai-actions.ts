"use server";

import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import { mapTheoryAiError, type TheoryAiError, type TheoryAiRun } from "@/lib/admin/theory-ai-marking";
import { runTheoryAiSuggestion } from "@/lib/ai/theory-assessment/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RunTheoryAiActionResult =
  | { ok: true; run: TheoryAiRun }
  | { ok: false; error: TheoryAiError; pendingRun?: TheoryAiRun };
export type AcceptTheoryAiResult =
  | { ok: true; revision: number; marks: Record<string, number> }
  | { ok: false; error: TheoryAiError };
export type DismissTheoryAiResult = { ok: true } | { ok: false; error: TheoryAiError };

const runInput = z.object({ attemptId: z.string().uuid(), attemptQuestionId: z.string().uuid() });
const acceptInput = z.object({ runId: z.string().uuid(), revision: z.number().int().min(0) });
const dismissInput = z.object({ runId: z.string().uuid() });

export async function runTheoryAiSuggestionAction(input: z.input<typeof runInput>): Promise<RunTheoryAiActionResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = runInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "not_found" };
  try {
    return await runTheoryAiSuggestion(parsed.data.attemptId, parsed.data.attemptQuestionId);
  } catch (error) {
    console.error("[theory-ai] action", error instanceof Error ? error.message : "failed");
    return { ok: false, error: "unavailable" };
  }
}

export async function acceptTheoryAiSuggestionAction(input: z.input<typeof acceptInput>): Promise<AcceptTheoryAiResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = acceptInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "not_found" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_accept_theory_ai_suggestion", {
    p_run_id: parsed.data.runId,
    p_expected_revision: parsed.data.revision,
  });
  if (error) return { ok: false, error: mapTheoryAiError(error.message, error.code) };
  const row = (data ?? {}) as { revision?: unknown; marks?: unknown };
  const marks = row.marks && typeof row.marks === "object" ? (row.marks as Record<string, unknown>) : {};
  return {
    ok: true,
    revision: Number(row.revision) || 0,
    marks: Object.fromEntries(Object.entries(marks).flatMap(([key, value]) => (Number.isFinite(Number(value)) ? [[key, Number(value)]] : []))),
  };
}

export async function authoriseTheorySuggestionRetryAction(input: z.input<typeof dismissInput>): Promise<DismissTheoryAiResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = dismissInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "not_found" };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_authorise_theory_suggestion_retry", { p_run_id: parsed.data.runId });
  return error ? { ok: false, error: mapTheoryAiError(error.message, error.code) } : { ok: true };
}

export async function dismissTheoryAiSuggestionAction(input: z.input<typeof dismissInput>): Promise<DismissTheoryAiResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = dismissInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "not_found" };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_dismiss_theory_ai_suggestion", { p_run_id: parsed.data.runId });
  return error ? { ok: false, error: mapTheoryAiError(error.message, error.code) } : { ok: true };
}
