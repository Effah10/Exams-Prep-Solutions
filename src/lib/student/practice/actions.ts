"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  studentPracticeAttemptHref,
  studentPracticeResultsHref,
} from "@/lib/student/practice/links";
import type {
  PracticeAvailability,
  PracticeFeedback,
  PracticeSelectionSnapshot,
  PracticeSessionPayload,
} from "@/lib/student/practice/types";
import { mapRpcError, parseCheckResult, parsePracticeSession } from "@/lib/student/practice/rpc-parse";
import { loadPracticeAvailability } from "@/lib/student/practice/queries";

export type PracticeActionResult =
  | { status: "ok"; data: PracticeSessionPayload; href?: string }
  | { status: "error"; code: string; message?: string };

export async function startObjectivePracticeAction(input: {
  subjectId: string;
  topicId: string | null;
  requestedCount: number;
  clientRequestId: string;
}): Promise<PracticeActionResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_start_objective_practice", {
      p_subject_id: input.subjectId,
      p_topic_id: input.topicId,
      p_requested_count: input.requestedCount,
      p_client_request_id: input.clientRequestId,
    });
    if (error) {
      return { status: "error", code: mapRpcError(error.message) };
    }
    const session = parsePracticeSession(data);
    revalidatePath("/student/dashboard");
    return {
      status: "ok",
      data: session,
      href: studentPracticeAttemptHref(session.attemptId),
    };
  } catch {
    return { status: "error", code: "start_failed" };
  }
}

export type CheckAnswerResult =
  | {
      status: "ok";
      selection: PracticeSelectionSnapshot;
      feedback: PracticeFeedback;
      checkedAt: string | null;
      alreadyChecked: boolean;
    }
  | { status: "error"; code: string };

/** Marks one answer on the server (migration 019). The response is the only place feedback comes from. */
export async function checkObjectiveAnswerAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionId: string;
}): Promise<CheckAnswerResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_check_objective_answer", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected_option_id: input.selectedOptionId,
    });
    if (error) {
      const missing = error.code === "PGRST202" || /student_check_objective_answer/.test(error.message ?? "");
      return { status: "error", code: missing ? "check_unavailable" : mapRpcError(error.message) };
    }
    const result = parseCheckResult(data);
    if (!result.feedback) {
      return { status: "error", code: "check_failed" };
    }
    return {
      status: "ok",
      selection: result.selection,
      feedback: result.feedback,
      checkedAt: result.checkedAt,
      alreadyChecked: result.alreadyChecked,
    };
  } catch {
    return { status: "error", code: "check_failed" };
  }
}

export async function practiceAvailabilityAction(input: {
  subjectId: string;
  topicId: string | null;
}): Promise<{ status: "ok"; data: PracticeAvailability } | { status: "error"; code: string }> {
  await requireStudent();
  return loadPracticeAvailability(input.subjectId, input.topicId);
}

export async function saveObjectiveAnswerAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionId: string;
  selectionRevision: number;
}): Promise<
  | {
      status: "ok";
      selection: { optionId: string; label: string; text: string } | null;
      ignoredStale: boolean;
      selectionRevision: number;
    }
  | { status: "error"; code: string }
> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_save_objective_answer", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected_option_id: input.selectedOptionId,
      p_selection_revision: input.selectionRevision,
    });
    if (error) {
      return { status: "error", code: mapRpcError(error.message) };
    }
    const row = data as Record<string, unknown>;
    const selection = row.selection as Record<string, unknown> | null;
    return {
      status: "ok",
      ignoredStale: Boolean(row.ignoredStale),
      selectionRevision: Number(row.selectionRevision) || 0,
      selection: selection
        ? {
            optionId: String(selection.optionId ?? ""),
            label: String(selection.label ?? ""),
            text: String(selection.text ?? ""),
          }
        : null,
    };
  } catch {
    return { status: "error", code: "save_failed" };
  }
}

export async function clearObjectiveAnswerAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  selectionRevision: number;
}): Promise<
  | {
      status: "ok";
      selection: null;
      ignoredStale: boolean;
      selectionRevision: number;
    }
  | { status: "error"; code: string }
> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_clear_objective_answer", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selection_revision: input.selectionRevision,
    });
    if (error) {
      return { status: "error", code: mapRpcError(error.message) };
    }
    const row = data as Record<string, unknown>;
    return {
      status: "ok",
      selection: null,
      ignoredStale: Boolean(row.ignoredStale),
      selectionRevision: Number(row.selectionRevision) || 0,
    };
  } catch {
    return { status: "error", code: "save_failed" };
  }
}

export async function submitObjectivePracticeAction(input: {
  attemptId: string;
}): Promise<PracticeActionResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_submit_objective_practice", {
      p_attempt_id: input.attemptId,
    });
    if (error) {
      return { status: "error", code: mapRpcError(error.message) };
    }
    const session = parsePracticeSession(data);
    revalidatePath("/student/dashboard");
    revalidatePath(studentPracticeAttemptHref(input.attemptId));
    revalidatePath(studentPracticeResultsHref(input.attemptId));
    return {
      status: "ok",
      data: session,
      href: studentPracticeResultsHref(session.attemptId),
    };
  } catch {
    return { status: "error", code: "submit_failed" };
  }
}
