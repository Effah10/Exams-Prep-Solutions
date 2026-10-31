/** Filters and list rows for pre-submit automatic marking setup. Pure helpers. */

import { AUTO_GUIDE_STATUSES, type AutoGuideStatus } from "./theory-auto-guide.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAGE = 5000;

export const THEORY_AUTO_SETUP_PAGE_SIZE = 20;
export type TheoryMarkingTab = "submissions" | "setup";

export type TheoryAutoSetupFilters = {
  tab: TheoryMarkingTab;
  subject: string;
  paper: string;
  page: number;
  question: string;
};

export type TheoryAutoSetupListItem = {
  questionId: string;
  preview: string;
  subjectName: string;
  paperTitle: string | null;
  paperYear: number | null;
  status: AutoGuideStatus | "unavailable";
  publicationStatus: string;
  /** First setup issue from bank preview, when enable is blocked. */
  setupIssue: string | null;
  enableable: boolean;
  paperOrder: number | null;
};

export function parseTheoryMarkingTab(params: Record<string, string | string[] | undefined>): TheoryMarkingTab {
  const raw = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  return raw?.trim() === "setup" ? "setup" : "submissions";
}

export function parseTheoryAutoSetupFilters(params: Record<string, string | string[] | undefined>): TheoryAutoSetupFilters {
  const one = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
  };
  const page = /^\d{1,6}$/.test(one("page")) ? Number(one("page")) : 1;
  const question = one("question").toLowerCase();
  return {
    tab: parseTheoryMarkingTab(params),
    subject: UUID.test(one("subject")) ? one("subject").toLowerCase() : "",
    paper: UUID.test(one("paper")) ? one("paper").toLowerCase() : "",
    page: Math.min(Math.max(page, 1), MAX_PAGE),
    question: UUID.test(question) ? question : "",
  };
}

/** Setup tab query. Page 1 and empty filters stay canonical. */
export function theoryAutoSetupQuery(filters: Pick<TheoryAutoSetupFilters, "subject" | "paper" | "page" | "question">, page = filters.page) {
  const params = new URLSearchParams();
  params.set("tab", "setup");
  if (filters.subject) params.set("subject", filters.subject);
  if (filters.paper) params.set("paper", filters.paper);
  if (page > 1) params.set("page", String(page));
  if (filters.question) params.set("question", filters.question);
  return `?${params.toString()}`;
}

export function guideStatusLabelKey(status: TheoryAutoSetupListItem["status"]): AutoGuideStatus | "unavailable" {
  if (status === "unavailable") return "unavailable";
  return (AUTO_GUIDE_STATUSES as readonly string[]).includes(status) ? status : "unavailable";
}
