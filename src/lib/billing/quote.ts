import "server-only";

import { resolvePaidPlan, type PaidPlanSlug } from "@/lib/billing/plans";
import {
  discountPesewas,
  ghsToPesewas,
  quoteFingerprint,
  quoteMoney,
  type QuoteMoney,
} from "@/lib/billing/money";
import { feeConfig } from "@/lib/billing/paystack-config";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const QUOTE_TTL_MS = 15 * 60 * 1000;

export type PromoProblem = "invalid" | "expired" | "exhausted" | "ineligible";

export type ServerQuote = QuoteMoney & {
  planSlug: PaidPlanSlug;
  planId: string;
  planName: string;
  promoCode: string | null;
  promotionId: string | null;
  fingerprint: string;
  expiresAt: string;
  promoProblem: PromoProblem | null;
};

type CampaignRow = {
  id: string;
  code: string;
  discount_type: "percent" | "fixed";
  percent_off: number | string | null;
  amount_off_pesewas: number | null;
  eligible_plans: string[] | null;
  starts_at: string;
  ends_at: string | null;
  usage_limit: number | null;
  per_student_limit: number | null;
  status: string;
};

export async function planIdForSlug(slug: PaidPlanSlug) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("subscription_plans")
    .select("id, slug, name, price, is_active")
    .eq("slug", slug)
    .maybeSingle();
  if (error || !data?.id || data.is_active === false) return null;
  return data as { id: string; slug: string; name: string; price: number | string; is_active: boolean };
}

async function usageCounts(promotionId: string, studentId: string | null) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("promotion_reservations")
    .select("student_id, status, expires_at")
    .eq("promotion_id", promotionId);
  const now = Date.now();
  const active = (data ?? []).filter((row) => {
    if (row.status === "redeemed" || row.status === "honoured_late") return true;
    return row.status === "reserved" && new Date(row.expires_at).getTime() > now;
  });
  return {
    overall: active.length,
    student: studentId ? active.filter((row) => row.student_id === studentId).length : 0,
  };
}

export async function buildServerQuote(input: {
  planSlug: string | null | undefined;
  promoCode?: string | null;
  studentId?: string | null;
}): Promise<{ ok: true; quote: ServerQuote } | { ok: false; reason: string }> {
  const plan = resolvePaidPlan(input.planSlug);
  if (!plan) return { ok: false, reason: "invalid_plan" };

  let stored: Awaited<ReturnType<typeof planIdForSlug>>;
  try {
    stored = await planIdForSlug(plan.slug);
  } catch {
    return { ok: false, reason: "invalid_plan" };
  }
  if (!stored) return { ok: false, reason: "invalid_plan" };

  // Catalogue prices are the server source of truth. Database price is checked
  // against the same catalogue so a stale row cannot change the charged amount.
  const planPricePesewas = ghsToPesewas(plan.price);
  const storedPesewas = ghsToPesewas(Number(stored.price));
  if (storedPesewas !== planPricePesewas) {
    return { ok: false, reason: "price_mismatch" };
  }

  let discount = 0;
  let promotionId: string | null = null;
  let promoCode: string | null = null;
  let promoProblem: PromoProblem | null = null;
  const rawCode = input.promoCode?.trim() ?? "";

  if (rawCode) {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from("promotion_campaigns")
      .select("id, code, discount_type, percent_off, amount_off_pesewas, eligible_plans, starts_at, ends_at, usage_limit, per_student_limit, status")
      .ilike("code", rawCode)
      .maybeSingle();
    const campaign = data as CampaignRow | null;
    const now = Date.now();

    if (!campaign) {
      promoProblem = "invalid";
    } else if (campaign.status === "paused") {
      promoProblem = "invalid";
    } else if (
      campaign.status === "expired" ||
      new Date(campaign.starts_at).getTime() > now ||
      (campaign.ends_at && new Date(campaign.ends_at).getTime() <= now)
    ) {
      promoProblem = "expired";
    } else if (!(campaign.eligible_plans ?? []).includes(plan.slug)) {
      promoProblem = "ineligible";
    } else {
      const counts = await usageCounts(campaign.id, input.studentId ?? null);
      if (campaign.usage_limit !== null && counts.overall >= campaign.usage_limit) {
        promoProblem = "exhausted";
      } else if (
        input.studentId &&
        campaign.per_student_limit !== null &&
        counts.student >= campaign.per_student_limit
      ) {
        promoProblem = "exhausted";
      } else {
        discount = discountPesewas({
          planPricePesewas,
          discountType: campaign.discount_type,
          percentOff: campaign.percent_off === null ? null : Number(campaign.percent_off),
          amountOffPesewas: campaign.amount_off_pesewas,
        });
        promotionId = campaign.id;
        promoCode = campaign.code;
      }
    }
  }

  let money: QuoteMoney;
  try {
    money = quoteMoney(planPricePesewas, discount, feeConfig());
  } catch {
    return { ok: false, reason: "fee_rate_unconfirmed" };
  }

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();
  return {
    ok: true,
    quote: {
      ...money,
      planSlug: plan.slug,
      planId: stored.id,
      planName: stored.name,
      promoCode,
      promotionId,
      promoProblem,
      expiresAt,
      fingerprint: quoteFingerprint({
        planSlug: plan.slug,
        planPricePesewas: money.planPricePesewas,
        discountPesewas: money.discountPesewas,
        feePesewas: money.feePesewas,
        totalPesewas: money.totalPesewas,
        promoCode,
        feePolicy: money.feePolicy,
      }),
    },
  };
}
