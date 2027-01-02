"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PracticeLeague } from "./league";
import { loadPracticeLeague } from "./queries";

export type LeagueActionResult = { status: "ok"; league: PracticeLeague | null } | { status: "error"; code: "disabled" | "nickname" | "removed" | "generic" };

export async function setPracticeLeagueMembershipAction(join: boolean): Promise<LeagueActionResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc(join ? "student_join_practice_league" : "student_leave_practice_league");
    if (error) {
      const code = error.message.includes("LEAGUE_DISABLED") ? "disabled" : error.message.includes("LEAGUE_NICKNAME_REQUIRED") ? "nickname"
        : error.message.includes("LEAGUE_REMOVED") ? "removed" : "generic";
      return { status: "error", code };
    }
    revalidatePath(studentRoutes.rankings);
    revalidatePath(studentRoutes.dashboard);
    return { status: "ok", league: await loadPracticeLeague() };
  } catch {
    return { status: "error", code: "generic" };
  }
}
