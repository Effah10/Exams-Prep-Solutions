import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PROGRESS_PAGE_SIZE, type ProgressHistoryView, type ProgressMode } from "./links.ts";
import { parseProgressHistory, parseProgressSummary, type ProgressHistory, type ProgressSummary } from "./parse.ts";

export type ProgressLoad<T> = { status: "ok"; data: T } | { status: "unavailable" | "error" | "forbidden" };

function statusFrom(error: { code?: string | null; message: string }): "unavailable" | "forbidden" | "error" {
  if (error.code === "PGRST202" || error.code === "42883") return "unavailable";
  if (error.code === "42501" || error.message.includes("PROGRESS_FORBIDDEN")) return "forbidden";
  return "error";
}

export async function loadProgressSummary(): Promise<ProgressLoad<ProgressSummary>> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_progress_summary");
    if (error) return { status: statusFrom(error) };
    const parsed = parseProgressSummary(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

export async function loadProgressHistory(input: {
  mode: ProgressMode;
  subjectId: string | null;
  page: number;
  view?: ProgressHistoryView;
}): Promise<ProgressLoad<ProgressHistory>> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_progress_history_view", {
      p_mode: input.mode,
      p_subject_id: input.subjectId,
      p_limit: PROGRESS_PAGE_SIZE,
      p_offset: (input.page - 1) * PROGRESS_PAGE_SIZE,
      p_view: input.view ?? "all",
    });
    if (error) return { status: statusFrom(error) };
    const parsed = parseProgressHistory(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

export type TrendRow = { day: string; subject_id: string; kind: "objective" | "theory"; assessments: number; total_percent: number };

export async function loadPerformanceTrend(): Promise<TrendRow[] | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("student_performance_trend");
  if (error || !Array.isArray(data)) return null;
  return data as TrendRow[];
}
