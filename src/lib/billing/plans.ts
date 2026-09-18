/**
 * Public commercial terms mirrored from the Stage 2 seed
 * (`subscription_plans` in `supabase/migrations/20260913120300_seed_reference_data.sql`
 * and `docs/database/schema.md`). Cards, FAQs and summaries must read these
 * values instead of duplicating amounts.
 *
 * This module does not grant access. The server remains authoritative when
 * subscriptions and checkout are implemented.
 */
export const PLAN_CURRENCY = "GHS" as const;

export const TRIAL_DAYS = 7;

export const PAID_PLAN_SLUGS = ["weekly", "monthly", "yearly"] as const;

export type PaidPlanSlug = (typeof PAID_PLAN_SLUGS)[number];

export type PlanInterval = "trial" | PaidPlanSlug;

type PlanRecord = {
  slug: PlanInterval;
  interval: PlanInterval;
  price: number;
  currency: typeof PLAN_CURRENCY;
  trialDays: number;
  aiDailyLimit: number;
  retakeLimit: number;
  displayOrder: number;
  featured: boolean;
};

export const TRIAL_PLAN = {
  slug: "trial",
  interval: "trial",
  price: 0,
  currency: PLAN_CURRENCY,
  trialDays: TRIAL_DAYS,
  aiDailyLimit: 5,
  retakeLimit: 1,
  displayOrder: 0,
  featured: false,
} as const satisfies PlanRecord;

export const WEEKLY_PLAN = {
  slug: "weekly",
  interval: "weekly",
  price: 30,
  currency: PLAN_CURRENCY,
  trialDays: 0,
  aiDailyLimit: 10,
  retakeLimit: 2,
  displayOrder: 1,
  featured: false,
} as const satisfies PlanRecord;

export const MONTHLY_PLAN = {
  slug: "monthly",
  interval: "monthly",
  price: 100,
  currency: PLAN_CURRENCY,
  trialDays: 0,
  aiDailyLimit: 20,
  retakeLimit: 5,
  displayOrder: 2,
  featured: true,
} as const satisfies PlanRecord;

export const YEARLY_PLAN = {
  slug: "yearly",
  interval: "yearly",
  price: 1150,
  currency: PLAN_CURRENCY,
  trialDays: 0,
  aiDailyLimit: 40,
  retakeLimit: 12,
  displayOrder: 3,
  featured: false,
} as const satisfies PlanRecord;

export const PAID_PLANS = [WEEKLY_PLAN, MONTHLY_PLAN, YEARLY_PLAN] as const;

export type PaidPlan = (typeof PAID_PLANS)[number];

export function isPaidPlanSlug(value: string | null | undefined): value is PaidPlanSlug {
  return value === "weekly" || value === "monthly" || value === "yearly";
}

export function parsePaidPlanSlug(value: string | null | undefined): PaidPlanSlug | null {
  return isPaidPlanSlug(value) ? value : null;
}

export function paidPlanBySlug(slug: PaidPlanSlug) {
  return PAID_PLANS.find((plan) => plan.slug === slug) ?? MONTHLY_PLAN;
}

/** GHS saved by paying the yearly total instead of twelve monthly totals. */
export function yearlySavingAgainstMonthly() {
  return MONTHLY_PLAN.price * 12 - YEARLY_PLAN.price;
}
