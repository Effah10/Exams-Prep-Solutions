import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseRankingPage, parseRankingParticipation, parseRankingSummary } from "./parse";
import type { RankingPage, RankingParticipation, RankingQuery, RankingSummary } from "./types";

export type RankingLoad<T> =
  | { status: "ok"; data: T }
  | { status: "unavailable" | "error" | "forbidden" };

function unavailable(message: string) {
  return /student_ranking_|ranking_participation|function .* does not exist|42883|PGRST202/i.test(message);
}

function forbidden(message: string) {
  return message.includes("RANKING_FORBIDDEN") || message.includes("42501");
}

async function callRanking<T>(name: string, args: Record<string, unknown>, parse: (value: unknown) => T | null): Promise<RankingLoad<T>> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(name, args);
    if (error) {
      if (unavailable(error.message)) return { status: "unavailable" };
      if (forbidden(error.message)) return { status: "forbidden" };
      return { status: "error" };
    }
    const parsed = parse(data);
    if (!parsed) return { status: "error" };
    return { status: "ok", data: parsed };
  } catch {
    return { status: "error" };
  }
}

export function loadRankingPage(query: RankingQuery) {
  return callRanking<RankingPage>("student_ranking_page", {
    p_subject_slug: query.subject || null,
    p_paper_id: query.paper || null,
    p_cohort_id: query.cohort || null,
    p_page: query.page,
  }, parseRankingPage);
}

export function loadRankingSummary() {
  return callRanking<RankingSummary>("student_ranking_summary", {}, parseRankingSummary);
}

export async function loadRankingParticipation(): Promise<RankingParticipation | null> {
  const summary = await loadRankingSummary();
  if (summary.status !== "ok") return null;
  return summary.data.participation;
}

export function parseParticipationResult(value: unknown) {
  return parseRankingParticipation(value);
}
