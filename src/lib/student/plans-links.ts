import { studentRoutes } from "@/lib/constants/routes";
import type { PaidPlanSlug } from "@/lib/billing/plans";

export function studentPlansHref() {
  return studentRoutes.plans;
}

export function studentPlanReviewHref(slug: PaidPlanSlug) {
  const params = new URLSearchParams({ plan: slug });
  return `${studentRoutes.plansReview}?${params.toString()}`;
}
