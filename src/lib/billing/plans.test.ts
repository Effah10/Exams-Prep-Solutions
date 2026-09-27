import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHECKOUT_ENABLED,
  COMMERCIAL_CONFIRMATION,
  MONTHLY_PLAN,
  PAID_PLANS,
  PLAN_SHARED_BENEFITS,
  isCheckoutEnabled,
  planSaving,
  PLAN_CURRENCY,
  TRIAL_DAYS,
  TRIAL_PLAN,
  WEEKLY_PLAN,
  YEARLY_PLAN,
  parsePaidPlanSlug,
  resolvePaidPlan,
  yearlySavingAgainstMonthly,
} from "./plans.ts";

test("seeded commercial amounts match the approved plan table", () => {
  assert.equal(TRIAL_DAYS, 7);
  assert.equal(TRIAL_PLAN.price, 0);
  assert.equal(TRIAL_PLAN.trialDays, 7);
  assert.equal(WEEKLY_PLAN.price, 30);
  assert.equal(MONTHLY_PLAN.price, 100);
  assert.equal(YEARLY_PLAN.price, 1150);
  assert.equal(PLAN_CURRENCY, "GHS");
  assert.deepEqual(
    PAID_PLANS.map((plan) => plan.slug),
    ["weekly", "monthly", "yearly"],
  );
});

test("yearly saving is twelve monthly totals minus the yearly total", () => {
  assert.equal(yearlySavingAgainstMonthly(), 50);
  assert.equal(MONTHLY_PLAN.price * 12 - YEARLY_PLAN.price, yearlySavingAgainstMonthly());
});

test("AI and retake allowances come from the plan records", () => {
  assert.equal(WEEKLY_PLAN.aiDailyLimit, 10);
  assert.equal(MONTHLY_PLAN.aiDailyLimit, 20);
  assert.equal(YEARLY_PLAN.aiDailyLimit, 40);
  assert.equal(WEEKLY_PLAN.retakeLimit, 2);
  assert.equal(MONTHLY_PLAN.retakeLimit, 5);
  assert.equal(YEARLY_PLAN.retakeLimit, 12);
});

test("plan slugs are validated before they are used in links", () => {
  assert.equal(parsePaidPlanSlug("monthly"), "monthly");
  assert.equal(parsePaidPlanSlug("WEEKLY"), null);
  assert.equal(parsePaidPlanSlug("trial"), null);
  assert.equal(parsePaidPlanSlug("pro"), null);
  assert.equal(resolvePaidPlan("monthly")?.slug, "monthly");
  assert.equal(resolvePaidPlan("not-a-plan"), null);
  assert.equal(resolvePaidPlan("../../../etc/passwd"), null);
});

test("every plan shares the same benefit labels in the published order", () => {
  assert.deepEqual(
    [...PLAN_SHARED_BENEFITS],
    ["practice", "questions", "explanations", "mocks", "progress"],
  );
});

test("only Monthly is recommended and only Yearly advertises a saving", () => {
  assert.deepEqual(
    PAID_PLANS.filter((plan) => plan.featured).map((plan) => plan.slug),
    ["monthly"],
  );
  assert.equal(planSaving("weekly"), null);
  assert.equal(planSaving("monthly"), null);
  assert.equal(planSaving("yearly"), 50);
});

test("checkout stays gated and billing terms stay unconfirmed", () => {
  assert.equal(CHECKOUT_ENABLED, false);
  assert.equal(isCheckoutEnabled(), false);
  assert.equal(COMMERCIAL_CONFIRMATION.pricesPublishedOnSite, true);
  assert.equal(COMMERCIAL_CONFIRMATION.billingRenewalTermsConfirmed, false);
});
