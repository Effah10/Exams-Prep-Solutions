import { studentRoutes } from "../../constants/routes.ts";
import { parseRankingPeriod } from "./period.ts";
import type { RankingQuery } from "./types";

export function parseRankingPage(value: string | undefined) {
  const page = Number(value);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, 50);
}

export function parseRankingQuery(input: {
  subject?: string;
  paper?: string;
  cohort?: string;
  page?: string;
  period?: string;
}): RankingQuery {
  return {
    subject: (input.subject ?? "").trim(),
    paper: (input.paper ?? "").trim(),
    cohort: (input.cohort ?? "").trim(),
    page: parseRankingPage(input.page),
    period: parseRankingPeriod(input.period),
  };
}

export function rankingHref(query: Partial<RankingQuery> = {}) {
  const params = new URLSearchParams();
  if (query.subject) params.set("subject", query.subject);
  if (query.paper) params.set("paper", query.paper);
  if (query.cohort) params.set("cohort", query.cohort);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.period && query.period !== "all") params.set("period", query.period);
  const search = params.toString();
  return search ? `${studentRoutes.rankings}?${search}` : studentRoutes.rankings;
}
