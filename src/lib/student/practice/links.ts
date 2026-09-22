import { studentRoutes } from "../../constants/routes.ts";

export function studentPracticeSetupHref(subjectSlug: string) {
  return `${studentRoutes.subjects}/${subjectSlug}/practice`;
}

export function studentPracticeAttemptHref(attemptId: string) {
  return `${studentRoutes.practice}/${attemptId}`;
}

export function studentPracticeResultsHref(attemptId: string) {
  return `${studentRoutes.practice}/${attemptId}/results`;
}
