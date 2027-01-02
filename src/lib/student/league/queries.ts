import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parsePracticeLeague, type PracticeLeague } from "./league";

/** Null when the league is off, or its migration is not applied: every other ranking keeps working. */
export async function loadPracticeLeague(): Promise<PracticeLeague | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_practice_league");
    return error ? null : parsePracticeLeague(data);
  } catch {
    return null;
  }
}
