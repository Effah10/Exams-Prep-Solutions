import "server-only";

import { parseRankingModerationQueue, type RankingModerationQueue } from "@/lib/admin/ranking-moderation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function loadRankingModerationQueue(query: string, page = 1): Promise<
  | { status: "ok"; data: RankingModerationQueue }
  | { status: "unavailable" | "error" | "forbidden" }
> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_ranking_queue", {
      p_query: query,
      p_limit: 20,
      p_offset: (page - 1) * 20,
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
