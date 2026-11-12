import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ProgressNewResult = {
  attemptId: string;
  subjectName: string;
  subjectSlug: string;
  title: string | null;
  year: number | null;
  paperType: "theory" | "objective";
  learningMode: "past_paper" | "mock" | string;
  awarded: number | null;
  maximum: number | null;
  percentage: number | null;
  releasedAt: string | null;
};

function parseResults(raw: unknown): ProgressNewResult[] {
  const row = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(row.results) ? row.results : [];
  return list.flatMap((value): ProgressNewResult[] => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (typeof item.attemptId !== "string") return [];
    return [{
      attemptId: item.attemptId,
      subjectName: typeof item.subjectName === "string" ? item.subjectName : "",
      subjectSlug: typeof item.subjectSlug === "string" ? item.subjectSlug : "",
      title: item.title == null ? null : String(item.title),
      year: item.year == null ? null : Number(item.year),
      paperType: item.paperType === "theory" ? "theory" : "objective",
      learningMode: typeof item.learningMode === "string" ? item.learningMode : "past_paper",
      awarded: item.awarded == null ? null : Number(item.awarded),
      maximum: item.maximum == null ? null : Number(item.maximum),
      percentage: item.percentage == null ? null : Number(item.percentage),
      releasedAt: typeof item.releasedAt === "string" ? item.releasedAt : null,
    }];
  });
}

export async function loadProgressNewResults(limit = 20): Promise<ProgressNewResult[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_unread_result_notifications", {
      p_limit: limit,
    });
    if (error) return [];
    return parseResults(data);
  } catch {
    return [];
  }
}
