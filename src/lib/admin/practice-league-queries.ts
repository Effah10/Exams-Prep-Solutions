import "server-only";

import { parseAdminPracticeLeague, type AdminPracticeLeague } from "@/lib/admin/practice-league";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Null until the league's migration is applied. */
export async function loadAdminPracticeLeague(): Promise<AdminPracticeLeague | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_practice_league_overview");
    return error ? null : parseAdminPracticeLeague(data);
  } catch {
    return null;
  }
}
