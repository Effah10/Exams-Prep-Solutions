import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parsePracticeSession } from "@/lib/student/practice/rpc-parse";
import type { PracticeAvailability, PracticeSessionPayload } from "@/lib/student/practice/types";
import { studentPracticeAttemptHref } from "@/lib/student/practice/links";

export async function loadPracticeAvailability(
  subjectId: string,
  topicId: string | null,
): Promise<{ status: "ok"; data: PracticeAvailability } | { status: "error"; code: string }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_objective_practice_availability", {
      p_subject_id: subjectId,
      p_topic_id: topicId,
    });
    if (error) {
      return {
        status: "error",
        code: error.message.includes("PRACTICE_FORBIDDEN") ? "forbidden" : "availability_failed",
      };
    }
    const row = data as Record<string, unknown>;
    return {
      status: "ok",
      data: {
        subjectId: String(row.subjectId),
        topicId: row.topicId ? String(row.topicId) : null,
        availableCount: Number(row.availableCount) || 0,
        entitled: Boolean(row.entitled),
        untimed: row.untimed !== false,
      },
    };
  } catch {
    return { status: "error", code: "availability_failed" };
  }
}

export async function loadPracticeSession(
  attemptId: string,
): Promise<
  | { status: "ok"; data: PracticeSessionPayload }
  | { status: "error"; code: string }
  | { status: "not_found" }
> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_get_objective_practice", {
      p_attempt_id: attemptId,
    });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("PRACTICE_NOT_FOUND")) {
        return { status: "not_found" };
      }
      if (message.includes("PRACTICE_FORBIDDEN") || message.includes("PRACTICE_NOT_ENTITLED")) {
        return { status: "error", code: "forbidden" };
      }
      return { status: "error", code: "session_failed" };
    }
    const parsed = parsePracticeSession(data);
    try {
      const { signObjectiveSessionAssets } = await import("@/lib/content/sign-eps-assets");
      return { status: "ok", data: await signObjectiveSessionAssets(parsed) };
    } catch {
      return { status: "ok", data: parsed };
    }
  } catch {
    return { status: "error", code: "session_failed" };
  }
}

export async function loadLatestResumablePractice(studentId: string, subjectId?: string): Promise<
  | { status: "ok"; attemptId: string; subjectId: string; subjectName: string; href: string }
  | { status: "empty" }
  | { status: "error"; code: string }
> {
  try {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("exam_attempts")
      .select("id, subject_id, subjects(name)")
      .eq("student_id", studentId)
      .eq("mode", "practice")
      .eq("learning_mode", "learn")
      .eq("status", "in_progress");
    if (subjectId) query = query.eq("subject_id", subjectId);
    const { data, error } = await query.order("started_at", { ascending: false }).limit(1).maybeSingle();

    if (error) {
      return { status: "error", code: "resume_query_failed" };
    }
    if (!data) {
      return { status: "empty" };
    }

    const subjectRelation = data.subjects;
    const subjectName = Array.isArray(subjectRelation)
      ? subjectRelation[0]?.name
      : subjectRelation && typeof subjectRelation === "object" && "name" in subjectRelation
        ? String((subjectRelation as { name?: string }).name ?? "")
        : "";

    return {
      status: "ok",
      attemptId: data.id,
      subjectId: data.subject_id,
      subjectName: subjectName || "Subject",
      href: studentPracticeAttemptHref(data.id),
    };
  } catch {
    return { status: "error", code: "resume_query_failed" };
  }
}
