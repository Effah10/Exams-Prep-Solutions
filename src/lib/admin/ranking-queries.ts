import "server-only";

import { parseRankingModerationQueue, type RankingFilters, type RankingModerationQueue } from "@/lib/admin/ranking-moderation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function loadRankingModerationQueue(filters: RankingFilters, page = 1): Promise<
  | { status: "ok"; data: RankingModerationQueue }
  | { status: "unavailable" | "error" | "forbidden" }
> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_ranking_queue_filtered", {
      p_query: filters.q,
      p_subject: filters.subject,
      p_paper: filters.paper,
      p_visibility: filters.visibility,
      p_submission: filters.submission,
      p_page: page,
    });
    if (error) {
      if (/does not exist|PGRST202/i.test(error.message)) return { status: "unavailable" };
      if (error.message.includes("RANKING_FORBIDDEN")) return { status: "forbidden" };
      return { status: "error" };
    }
    const parsed = parseRankingModerationQueue(data);
    if (!parsed) return { status: "error" };
    return { status: "ok", data: parsed };
  } catch {
    return { status: "error" };
  }
}
