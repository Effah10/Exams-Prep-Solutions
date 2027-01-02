"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { leagueSettingsValid } from "@/lib/admin/practice-league";
import { rankingReasonProblem } from "@/lib/admin/ranking-moderation";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type PracticeLeagueActionResult = { status: "ok" } | { status: "error"; code: "forbidden" | "settings" | "reason" | "conflict" | "unchanged" | "unavailable" | "generic" };

async function run(name: string, args: Record<string, unknown>): Promise<PracticeLeagueActionResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc(name, args);
    if (!error) {
      revalidatePath(adminRoutes.rankings);
      return { status: "ok" };
    }
    const code = error.code === "PGRST202" ? "unavailable"
      : error.message.includes("RANKING_FORBIDDEN") ? "forbidden"
      : error.message.includes("RANKING_REASON_REQUIRED") ? "reason"
      : error.message.includes("LEAGUE_CONFLICT") ? "conflict"
      : error.message.includes("LEAGUE_UNCHANGED") ? "unchanged"
      : error.message.includes("LEAGUE_BAD_REQUEST") ? "settings" : "generic";
    return { status: "error", code };
  } catch {
    return { status: "error", code: "generic" };
  }
}

const permitted = async () => (await requireAdminPermission("rankings.moderate")).ok;

export async function savePracticeLeagueAction(input: { enabled: boolean; target: number; maxCompetitors: number; updatedAt: string }): Promise<PracticeLeagueActionResult> {
  if (!(await permitted())) return { status: "error", code: "forbidden" };
  if (!leagueSettingsValid(input.target, input.maxCompetitors)) return { status: "error", code: "settings" };
  return run("admin_save_practice_league", { p_enabled: input.enabled === true, p_target: input.target, p_max_competitors: input.maxCompetitors, p_updated_at: input.updatedAt });
}

export async function setPracticeCompetitorAction(id: string, active: boolean): Promise<PracticeLeagueActionResult> {
  if (!(await permitted())) return { status: "error", code: "forbidden" };
  return run("admin_set_practice_competitor", { p_id: id, p_active: active === true });
}

export async function setPracticeLeagueMemberAction(studentId: string, removed: boolean, reason: string): Promise<PracticeLeagueActionResult> {
  if (!(await permitted())) return { status: "error", code: "forbidden" };
  if (rankingReasonProblem(reason)) return { status: "error", code: "reason" };
  return run("admin_set_practice_league_member", { p_student_id: studentId, p_removed: removed === true, p_reason: reason.trim() });
}
