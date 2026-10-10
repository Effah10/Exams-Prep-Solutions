import { studentRoutes } from "../../constants/routes.ts";
import { mockResultsHref } from "../mock/links.ts";
import { pastPaperResultsHref } from "../past-papers/links.ts";
import { studentPracticeResultsHref, studentPracticeSetupHref } from "../practice/links.ts";

export const PROGRESS_PAGE_SIZE = 10;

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

export function progressHref(query: { mode?: ProgressMode; subject?: string; page?: number }) {
  const params = new URLSearchParams();
  if (query.mode && query.mode !== "all") params.set("mode", query.mode);
  if (query.subject) params.set("subject", query.subject);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  const text = params.toString();
  return text ? `${studentRoutes.progress}?${text}` : studentRoutes.progress;
}

export function progressResultsHref(learningMode: string, attemptId: string) {
  if (learningMode === "past_paper") return pastPaperResultsHref(attemptId);
  if (learningMode === "mock") return mockResultsHref(attemptId);
  return studentPracticeResultsHref(attemptId);
}

export function progressPracticeHref(subjectSlug: string, topicId: string) {
  return studentPracticeSetupHref(subjectSlug, topicId);
}
