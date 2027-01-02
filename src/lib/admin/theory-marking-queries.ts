import "server-only";

import { parseTheoryAssessment, type TheoryAssessmentDetail } from "@/lib/admin/theory-marking";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
