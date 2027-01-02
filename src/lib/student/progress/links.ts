import { studentRoutes } from "../../constants/routes.ts";
import { mockResultsHref } from "../mock/links.ts";
import { pastPaperResultsHref } from "../past-papers/links.ts";
import { studentPracticeResultsHref, studentPracticeSetupHref } from "../practice/links.ts";

export const PROGRESS_PAGE_SIZE = 5;

export type ProgressMode = "all" | "learn" | "past_paper" | "mock_instant" | "mock_end";

const MODES = new Set<ProgressMode>(["all", "learn", "past_paper", "mock_instant", "mock_end"]);

export function parseProgressMode(value: string | undefined): ProgressMode {
  return value && MODES.has(value as ProgressMode) ? (value as ProgressMode) : "all";
}

export function parseProgressPage(value: string | undefined) {
  const page = Number(value);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, 10000);
}

export type ProgressHistoryView = "all" | "unread" | "hidden";
export type ProgressQuery = { mode: ProgressMode; subject: string; page: number; view: ProgressHistoryView };

export function parseProgressView(value: string | undefined): ProgressHistoryView {
  return value === "hidden" || value === "unread" ? value : "all";
}

export function progressSearch(query: { mode?: ProgressMode; subject?: string; page?: number; view?: ProgressHistoryView }) {
  const params = new URLSearchParams();
  if (query.mode && query.mode !== "all") params.set("mode", query.mode);
  if (query.subject) params.set("subject", query.subject);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.view && query.view !== "all") params.set("history", query.view);
  return params.toString();
}

export function progressHref(query: { mode?: ProgressMode; subject?: string; page?: number; view?: ProgressHistoryView }) {
  const text = progressSearch(query);
  return text ? `${studentRoutes.progress}?${text}` : studentRoutes.progress;
}

/** A mode, subject or view change starts again at page 1. Page changes keep the filters. */
export function progressQueryAfter(current: ProgressQuery, patch: Partial<ProgressQuery>, kind: "filter" | "page"): ProgressQuery {
  if (kind === "page") return { ...current, page: patch.page && patch.page > 0 ? patch.page : 1 };
  return {
    mode: patch.mode ?? current.mode,
    subject: patch.subject ?? current.subject,
    view: patch.view ?? current.view,
    page: 1,
  };
}

export function progressModeLabelKey(learningMode: string, feedbackMode: "instant" | "end" | null) {
  if (learningMode === "past_paper") return "modePast" as const;
  if (learningMode === "mock" && feedbackMode === "instant") return "modeMockInstant" as const;
  if (learningMode === "mock") return "modeMockEnd" as const;
  return "modeLearn" as const;
}

export function progressResultsHref(learningMode: string, attemptId: string) {
  if (learningMode === "past_paper") return pastPaperResultsHref(attemptId);
  if (learningMode === "mock") return mockResultsHref(attemptId);
  return studentPracticeResultsHref(attemptId);
}

export function progressPracticeHref(subjectSlug: string, topicId: string) {
  return studentPracticeSetupHref(subjectSlug, topicId);
}
