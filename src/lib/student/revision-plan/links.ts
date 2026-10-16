import { studentRoutes } from "../../constants/routes.ts";
import { studentPracticeAttemptHref } from "../practice/links.ts";

export function revisionPlanHref() {
  return studentRoutes.revisionPlan;
}

export function revisionPlanAttemptHref(attemptId: string) {
  return studentPracticeAttemptHref(attemptId);
}
