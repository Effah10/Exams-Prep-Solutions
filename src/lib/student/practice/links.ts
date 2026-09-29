import { studentRoutes } from "../../constants/routes.ts";

export function studentPracticeSetupHref(subjectSlug: string, topicId?: string) {
  const path = `${studentRoutes.subjects}/${subjectSlug}/practice`;
  return topicId ? `${path}?topic=${encodeURIComponent(topicId)}` : path;
}

export function studentPracticeAttemptHref(attemptId: string) {
  return `${studentRoutes.practice}/${attemptId}`;
}

export function studentPracticeResultsHref(attemptId: string) {
  return `${studentRoutes.practice}/${attemptId}/results`;
}
