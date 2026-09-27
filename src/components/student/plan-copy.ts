import "server-only";

import { getTranslations } from "next-intl/server";

import { formatGhs } from "@/i18n/display";
import {
  PLAN_SHARED_BENEFITS,
  paidPlanAccessDayCount,
  paidPlanAccessLabelKey,
  planSaving,
  type PaidPlan,
} from "@/lib/billing/plans";

type PricingPlansTranslator = Awaited<ReturnType<typeof getTranslations<"public.pricing.plans">>>;

export type PlanCopy = {
  name: string;
  suit: string;
  duration: string;
  price: string;
  benefits: string[];
  saving: string | null;
};

/** Student-facing plan copy from the same keys and records as public `/pricing`. */
export function planCopy(t: PricingPlansTranslator, plan: PaidPlan, locale: string): PlanCopy {
  const saving = planSaving(plan.slug);

  return {
    name: t(`${plan.slug}.name`),
    suit: t(`${plan.slug}.suit`),
    duration: durationCopy(t, plan),
    price: formatGhs(plan.price, locale),
    benefits: [
      ...PLAN_SHARED_BENEFITS.map((key) => t(`features.${key}`)),
      t("features.aiDaily", { count: plan.aiDailyLimit }),
      t("features.retakes", { count: plan.retakeLimit }),
    ],
    saving: saving === null ? null : t("yearlySave", { amount: formatGhs(saving, locale) }),
  };
}

function durationCopy(t: PricingPlansTranslator, plan: PaidPlan) {
  const key = paidPlanAccessLabelKey(plan.slug);
  if (key === "accessDays") {
    return t("accessDays", { count: paidPlanAccessDayCount(plan.slug) ?? 7 });
  }
  if (key === "accessMonth") {
    return t("accessMonth");
  }
  return t("accessYear");
}
