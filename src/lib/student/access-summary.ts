import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type StudentAccessSummary =
  | { kind: "active"; planName: string; expiresAt: string }
  | { kind: "none" };

export type StudentAccessSummaryResult =
  | { status: "ok"; access: StudentAccessSummary }
  | { status: "error"; code: string };

/**
 * Authoritative access from subscriptions (trial/active, current window).
 * Never invents a Free/trial label when no row exists.
 */
export async function loadStudentAccessSummary(
  studentId: string,
): Promise<StudentAccessSummaryResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from("subscriptions")
      .select("expires_at, subscription_plans(name)")
      .eq("student_id", studentId)
      .in("status", ["trial", "active"])
      .lte("starts_at", nowIso)
      .gt("expires_at", nowIso)
      .order("expires_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return { status: "error", code: "access_query_failed" };
    }

    if (!data) {
      return { status: "ok", access: { kind: "none" } };
    }

    const planRelation = data.subscription_plans;
    const planName = Array.isArray(planRelation)
      ? planRelation[0]?.name
      : planRelation && typeof planRelation === "object" && "name" in planRelation
        ? String((planRelation as { name?: string }).name ?? "")
        : "";

    if (!planName || !data.expires_at) {
      return { status: "ok", access: { kind: "none" } };
    }

    return {
      status: "ok",
      access: {
        kind: "active",
        planName,
        expiresAt: data.expires_at,
      },
    };
  } catch {
    return { status: "error", code: "access_query_failed" };
  }
}
