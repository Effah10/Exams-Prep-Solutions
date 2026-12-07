import "server-only";
import { signObjectiveSessionAssets, signTheorySessionAssets } from "@/lib/content/sign-eps-assets";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { filterLaunchedSubjects } from "@/lib/student/subject-launch";
import { isTheoryMockSession } from "./parse";
import { mockAttemptHref } from "./links";
import { parseAnyMockSession, type AnyMockSession } from "./parse";
import type { MockCatalogue } from "./types";

export async function loadLatestResumableMock(studentId: string, subjectId: string): Promise<
  | { status: "ok"; attemptId: string; href: string }
  | { status: "empty" | "error" }
> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("exam_attempts")
      .select("id")
      .eq("student_id", studentId)
      .eq("subject_id", subjectId)
      .eq("learning_mode", "mock")
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return { status: error ? "error" : "empty" };
    return { status: "ok", attemptId: data.id, href: mockAttemptHref(data.id) };
  } catch {
    return { status: "error" };
  }
}

export async function loadMockCatalogue(): Promise<{ status: "ok"; data: MockCatalogue } | { status: "unavailable" | "error" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_mock_catalogue");
    if (error) {
      console.error("student_mock_catalogue failed", { code: error.code });
      return { status: error.code === "PGRST202" ? "unavailable" : "error" };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const parsePools = (value: unknown): MockCatalogue["subjects"][number]["pools"] => {
      const pools = (value ?? {}) as Record<string, unknown>;
      const average = pools.averageMarks;
      return {
        mixed: Number(pools.mixed) || 0,
        easy: Number(pools.easy) || 0,
        standard: Number(pools.standard) || 0,
        challenging: Number(pools.challenging) || 0,
        sourceYearCount: Number(pools.sourceYearCount) || 0,
        averageMarks: average == null || average === "" ? null : Number(average) || null,
      };
    };
    const subjectsRaw: MockCatalogue["subjects"] = (Array.isArray(row.subjects) ? row.subjects : []).map((value) => {
      const subject = value as Record<string, unknown>;
      const resumeType = subject.resumeQuestionType;
      return {
        id: String(subject.id),
        name: String(subject.name),
        slug: String(subject.slug),
        resumeAttemptId: subject.resumeAttemptId ? String(subject.resumeAttemptId) : null,
        resumeQuestionType:
          resumeType === "theory" || resumeType === "objective" ? resumeType : null,
        pools: parsePools(subject.pools),
        theoryPools: parsePools(subject.theoryPools),
      };
    });
    const subjects = filterLaunchedSubjects(subjectsRaw);
    return {
      status: "ok",
      data: {
        entitled: row.entitled === true,
        minimumDurationMinutes: Number(row.minimumDurationMinutes) || 5,
        maximumDurationMinutes: Number(row.maximumDurationMinutes) || 180,
        maximumQuestionCount: Number(row.maximumQuestionCount) || 100,
        objectiveMinutesPerQuestion: Number(row.objectiveMinutesPerQuestion) || 1.5,
        theoryMinutesPerMark: Number(row.theoryMinutesPerMark) || 1.5,
        subjects,
      },
    };
  } catch { return { status: "error" }; }
}

export async function loadMockSession(
  attemptId: string,
): Promise<{ status: "ok"; data: AnyMockSession } | { status: "not_found" | "error" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_open_learning_attempt", { p_attempt_id: attemptId });
    if (error) {
      if (error.message.includes("NOT_FOUND")) return { status: "not_found" };
      console.error("student_open_learning_attempt failed", { code: error.code });
      return { status: "error" };
    }
    let parsed = parseAnyMockSession(data);
    if (isTheoryMockSession(parsed)) parsed = await signTheorySessionAssets(parsed);
    else parsed = await signObjectiveSessionAssets(parsed);
    return { status: "ok", data: parsed };
  } catch {
    return { status: "error" };
  }
}
