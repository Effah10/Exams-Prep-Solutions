"use server";
import { revalidatePath } from "next/cache";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapRpcError } from "@/lib/student/practice/rpc-parse";
import { parseTheoryMockSession } from "@/lib/student/mock/parse";
import { mockAttemptHref, mockResultsHref } from "@/lib/student/mock/links";
import { parsePastPaperSession } from "./parse";
import { reconcileRankingQuietly } from "@/lib/student/rankings/actions";
import { pastPaperAttemptHref, pastPaperResultsHref } from "./links";
import type { AnyPastPaperSession } from "./types";
import { loadExamsCatalogue } from "./queries";

type MixedTheoryChoice = { id: string; section: string; target: number; required: boolean; selected: boolean };

export async function mixedTheorySelectionAction(attemptId: string, change?: { id: string; selected: boolean }) {
  await requireStudent();
  const supabase = await createSupabaseServerClient();
  if (change) {
    const { error } = await supabase.rpc("student_set_mixed_theory_selection", {
      p_attempt_id: attemptId,
      p_attempt_question_id: change.id,
      p_selected: change.selected,
    });
    if (error) return { error: error.message.includes("THEORY_SELECTION_LIMIT") ? "limit" : "failed" } as const;
  }
  const { data, error } = await supabase.rpc("student_mixed_theory_selection", { p_attempt_id: attemptId });
  return error ? { error: "failed" } as const : { choices: data as MixedTheoryChoice[] };
}

function parseClosedTheorySession(raw: unknown): {
  session: AnyPastPaperSession;
  attemptHref: string;
  resultsHref: string;
} {
  const row = (raw ?? {}) as Record<string, unknown>;
  if (row.learningMode === "mock") {
    const session = parseTheoryMockSession(raw);
    return {
      session,
      attemptHref: mockAttemptHref(session.attemptId),
      resultsHref: mockResultsHref(session.attemptId),
    };
  }
  const session = parsePastPaperSession(raw);
  return {
    session,
    attemptHref: pastPaperAttemptHref(session.attemptId),
    resultsHref: pastPaperResultsHref(session.attemptId),
  };
}

export async function startExamSittingAction(input: {
  groupId: string;
  mode: "full" | "objectives" | "component" | "theory";
  componentKey: string | null;
  choices?: Record<string, number[]>; clientRequestId: string;
}) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_start_selected", {
      p_choices: input.choices ?? {},
      p_group: input.groupId,
      p_mode: input.mode,
      p_component: input.componentKey,
      p_request: input.clientRequestId,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const session = parsePastPaperSession(data);
    revalidatePath("/student/dashboard");
    return { status: "ok" as const, data: session, href: pastPaperAttemptHref(session.attemptId) };
  } catch {
    return { status: "error" as const, code: "start_failed" };
  }
}

export async function continueExamSittingAction(input: { attemptId: string; choices?: Record<string, number[]>; clientRequestId: string }) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_start_selected", {
      p_choices: input.choices ?? {},
      p_previous: input.attemptId,
      p_request: input.clientRequestId,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const session = parsePastPaperSession(data);
    revalidatePath("/student/dashboard");
    return { status: "ok" as const, data: session, href: pastPaperAttemptHref(session.attemptId) };
  } catch {
    return { status: "error" as const, code: "start_failed" };
  }
}

export async function loadExamSittingStatus(attemptId: string) {
  const s = await createSupabaseServerClient();
  const { data, error } = await s.rpc("student_exam_sitting_status", { p_attempt_id: attemptId });
  if (error || !data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  if (row.sitting !== true || !row.nextPaperId) return null;
  const catalogue = await loadExamsCatalogue();
  const nextPaper = catalogue.status === "ok"
    ? catalogue.papers.find((paper) => paper.id === row.nextPaperId)
    : undefined;
  return {
    nextPaperId: String(row.nextPaperId),
    nextComponentKey: typeof row.nextComponentKey === "string" ? row.nextComponentKey : null,
    mode: typeof row.mode === "string" ? row.mode : null,
    nextInstructions: row.nextInstructions ? String(row.nextInstructions) : null,
    nextDurationMinutes: row.nextDurationMinutes == null ? null : Number(row.nextDurationMinutes),
    nextPaperType: row.nextPaperType ? String(row.nextPaperType) : "objective",
    nextPaper,
  };
}

export async function startPastPaperAction(input: {
  paperId: string;
  choices?: Record<string, number[]>; clientRequestId: string;
  /** When starting the Objective half of a Full exam, continue into this theory paper after submit. */
  followOnTheoryPaperId?: string | null;
  /** Run one section of a timed mixed paper on its own (practice, outside official rankings). */
  scope?: "objective" | "theory" | null;
}) {
  await requireStudent();
  try {
    const catalogue = await loadExamsCatalogue();
    const papers = catalogue.status === "ok" ? catalogue.papers : [];
    const paper = papers.find((item) => item.id === input.paperId);
    if (!paper) {
      return { status: "error" as const, code: "forbidden" };
    }
    if (input.scope) {
      const sectionMinutes = input.scope === "objective" ? paper.sectionADurationMinutes : paper.sectionBDurationMinutes;
      if (paper.paperType !== "mixed" || input.followOnTheoryPaperId || !paper.startable || !sectionMinutes) {
        return { status: "error" as const, code: "forbidden" };
      }
    }
    if (input.followOnTheoryPaperId) {
      const theory = papers.find((item) => item.id === input.followOnTheoryPaperId);
      if (!theory || theory.paperType !== "theory" || !theory.startable) {
        return { status: "error" as const, code: "forbidden" };
      }
    }
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_start_selected", {
      p_choices: input.choices ?? {},
      p_paper: input.paperId,
      p_request: input.clientRequestId,
      p_follow: input.followOnTheoryPaperId ?? null,
      p_scope: input.scope ?? null,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const session = parsePastPaperSession(data);
    revalidatePath("/student/dashboard");
    return {
      status: "ok" as const,
      data: session,
      href: pastPaperAttemptHref(session.attemptId),
      followOnTheoryPaperId: input.followOnTheoryPaperId ?? null,
    };
  } catch {
    return { status: "error" as const, code: "start_failed" };
  }
}

export async function flagPastPaperQuestionAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  flagged: boolean;
}) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_flag", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_flagged: input.flagged,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = data as Record<string, unknown>;
    if (row.closed === true) {
      const closed = parseClosedTheorySession(row.session);
      await reconcileRankingQuietly(input.attemptId);
      revalidatePath("/student/dashboard");
      revalidatePath(closed.attemptHref);
      return {
        status: "closed" as const,
        reason: String(row.reason ?? "closed"),
        data: closed.session,
        href: closed.resultsHref,
      };
    }
    return { status: "ok" as const, flagged: input.flagged };
  } catch {
    return { status: "error" as const, code: "flag_failed" };
  }
}

export async function saveTheoryResponseAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  nodeKey: string;
  text: string;
  revision: number;
}) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_save_theory_response", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_node_key: input.nodeKey,
      p_text: input.text,
      p_revision: input.revision,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = data as Record<string, unknown>;
    if (row.closed === true) {
      const closed = parseClosedTheorySession(row.session);
      await reconcileRankingQuietly(input.attemptId);
      revalidatePath("/student/dashboard");
      revalidatePath(closed.attemptHref);
      return {
        status: "closed" as const,
        reason: String(row.reason ?? "closed"),
        data: closed.session,
        href: closed.resultsHref,
      };
    }
    return {
      status: "ok" as const,
      nodeKey: String(row.nodeKey ?? input.nodeKey),
      text: String(row.text ?? ""),
      revision: Number(row.revision) || input.revision,
      ignoredStale: row.ignoredStale === true,
    };
  } catch {
    return { status: "error" as const, code: "save_failed" };
  }
}

export async function setTheorySelectionAction(input: {
  attemptId: string;
  attemptQuestionId: string;
  selected: boolean;
}) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_set_theory_selection", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected: input.selected,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = data as Record<string, unknown>;
    if (row.closed === true) {
      const closed = parseClosedTheorySession(row.session);
      revalidatePath("/student/dashboard");
      revalidatePath(closed.attemptHref);
      return {
        status: "closed" as const,
        reason: String(row.reason ?? "closed"),
        data: closed.session,
        href: closed.resultsHref,
      };
    }
    return { status: "ok" as const, selected: row.selected === true };
  } catch {
    return { status: "error" as const, code: "save_failed" };
  }
}

export async function submitPastPaperAction(
  attemptId: string,
  /** Intended section for sectioned attempts ('A' | 'B'). Prevents a delayed A submit from closing B. */
  section?: "A" | "B" | null,
) {
  const { profile } = await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_submit", {
      p_attempt_id: attemptId,
      p_section: section ?? null,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = (data ?? {}) as Record<string, unknown>;
    const session = parsePastPaperSession(data);
    if (row.submitRefresh === true) {
      revalidatePath(pastPaperAttemptHref(attemptId));
      return {
        status: "submit_refresh" as const,
        message: String(row.submitMessage ?? "Refresh and submit the active section again."),
        data: session,
        href: pastPaperAttemptHref(attemptId),
      };
    }
    const sectionedBreak =
      session.delivery === "objective" &&
      session.section?.mode === "sectioned" &&
      session.section.activeSection === "break" &&
      session.status === "in_progress";
    if (!sectionedBreak) {
      await reconcileRankingQuietly(attemptId);
    }
    if (session.delivery === "theory" || (session.status !== "in_progress" && session.delivery === "objective")) {
      try {
        if (session.status !== "in_progress") {
          const { scheduleTheoryAutoForStudentAttempt } = await import("./schedule-theory-auto");
          await scheduleTheoryAutoForStudentAttempt(profile.id, attemptId);
        }
      } catch {
        /* Cron will pick up queued jobs. */
      }
    }
    revalidatePath("/student/dashboard");
    revalidatePath(pastPaperAttemptHref(attemptId));
    if (sectionedBreak) {
      return {
        status: "section_a_complete" as const,
        data: session,
        href: pastPaperAttemptHref(attemptId),
      };
    }
    return { status: "ok" as const, data: session, href: pastPaperResultsHref(attemptId) };
  } catch {
    return { status: "error" as const, code: "submit_failed" };
  }
}

export async function startSectionBAction(attemptId: string) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_start_section_b", { p_attempt_id: attemptId });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    let session = parsePastPaperSession(data);
    if (session.delivery === "objective") {
      try {
        const { signObjectiveSessionAssets } = await import("@/lib/content/sign-eps-assets");
        session = await signObjectiveSessionAssets(session);
      } catch {
        // The saved transition remains recoverable by reopening the attempt.
      }
    }
    revalidatePath(pastPaperAttemptHref(attemptId));
    return { status: "ok" as const, data: session, href: pastPaperAttemptHref(attemptId) };
  } catch {
    return { status: "error" as const, code: "start_failed" };
  }
}

export async function finishSectionAOnlyAction(attemptId: string) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { error } = await s.rpc("student_finish_section_a_only", { p_attempt_id: attemptId });
    if (error) return { status: "error" as const };
    revalidatePath("/student/dashboard");
    revalidatePath(pastPaperAttemptHref(attemptId));
    return { status: "ok" as const, href: pastPaperResultsHref(attemptId) };
  } catch {
    return { status: "error" as const };
  }
}

export async function objectiveOptionsAction(paper: string | null, group: string | null, previous: string | null) {
  await requireStudent();
  const s = await createSupabaseServerClient();
  const {data,error} = await s.rpc("student_objective_options", {p_paper:paper,p_group:group,p_previous:previous});
  if (error || !Array.isArray(data)) return null;
  return data as Array<{id:string;title:string;available:number;groups:Array<{label:string;options:[number,number][]}>}>;
}
