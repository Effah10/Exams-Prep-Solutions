import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SubjectRecentResult = {
  attemptId: string;
  title: string | null;
  year: number | null;
  paperType: "theory" | "objective";
  learningMode: "past_paper" | "mock" | string;
  awarded: number | null;
  maximum: number | null;
  percentage: number | null;
  releasedAt: string | null;
  unread: boolean;
};

export async function getStudentUnreadResultCount(): Promise<number> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_unread_result_count");
    if (error) return 0;
    const count = typeof data === "number" ? data : Number(data);
    return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  } catch {
    return 0;
  }
}

export async function loadSubjectRecentResults(
  subjectId: string,
  limit = 3,
): Promise<{ status: "ok"; results: SubjectRecentResult[] } | { status: "unavailable" | "error" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_subject_recent_results", {
      p_subject_id: subjectId,
      p_limit: limit,
    });
    if (error) return { status: error.code === "PGRST202" ? "unavailable" : "error" };
    const row = (data ?? {}) as Record<string, unknown>;
    const results = (Array.isArray(row.results) ? row.results : []).flatMap((value): SubjectRecentResult[] => {
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      if (typeof item.attemptId !== "string") return [];
      return [{
        attemptId: item.attemptId,
        title: item.title == null ? null : String(item.title),
        year: item.year == null ? null : Number(item.year),
        paperType: item.paperType === "theory" ? "theory" : "objective",
        learningMode: typeof item.learningMode === "string" ? item.learningMode : "past_paper",
        awarded: item.awarded == null ? null : Number(item.awarded),
        maximum: item.maximum == null ? null : Number(item.maximum),
        percentage: item.percentage == null ? null : Number(item.percentage),
        releasedAt: typeof item.releasedAt === "string" ? item.releasedAt : null,
        unread: item.unread === true,
      }];
    });
    return { status: "ok", results };
  } catch {
    return { status: "error" };
  }
}
