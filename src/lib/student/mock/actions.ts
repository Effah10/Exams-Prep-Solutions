"use server";
import { revalidatePath } from "next/cache";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapRpcError } from "../practice/rpc-parse";
import { parseMockSession } from "./parse";
import { mockAttemptHref, mockResultsHref } from "./links";
import type { MockDifficulty, MockFeedbackMode } from "./types";

export async function startMockAction(input: { subjectId: string; questionCount: number; difficulty: MockDifficulty; feedbackMode: MockFeedbackMode; untimed: boolean; durationMinutes: number | null; clientRequestId: string }) {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_start_mock", { p_subject_id: input.subjectId, p_question_count: input.questionCount, p_difficulty: input.difficulty, p_feedback_mode: input.feedbackMode, p_untimed: input.untimed, p_duration_minutes: input.durationMinutes, p_client_request_id: input.clientRequestId });
    if (error) {
      const code = mapRpcError(error.message);
      if (code === "pool_changed" || code === "capture_mismatch") {
        return { status: "insufficient" as const, availableCount: 0, alternatives: {} as Record<string, number> };
      }
      return { status: "error" as const, code };
    }
    const row = data as Record<string, unknown>;
    if (row.ok !== true) return { status: "insufficient" as const, availableCount: Number(row.availableCount) || 0, alternatives: row.alternatives as Record<string, number> };
    const session = parseMockSession(row.session); revalidatePath("/student/dashboard");
    return { status: "ok" as const, href: mockAttemptHref(session.attemptId) };
  } catch { return { status: "error" as const, code: "start_failed" }; }
}

export async function submitMockAction(attemptId: string) {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient(); const { data, error } = await supabase.rpc("student_mock_submit", { p_attempt_id: attemptId });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    revalidatePath("/student/dashboard"); return { status: "ok" as const, data: parseMockSession(data), href: mockResultsHref(attemptId) };
  } catch { return { status: "error" as const, code: "submit_failed" }; }
}
