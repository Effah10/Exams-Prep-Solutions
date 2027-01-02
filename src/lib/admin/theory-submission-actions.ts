"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import { SUBMISSION_PAGE_SIZE, parseSubmissionQueue, type SubmissionFilters, type SubmissionQueue } from "@/lib/admin/theory-submissions";
import { runTheoryAutoWorker } from "@/lib/ai/theory-assessment/auto-server";
import { adminRoutes } from "@/lib/constants/routes";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SubmissionActionError = "forbidden" | "busy" | "incomplete" | "held" | "teacher_draft" | "finalised_by_teacher" | "already_marked" | "already_processing" | "not_eligible" | "failed";
export type SubmissionActionResult = { ok: true } | { ok: false; error: SubmissionActionError };

const CODES: readonly string[] = ["busy", "incomplete", "held", "teacher_draft", "finalised_by_teacher", "already_marked", "already_processing", "not_eligible"];

function refused(code: unknown, message?: string): { ok: false; error: SubmissionActionError } {
  if (CODES.includes(String(code))) return { ok: false, error: code as SubmissionActionError };
  if (message?.includes("FORBIDDEN")) return { ok: false, error: "forbidden" };
  if (message?.includes("INCOMPLETE")) return { ok: false, error: "incomplete" };
  return { ok: false, error: message?.includes("lock timeout") ? "busy" : "failed" };
}

function refresh(attemptId?: string) {
  revalidatePath(adminRoutes.theoryMarking);
  if (!attemptId) return;
  revalidatePath(`${adminRoutes.theoryMarking}/${attemptId}`);
  revalidatePath(pastPaperResultsHref(attemptId));
}

/** Marking runs after the reply, so the page can show progress straight away. */
function startWorker(attemptId: string | null) {
  after(async () => {
    try {
      await runTheoryAutoWorker("admin-request", attemptId);
    } catch {
      console.error("Theory marking could not start; the scheduled worker will retry it");
    }
  });
}

export async function loadTheorySubmissions(filters: SubmissionFilters): Promise<SubmissionQueue | null> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return null;
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_theory_ai_queue", {
    p_subject_id: filters.subject || null,
    p_paper_id: filters.paper || null,
    p_status: filters.status || null,
    p_limit: SUBMISSION_PAGE_SIZE,
    p_offset: (filters.page - 1) * SUBMISSION_PAGE_SIZE,
  });
  return error ? null : parseSubmissionQueue(data, filters.page);
}

export async function markSubmissionsWithAiAction(attemptIds: string[]): Promise<
  { ok: true; started: number; skipped: number; error: SubmissionActionError | null } | { ok: false; error: SubmissionActionError }
> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.uuid()).min(1).max(50).safeParse(attemptIds);
  if (!ids.success) return { ok: false, error: "failed" };
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_ai_mark_submissions", { p_attempt_ids: ids.data });
  if (error) return refused(null, error.message);
  const results = ((data as { results?: Array<{ ok?: boolean; code?: string }> } | null)?.results ?? []);
  const started = results.filter((item) => item.ok).length;
  const first = results.find((item) => !item.ok);
  if (started > 0) startWorker(ids.data.length === 1 ? ids.data[0] : null);
  refresh(ids.data.length === 1 ? ids.data[0] : undefined);
  return { ok: true, started, skipped: results.length - started, error: first ? refused(first.code).error : null };
}

async function changeSubmission(rpc: string, attemptId: string, extra: Record<string, string> = {}): Promise<SubmissionActionResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.uuid().safeParse(attemptId).success) return { ok: false, error: "failed" };
  const { data, error } = await (await createSupabaseServerClient()).rpc(rpc, { p_attempt_id: attemptId, ...extra });
  if (error) return refused(null, error.message);
  const body = data as { ok?: boolean; code?: string } | null;
  refresh(attemptId);
  return body?.ok ? { ok: true } : refused(body?.code);
}

/** Publishes a complete AI assessment. The database refuses incomplete or invalid marks. */
export async function releaseAiAssessmentAction(attemptId: string): Promise<SubmissionActionResult> {
  return changeSubmission("admin_release_ai_assessment", attemptId);
}

export async function withholdAiAssessmentAction(attemptId: string, reason: string): Promise<SubmissionActionResult> {
  return changeSubmission("admin_withhold_ai_assessment", attemptId, { p_reason: reason.trim().slice(0, 500) });
}

export async function remarkSubmissionAction(attemptId: string): Promise<SubmissionActionResult> {
  const result = await changeSubmission("admin_remark_withheld_submission", attemptId);
  if (result.ok) startWorker(attemptId);
  return result;
}
