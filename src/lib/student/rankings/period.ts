import type { RankingPeriod } from "./types";

const PERIODS = new Set<RankingPeriod>(["week", "month", "all"]);

export function parseRankingPeriod(value: string | undefined): RankingPeriod {
  const key = (value ?? "").trim().toLowerCase();
  return PERIODS.has(key as RankingPeriod) ? (key as RankingPeriod) : "all";
}

export function rankingPeriods(): RankingPeriod[] {
  return ["week", "month", "all"];
}