import { mockResultsHref } from "./mock/links.ts";
import { pastPaperResultsHref } from "./past-papers/links.ts";
import { studentPracticeResultsHref } from "./practice/links.ts";

/** Completed attempts open the results page for their delivery mode. */
export function recentActivityDestination(attemptId: string, learningMode: string | null, mode: string | null) {
  if (learningMode === "past_paper") {
    return { mode: "past_paper" as const, href: pastPaperResultsHref(attemptId) };
  }
  if (learningMode === "mock" || mode === "mock") {
    return { mode: "mock" as const, href: mockResultsHref(attemptId) };
  }
  return { mode: "practice" as const, href: studentPracticeResultsHref(attemptId) };
}
