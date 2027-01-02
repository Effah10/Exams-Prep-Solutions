"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { parsePublication } from "@/lib/content/exam-paper-supabase";
import { isUuid } from "@/lib/content/question-rules";
import { isSafeMatch } from "@/lib/import/reconcile";
import { loadReconciliation, type Reconciliation } from "@/lib/import/reconcile-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ReconcileError =
  | "permission" | "invalid" | "conflict" | "notOnPaper" | "alreadyUsed" | "needsEditor" | "shared" | "answerConflict" | "component" | "inProgress" | "archived" | "fullExamTaken" | "saveFailed";
export type ReconcileResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: ReconcileError };

const ERRORS: [string, ReconcileError][] = [
  ["PERMISSION_DENIED", "permission"],
  ["IMPORT_CONFLICT", "conflict"],
  ["PAPER_CONFLICT", "conflict"],
  ["IMPORT_MATCH_NOT_ON_PAPER", "notOnPaper"],
  ["IMPORT_MATCH_ALREADY_USED", "alreadyUsed"],
  ["IMPORT_WORDING_NEEDS_EDITOR", "needsEditor"],
  ["IMPORT_QUESTION_SHARED", "shared"],
  ["IMPORT_ANSWER_CONFLICT", "answerConflict"],
  ["IMPORT_SECTION_PAPER_KIND", "component"],
  ["PAPER_IN_PROGRESS", "inProgress"],
  ["PAPER_ARCHIVED", "archived"],
  ["EXAM_GROUP", "fullExamTaken"],
  ["IMPORT_INVALID_PAYLOAD", "invalid"],
];

function failure(error: { code?: string; message?: string }): { ok: false; error: ReconcileError } {
  const known = ERRORS.find(([code]) => error.message?.includes(code))?.[1] ?? (error.code === "42501" ? "permission" : null);
  if (!known) console.error("[import-reconcile]", error.code ?? "unknown", error.message);
  return { ok: false, error: known ?? "saveFailed" };
}

async function client(permission: "content.view" | "content.edit" | "content.publish" = "content.edit") {
  const gate = await requireAdminPermission(permission);
  return gate.ok ? createSupabaseServerClient() : null;
}

function refresh(paperId: string) {
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(`${adminRoutes.examPapers}/${paperId}`);
  revalidatePath(adminRoutes.questionImport, "layout");
}

async function load(paperId: string): Promise<{ supabase: NonNullable<Awaited<ReturnType<typeof client>>>; data: Reconciliation } | null> {
  const supabase = await client();
  if (!supabase || !isUuid(paperId)) return null;
  const { data } = await supabase.rpc("admin_exam_paper_publication_check", { p_paper_id: paperId });
  const loaded = await loadReconciliation(supabase, paperId, parsePublication(data).importBlockers ?? []);
  return loaded ? { supabase, data: loaded } : null;
}

/** Keeps the question already on the paper for every item that says the same thing. */
export async function acceptSafeMatchesAction(paperId: string): Promise<ReconcileResult<{ count: number }>> {
  const loaded = await load(paperId);
  if (!loaded) return { ok: false, error: "permission" };
  // Compared again here: the page may be out of date, and the browser is not trusted to say what matches.
  const items = loaded.data.rows
    .filter((row) => row.match && row.reason !== "wrong_component" && isSafeMatch(row.verdict))
    .map((row) => ({ itemId: row.itemId, updatedAt: row.updatedAt, decision: "matched", questionId: row.match!.questionId, evidence: { verdict: row.verdict, similarity: row.similarity, differences: row.differences } }));
  if (!items.length) return { ok: true, count: 0 };
  const { data, error } = await loaded.supabase.rpc("admin_resolve_import_items", { p_paper_id: paperId, p_items: items });
  if (error) return failure(error);
  refresh(paperId);
  return { ok: true, count: Number(data) };
}

export async function decideImportItemAction(input: {
  paperId: string;
  itemId: string;
  updatedAt: string;
  decision: { kind: "keep"; questionId: string } | { kind: "wording"; questionId: string; questionUpdatedAt: string } | { kind: "notNeeded"; reason: string };
}): Promise<ReconcileResult> {
  const { paperId, itemId, updatedAt, decision } = input;
  if (!isUuid(paperId) || !isUuid(itemId) || ("questionId" in decision && !isUuid(decision.questionId))) return { ok: false, error: "invalid" };
  const supabase = await client();
  if (!supabase) return { ok: false, error: "permission" };
  const { error } = decision.kind === "wording"
    ? await supabase.rpc("admin_use_imported_wording", {
        p_paper_id: paperId, p_item_id: itemId, p_item_updated_at: updatedAt,
        p_question_id: decision.questionId, p_question_updated_at: decision.questionUpdatedAt,
      })
    : await supabase.rpc("admin_resolve_import_items", {
        p_paper_id: paperId,
        p_items: [decision.kind === "keep"
          ? { itemId, updatedAt, decision: "matched", questionId: decision.questionId, evidence: { chosenBy: "administrator" } }
          : { itemId, updatedAt, decision: "not_needed", reason: decision.reason.trim() }],
      });
  if (error) return failure(error);
  refresh(paperId);
  return { ok: true };
}

export async function reopenImportItemAction(paperId: string, itemId: string): Promise<ReconcileResult> {
  if (!isUuid(paperId) || !isUuid(itemId)) return { ok: false, error: "invalid" };
  const supabase = await client();
  if (!supabase) return { ok: false, error: "permission" };
  const { error } = await supabase.rpc("admin_reopen_import_item", { p_paper_id: paperId, p_item_id: itemId });
  if (error) return failure(error);
  refresh(paperId);
  return { ok: true };
}

export async function separateImportComponentAction(paperId: string, batchId: string, targetPaperId: string | null): Promise<ReconcileResult<{ paperId: string; questions: number }>> {
  if (!isUuid(paperId) || !isUuid(batchId) || (targetPaperId && !isUuid(targetPaperId))) return { ok: false, error: "invalid" };
  const supabase = await client();
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_separate_import_component", { p_paper_id: paperId, p_batch_id: batchId, p_target_paper_id: targetPaperId });
  if (error) return failure(error);
  refresh(paperId);
  const result = data as { paperId: string; questions: number };
  return { ok: true, paperId: result.paperId, questions: result.questions };
}

export async function discardImportAction(paperId: string, batchId: string, status: string, reason: string): Promise<ReconcileResult> {
  if (!isUuid(paperId) || !isUuid(batchId)) return { ok: false, error: "invalid" };
  const supabase = await client();
  if (!supabase) return { ok: false, error: "permission" };
  const { error } = await supabase.rpc("admin_discard_superseded_import", { p_paper_id: paperId, p_batch_id: batchId, p_expected_status: status, p_reason: reason.trim() });
  if (error) return failure(error);
  refresh(paperId);
  return { ok: true };
}

export type PaperUsage = {
  status: string; questions: number; publishedQuestions: number; sharedQuestions: number; attempts: number; openAttempts: number; imports: number; fullExam: boolean; fullExamTaken: boolean;
};

export async function paperUsageAction(paperId: string): Promise<ReconcileResult<{ usage: PaperUsage }>> {
  if (!isUuid(paperId)) return { ok: false, error: "invalid" };
  const supabase = await client("content.view");
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_exam_paper_usage", { p_paper_id: paperId });
  if (error) return failure(error);
  return { ok: true, usage: data as PaperUsage };
}

/** Archives this paper with its attempts and results, and opens an empty draft with the same details. */
export async function replacePaperAction(paperId: string, reason: string): Promise<ReconcileResult<{ paperId: string }>> {
  if (!isUuid(paperId)) return { ok: false, error: "invalid" };
  const supabase = await client("content.publish");
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_replace_exam_paper", { p_paper_id: paperId, p_reason: reason.trim() });
  if (error) return failure(error);
  refresh(paperId);
  return { ok: true, paperId: String(data) };
}
