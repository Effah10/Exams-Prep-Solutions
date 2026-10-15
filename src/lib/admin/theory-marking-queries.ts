import "server-only";

import {
  THEORY_MARKING_PAGE_SIZE,
  parseTheoryAssessment,
  parseTheoryQueue,
  type TheoryAssessmentDetail,
  type TheoryMarkingFilters,
  type TheoryQueue,
} from "@/lib/admin/theory-marking";
import { parseTheoryAiRuns, type TheoryAiRun } from "@/lib/admin/theory-ai-marking";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function loadTheoryMarkingQueue(filters: TheoryMarkingFilters): Promise<TheoryQueue | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_theory_marking_queue", {
      p_subject_id: filters.subject || null,
      p_paper_id: filters.paper || null,
      p_status: filters.status || null,
      p_limit: THEORY_MARKING_PAGE_SIZE,
      p_offset: (filters.page - 1) * THEORY_MARKING_PAGE_SIZE,
    });
    if (error) return null;
    return parseTheoryQueue(data, filters.page);
  } catch {
    return null;
  }
}

/** Latest AI suggestion per question. Missing suggestions never block manual marking. */
export async function loadTheoryAiRuns(attemptId: string): Promise<Record<string, TheoryAiRun>> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_theory_ai_runs", { p_attempt_id: attemptId });
    if (error) {
      if (!error.message.includes("ASSESSMENT_")) console.error("[theory-ai] runs", error.code, error.message);
      return {};
    }
    return parseTheoryAiRuns(data);
  } catch {
    return {};
  }
}

export async function loadTheoryAssessment(
  attemptId: string,
): Promise<{ status: "ok"; data: TheoryAssessmentDetail } | { status: "not_found" | "error" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_theory_assessment", { p_attempt_id: attemptId });
    if (error) return { status: error.message.includes("ASSESSMENT_NOT_FOUND") || error.code === "22P02" ? "not_found" : "error" };
    const parsed = parseTheoryAssessment(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}
