import "server-only";

import { parseDashboardSummary, type DashboardSummary } from "@/lib/admin/dashboard-summary";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type DashboardResult = { ok: true; summary: DashboardSummary } | { ok: false };

/** Aggregates are computed and permission-filtered inside the database. */
export async function loadAdminDashboard(): Promise<DashboardResult> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_dashboard_summary");
  if (error) return { ok: false };
  return { ok: true, summary: parseDashboardSummary(data) };
}
