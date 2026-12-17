import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isPaidPlanSlug, type PaidPlanSlug } from "@/lib/billing/plans";

export type StudentAccessSummary =
  | { kind: "active"; planName: string; planSlug: PaidPlanSlug | null; expiresAt: string; startsAt?: string }
  | { kind: "expired"; planName: string; planSlug: PaidPlanSlug | null; expiredAt: string }
  | { kind: "none" };

export type StudentAccessSummaryResult =
  | { status: "ok"; access: StudentAccessSummary }
  | { status: "error"; code: string };

function planFieldsFromRelation(planRelation: unknown): {
  name: string;
  slug: PaidPlanSlug | null;
} {
  const row = Array.isArray(planRelation) ? planRelation[0] : planRelation;
  if (!row || typeof row !== "object") {
    return { name: "", slug: null };
  }
  const name = "name" in row && typeof row.name === "string" ? row.name : "";
  const rawSlug = "slug" in row && typeof row.slug === "string" ? row.slug : "";
  return { name, slug: isPaidPlanSlug(rawSlug) ? rawSlug : null };
}

/**
 * Authoritative access from subscriptions (trial/active, current window).
 * Distinguishes active, expired, none, and lookup failure.
 * Never invents a Free/trial label when no row exists.
 */
export async function loadStudentAccessSummary(
  studentId: string,
  testContext = false,
): Promise<StudentAccessSummaryResult> {
  try {
    const supabase = await createSupabaseServerClient();
    if (testContext) {
      const { data, error } = await supabase.rpc("billing_my_test_access").maybeSingle();
      if (error) return { status: "error", code: "test_access_query_failed" };
      const entitlement = data as { plan_name: string; plan_slug: string; expires_at: string; starts_at: string } | null;
      if (!entitlement) return { status: "ok", access: { kind: "none" } };
      return { status: "ok", access: {
        kind: "active", planName: entitlement.plan_name,
        planSlug: isPaidPlanSlug(entitlement.plan_slug) ? entitlement.plan_slug : null,
        expiresAt: entitlement.expires_at, startsAt: entitlement.starts_at,
      } };
    }
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from("subscriptions")
      .select("starts_at, expires_at, subscription_plans(name, slug)")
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

    if (data?.expires_at) {
      const plan = planFieldsFromRelation(data.subscription_plans);
      if (plan.name) {
        return {
          status: "ok",
          access: {
            kind: "active",
            planName: plan.name,
            planSlug: plan.slug,
            expiresAt: data.expires_at,
            startsAt: data.starts_at,
          },
        };
      }
    }

    const { data: ended, error: endedError } = await supabase
      .from("subscriptions")
      .select("expires_at, subscription_plans(name, slug)")
      .eq("student_id", studentId)
      .lte("expires_at", nowIso)
      .order("expires_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (endedError) {
      return { status: "error", code: "access_query_failed" };
    }

    if (ended?.expires_at) {
      const plan = planFieldsFromRelation(ended.subscription_plans);
      if (plan.name) {
        return {
          status: "ok",
          access: {
            kind: "expired",
            planName: plan.name,
            planSlug: plan.slug,
            expiredAt: ended.expires_at,
          },
        };
      }
    }

    return { status: "ok", access: { kind: "none" } };
  } catch {
    return { status: "error", code: "access_query_failed" };
  }
}
