import "server-only";

import { revalidatePath } from "next/cache";

import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { mockResultsHref } from "@/lib/student/mock/links";
import { parseMockSession } from "@/lib/student/mock/parse";
import { pastPaperAttemptHref, pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { parsePastPaperSession } from "@/lib/student/past-papers/parse";
import type {
  ObjectiveAnswerClosed,
  ObjectiveAnswerKind,
  ObjectiveAnswerRequest,
  ObjectiveCheckResponse,
  ObjectiveSaveResponse,
} from "@/lib/student/practice/objective-answer-request";
import { mapRpcError, parseCheckResult, parseSelection } from "@/lib/student/practice/rpc-parse";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const SAVE_RPC: Record<ObjectiveAnswerKind, string> = {
  past_paper: "student_learning_save_answer",
  mock: "student_mock_save_answer",
  learn: "student_save_objective_answer",
};

const CHECK_RPC: Record<Exclude<ObjectiveAnswerKind, "past_paper">, string> = {
  mock: "student_mock_check_answer",
  learn: "student_check_objective_answer",
};

/** The database closed the attempt (its deadline passed) instead of accepting the answer. */
function closedResponse(kind: ObjectiveAnswerKind, attemptId: string, row: Record<string, unknown>): ObjectiveAnswerClosed | null {
  if (row.closed !== true) return null;
  const reason = String(row.reason ?? "closed");
  if (kind === "past_paper") {
    revalidatePath("/student/dashboard");
    revalidatePath(pastPaperAttemptHref(attemptId));
    return { status: "closed", reason, data: parsePastPaperSession(row.session), href: pastPaperResultsHref(attemptId) };
  }
  if (kind === "mock") {
    return { status: "closed", reason, data: parseMockSession(row.session), href: mockResultsHref(attemptId) };
  }
  // Learn attempts are not deadline-closed through this endpoint.
  return null;
}

/** Stores one editable selection. Access, ownership, deadline and revision ordering are enforced by the RPC. */
export async function saveObjectiveAnswer(supabase: ServerClient, input: ObjectiveAnswerRequest): Promise<ObjectiveSaveResponse> {
  const revision = input.selectionRevision ?? 0;
  try {
    const { data, error } = await supabase.rpc(SAVE_RPC[input.kind], {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected_option_id: input.selectedOptionId,
      p_selection_revision: revision,
    });
    if (error) return { status: "error", code: mapRpcError(error.message) };
    const row = (data ?? {}) as Record<string, unknown>;
    const closed = closedResponse(input.kind, input.attemptId, row);
    if (closed) return closed;
    if (row.closed === true) return { status: "error", code: "attempt_closed" };
    return {
      status: "ok",
      selection: parseSelection(row.selection),
      selectionRevision: Number(row.selectionRevision) || revision,
      ignoredStale: row.ignoredStale === true,
    };
  } catch {
    return { status: "error", code: "save_failed" };
  }
}

/** Marks one answer. Feedback only ever comes from this server response, and the RPC locks the answer once checked. */
export async function checkObjectiveAnswer(supabase: ServerClient, input: ObjectiveAnswerRequest): Promise<ObjectiveCheckResponse> {
  if (input.kind === "past_paper") return { status: "error", code: "bad_request" };
  try {
    const rpc = CHECK_RPC[input.kind];
    const { data, error } = await supabase.rpc(rpc, {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected_option_id: input.selectedOptionId,
    });
    if (error) {
      const missing = input.kind === "learn" && (error.code === "PGRST202" || (error.message ?? "").includes(rpc));
      return { status: "error", code: missing ? "check_unavailable" : mapRpcError(error.message) };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const closed = closedResponse(input.kind, input.attemptId, row);
    if (closed) return closed;
    if (row.closed === true) return { status: "error", code: "attempt_closed" };
    const result = parseCheckResult(row);
    if (!result.feedback) return { status: "error", code: "check_failed" };
    return { status: "ok", selection: result.selection, feedback: result.feedback, checkedAt: result.checkedAt, alreadyChecked: result.alreadyChecked };
  } catch {
    return { status: "error", code: "check_failed" };
  }
}
