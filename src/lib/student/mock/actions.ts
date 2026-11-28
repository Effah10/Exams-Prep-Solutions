"use server";
import { revalidatePath } from "next/cache";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapRpcError } from "../practice/rpc-parse";
import { parseAnyMockSession } from "./parse";
import { mockAttemptHref, mockResultsHref } from "./links";
import type { MockDifficulty, MockFeedbackMode, MockQuestionType, MockTimingMode } from "./types";

export async function startMockAction(input: {
  subjectId: string;
  questionCount: number;
  difficulty: MockDifficulty;
  feedbackMode: MockFeedbackMode;
  questionType: MockQuestionType;
  timingMode: MockTimingMode;
  durationMinutes: number | null;
  clientRequestId: string;
}) {
  await requireStudent();
  const untimed = input.timingMode === "untimed";
  const durationMinutes = input.timingMode === "custom" ? input.durationMinutes : null;
  try {
    const { subjectAllowsNewAttempt } = await import("@/lib/student/subject-launch-guard");
    const gate = await subjectAllowsNewAttempt(input.subjectId);
    if (!gate.ok) {
      return { status: "error" as const, code: gate.code === "coming_soon" ? "forbidden" : "pool_empty" };
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_start_mock", {
      p_subject_id: input.subjectId,
      p_question_count: input.questionCount,
      p_difficulty: input.difficulty,
      p_feedback_mode: input.feedbackMode,
      p_untimed: untimed,
      p_duration_minutes: durationMinutes,
      p_client_request_id: input.clientRequestId,
      p_question_type: input.questionType,
      p_timing_mode: input.timingMode,
    });
    if (error) {
      const code = mapRpcError(error.message);
      if (code === "pool_changed" || code === "capture_mismatch") {
        return { status: "insufficient" as const, availableCount: 0, alternatives: {} as Record<string, number> };
      }
      return { status: "error" as const, code };
    }
    const row = data as Record<string, unknown>;
    if (row.ok !== true) {
      return {
        status: "insufficient" as const,
        availableCount: Number(row.availableCount) || 0,
        alternatives: row.alternatives as Record<string, number>,
      };
    }
    const session = parseAnyMockSession(row.session);
    revalidatePath("/student/dashboard");
    return { status: "ok" as const, href: mockAttemptHref(session.attemptId) };
  } catch {
    return { status: "error" as const, code: "start_failed" };
  }
}

export async function submitMockAction(attemptId: string) {
  const { profile } = await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_mock_submit", { p_attempt_id: attemptId });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const session = parseAnyMockSession(data);
    if (session.delivery === "theory") {
      try {
        const { scheduleTheoryAutoForStudentAttempt } = await import("../past-papers/schedule-theory-auto");
        await scheduleTheoryAutoForStudentAttempt(profile.id, attemptId);
      } catch {
        /* Cron remains the fallback. */
      }
    }
    revalidatePath("/student/dashboard");
    revalidatePath(mockAttemptHref(attemptId));
    return { status: "ok" as const, data: session, href: mockResultsHref(attemptId) };
  } catch {
    return { status: "error" as const, code: "submit_failed" };
  }
}
