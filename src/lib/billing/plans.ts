/**
 * Public commercial terms mirrored from the Stage 2 seed
 * (`subscription_plans` in `supabase/migrations/20260913120300_seed_reference_data.sql`
 * and `docs/database/schema.md`). Public pricing, student Plans and order review
 * must read these values instead of duplicating amounts.
 *
 * This module does not grant access. Checkout remains disabled until Paystack is wired.
 *
 * Source of displayed amounts: shared catalogue above (also used by `/pricing`).
 * No separate signed client rate-card was found in the repo beyond this catalogue.
 */
export const PLAN_CURRENCY = "GHS" as const;

export const TRIAL_DAYS = 7;

export const PAID_PLAN_SLUGS = ["weekly", "monthly", "yearly"] as const;

export type PaidPlanSlug = (typeof PAID_PLAN_SLUGS)[number];

export type PlanInterval = "trial" | PaidPlanSlug;

/**
 * Delivery honesty for student / marketing copy.
 * Prices and intervals come from this catalogue; unfinished products stay off the benefit lists.
 */
export const COMMERCIAL_CONFIRMATION = {
  /** Catalogue amounts are published on `/pricing` via this module. */
  pricesPublishedOnSite: true,
  billingRenewalTermsConfirmed: false,
  fullCataloguePracticeConfirmed: false,
  aiDeliveredAsPaidBenefit: false,
  mocksDelivered: true,
  theoryPracticeDelivered: false,
  /** Compact session metrics on the dashboard exist; deep topic insights do not. */
  progressInsightsDelivered: false,
} as const;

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

/**
 * Benefit labels shared by every paid plan, keyed into `public.pricing.plans.features.*`.
 * Public pricing, student Plans and checkout render these in this order, followed by the
 * plan-specific `aiDaily` and `retakes` allowances.
 */
export const PLAN_SHARED_BENEFITS = [
  "practice",
  "questions",
  "explanations",
  "mocks",
  "progress",
] as const;

export type PlanSharedBenefit = (typeof PLAN_SHARED_BENEFITS)[number];

/**
 * Server-side payment gate. While false, no surface may start a Paystack transaction,
 * create payment rows or grant entitlements, and every pay action renders disabled.
 */
export const CHECKOUT_ENABLED = false as boolean;

export function isCheckoutEnabled() {
  return CHECKOUT_ENABLED;
}

/**
 * Plan changes keep unused trial, paid or admin time.
 * The purchased period is added after the current expiry.
 * The purchased plan's benefits, including its AI and retake allowances,
 * apply from payment confirmation.
 * Each payment buys one access period. Plans do not renew automatically.
 */
export const ACCESS_EXTENSION_RULE =
  "Unused access is kept. A purchased period is added after the current expiry, and the new plan's benefits apply from confirmation.";

export type PaidPlan = (typeof PAID_PLANS)[number];

export function isPaidPlanSlug(value: string | null | undefined): value is PaidPlanSlug {
  return value === "weekly" || value === "monthly" || value === "yearly";
}

export function parsePaidPlanSlug(value: string | null | undefined): PaidPlanSlug | null {
  return isPaidPlanSlug(value) ? value : null;
}

/** Resolve a paid plan from its stable slug. Never invents an unknown plan. */
export function resolvePaidPlan(slug: string | null | undefined): PaidPlan | null {
  const parsed = parsePaidPlanSlug(slug);
  if (!parsed) {
    return null;
  }
  return PAID_PLANS.find((plan) => plan.slug === parsed) ?? null;
}

export function paidPlanBySlug(slug: PaidPlanSlug) {
  return resolvePaidPlan(slug) ?? MONTHLY_PLAN;
}

/** GHS saved by paying the yearly total instead of twelve monthly totals. */
export function yearlySavingAgainstMonthly() {
  return MONTHLY_PLAN.price * 12 - YEARLY_PLAN.price;
}

/** Saving to advertise for a plan, or null when none applies (never negative). */
export function planSaving(slug: PaidPlanSlug): number | null {
  if (slug !== "yearly") {
    return null;
  }
  const saving = yearlySavingAgainstMonthly();
  return saving > 0 ? saving : null;
}

export function paidPlanAccessLabelKey(
  slug: PaidPlanSlug,
): "accessDays" | "accessMonth" | "accessYear" {
  if (slug === "weekly") {
    return "accessDays";
  }
  if (slug === "monthly") {
    return "accessMonth";
  }
  return "accessYear";
}

export function paidPlanAccessDayCount(slug: PaidPlanSlug): number | null {
  return slug === "weekly" ? 7 : null;
}

export function paidPlanPeriodKey(slug: PaidPlanSlug): "week" | "month" | "year" {
  if (slug === "weekly") {
    return "week";
  }
  if (slug === "monthly") {
    return "month";
  }
  return "year";
}
