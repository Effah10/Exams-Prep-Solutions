import "server-only";

import { z } from "zod";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ScheduleTheoryAutoResult =
  | { ok: true; scheduled: boolean; reason?: "not_theory" | "worker_off" | "no_claim" }
  | { ok: false; error: "forbidden" | "not_found" | "not_submitted" | "invalid" };

/**
 * Student-owned kick after theory submit. Checks ownership and submitted status,
 * then reuses the shared worker claims/dispatch/cap/idempotency. Not the admin action.
 * Does not read theory_auto_jobs with the student role (table is service-only).
 */
export async function scheduleTheoryAutoForStudentAttempt(
  studentId: string,
  attemptId: string,
): Promise<ScheduleTheoryAutoResult> {
  if (!z.string().uuid().safeParse(studentId).success || !z.string().uuid().safeParse(attemptId).success) {
    return { ok: false, error: "invalid" };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("exam_attempts")
    .select("id, student_id, status, learning_mode, practice_setup")
    .eq("id", attemptId)
    .maybeSingle();

  if (error || !data) return { ok: false, error: "not_found" };
  if (data.student_id !== studentId) return { ok: false, error: "forbidden" };
  if (data.learning_mode !== "past_paper" && data.learning_mode !== "mock") {
    return { ok: false, error: "forbidden" };
  }
  if (data.status !== "submitted" && data.status !== "auto_submitted") {
    return { ok: false, error: "not_submitted" };
  }

  const setup = data.practice_setup && typeof data.practice_setup === "object"
    ? (data.practice_setup as Record<string, unknown>)
    : null;
  if (setup?.questionType !== "theory") {
    return { ok: true, scheduled: false, reason: "not_theory" };
  }

  const { runTheoryAutoWorker } = await import("@/lib/ai/theory-assessment/auto-server");
  const workerId = `student-submit-${studentId.replace(/-/g, "").slice(0, 12)}`;
  const result = await runTheoryAutoWorker(workerId);
  if (result.enabled === false) {
    return { ok: true, scheduled: false, reason: "worker_off" };
  }
  if (result.claimed < 1 && result.providerCalls < 1) {
    return { ok: true, scheduled: false, reason: "no_claim" };
  }
  return { ok: true, scheduled: true };
}
