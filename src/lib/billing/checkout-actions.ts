"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";

import { requireStudent } from "@/lib/auth/require-student";
import { fulfilPaymentReference, fulfilZeroValuePayment } from "@/lib/billing/fulfil";
import { initializePaystackTransaction, PaystackCheckoutEmailError } from "@/lib/billing/paystack-client";
import { checkoutDisabledReason, paystackEnvironment } from "@/lib/billing/paystack-config";
import { buildServerQuote } from "@/lib/billing/quote";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CheckoutActionState = {
  error?: string;
  promoProblem?: string;
  requote?: boolean;
  totalPesewas?: number;
  authorizationUrl?: string;
  accessCode?: string;
  reference?: string;
};

function newReference() {
  return `EPS-${Date.now()}-${randomBytes(6).toString("hex")}`;
}

export async function previewCheckoutQuote(planSlug: string, promoCode: string) {
  const { profile } = await requireStudent();
  return buildServerQuote({ planSlug, promoCode, studentId: profile.id });
}

export async function startCheckoutAction(
  _previous: CheckoutActionState,
  formData: FormData,
): Promise<CheckoutActionState> {
  const { user, profile } = await requireStudent();
  const planSlug = String(formData.get("plan") ?? "");
  const promoCode = String(formData.get("promoCode") ?? "").trim();
  const approvedRaw = String(formData.get("approvedTotalPesewas") ?? "");
  const approvedTotal = approvedRaw === "" ? null : Number(approvedRaw);
  const preferredMethod = String(formData.get("method") ?? "mobile_money");
  const campaign = String(formData.get("campaign") ?? "").trim().slice(0, 80);

  const disabledReason = checkoutDisabledReason(user.email);
  if (disabledReason) {
    console.info("[billing] Checkout denied", { reason: disabledReason, mode: paystackEnvironment() });
    return { error: "checkout_disabled" };
  }
  if (!user.email) {
    return { error: "email_required" };
  }
  if (/\.(?:test|invalid|localhost)$/i.test(user.email)) {
    return { error: "payment_email_invalid" };
  }

  const environment = paystackEnvironment();
  if (environment === "test" && !(await isApprovedBillingTester(profile.id))) {
    return { error: "checkout_disabled" };
  }
  const quoted = await buildServerQuote({ planSlug, promoCode, studentId: profile.id });
  if (!quoted.ok) return { error: quoted.reason };
  if (quoted.quote.promoProblem) {
    return { error: "promo", promoProblem: quoted.quote.promoProblem, requote: true, totalPesewas: quoted.quote.totalPesewas };
  }
  if (environment === "test" && quoted.quote.promotionId) return { error: "checkout_disabled" };

  if (approvedTotal !== null && Number.isFinite(approvedTotal) && approvedTotal !== quoted.quote.totalPesewas) {
    return { error: "quote_changed", requote: true, totalPesewas: quoted.quote.totalPesewas };
  }

  const admin = createSupabaseAdminClient();
  const findPending = () => admin
    .from("payments")
    .select("reference")
    .eq("student_id", profile.id)
    .eq("provider", "paystack")
    .eq("environment", environment)
    .eq("status", "pending")
    .not("quote_fingerprint", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: openPending, error: pendingError } = await findPending();
  if (pendingError) return { error: "create_failed" };

  if (openPending?.reference) {
    return {
      error: "payment_pending",
      reference: openPending.reference,
    };
  }

  const reference = newReference();
  const { data: inserted, error: insertError } = await admin
    .from("payments")
    .insert({
      student_id: profile.id,
      plan_id: quoted.quote.planId,
      provider: "paystack",
      reference,
      amount: Math.max(quoted.quote.totalPesewas / 100, 0),
      currency: "GHS",
      status: "pending",
      environment,
      plan_price_pesewas: quoted.quote.planPricePesewas,
      discount_pesewas: quoted.quote.discountPesewas,
      fee_pesewas: quoted.quote.feePesewas,
      total_pesewas: quoted.quote.totalPesewas,
      fee_policy: quoted.quote.feePolicy,
      promo_code: quoted.quote.promoCode,
      promotion_id: quoted.quote.promotionId,
      quote_expires_at: quoted.quote.expiresAt,
      quote_fingerprint: quoted.quote.fingerprint,
      preferred_method: preferredMethod === "card" ? "card" : "mobile_money",
      quote_breakdown: {
        plan: quoted.quote.planSlug,
        planPricePesewas: quoted.quote.planPricePesewas,
        discountPesewas: quoted.quote.discountPesewas,
        feePesewas: quoted.quote.feePesewas,
        totalPesewas: quoted.quote.totalPesewas,
        feePolicy: quoted.quote.feePolicy,
        promoCode: quoted.quote.promoCode,
      },
      provider_response: {},
    })
    .select("id")
    .single();

  if (insertError || !inserted) {
    if (insertError?.code === "23505") {
      const { data: current } = await findPending();
      if (current) return { error: "payment_pending", reference: current.reference };
    }
    return { error: "create_failed" };
  }

  if (campaign) {
    await admin.from("payment_attributions").insert({
      payment_id: inserted.id,
      campaign_code: campaign,
      source: "checkout",
    });
  }

  if (quoted.quote.promoCode) {
    const reserved = await admin.rpc("billing_reserve_promotion", {
      p_payment_id: inserted.id,
      p_student_id: profile.id,
      p_code: quoted.quote.promoCode,
      p_plan_slug: quoted.quote.planSlug,
      p_discount_pesewas: quoted.quote.discountPesewas,
      p_expires_at: quoted.quote.expiresAt,
    });
    const reservation = (reserved.data ?? {}) as { ok?: boolean; reason?: string };
    if (reserved.error || reservation.ok !== true) {
      await admin.from("payments").update({ status: "abandoned", failure_reason: "promo_unavailable" }).eq("id", inserted.id);
      return { error: "promo", promoProblem: reservation.reason ?? "exhausted", requote: true };
    }
  }

  if (quoted.quote.totalPesewas === 0) {
    const fulfilled = await fulfilZeroValuePayment(reference);
    if (!fulfilled.ok) return { error: "zero_value_failed", reference };
    redirect(`/student/payments/receipt/${encodeURIComponent(reference)}`);
  }

  try {
    const started = await initializePaystackTransaction({
      email: user.email,
      amountPesewas: quoted.quote.totalPesewas,
      reference,
      planSlug: quoted.quote.planSlug,
      studentId: profile.id,
      preferredMethod: preferredMethod === "card" ? "card" : "mobile_money",
    });
    const saved = await admin
      .from("payments")
      .update({
        authorization_url: started.authorizationUrl,
        initialized_at: new Date().toISOString(),
      })
      .eq("id", inserted.id)
      .eq("student_id", profile.id);
    if (saved.error) throw saved.error;
    return { authorizationUrl: started.authorizationUrl, accessCode: started.accessCode, reference };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    await admin.from("payments").update({ status: "failed", failure_reason: "initialize_failed" }).eq("id", inserted.id);
    await admin.rpc("billing_release_promotion", { p_payment_id: inserted.id });
    return { error: error instanceof PaystackCheckoutEmailError ? "payment_email_invalid" : "initialize_failed" };
  }
}

function isRedirectError(error: unknown) {
  return Boolean(
    error &&
      typeof error === "object" &&
      "digest" in error &&
      String((error as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT"),
  );
}

export async function checkPaymentStatusAction(reference: string) {
  const { profile } = await requireStudent();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status")
    .eq("reference", reference)
    .maybeSingle();
  if (!data || data.student_id !== profile.id) {
    return { ok: false, status: "missing" };
  }
  const result = await fulfilPaymentReference(reference, "reconcile");
  return result;
}

export async function markCheckoutCancelled(reference: string) {
  const { profile } = await requireStudent();
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("payments")
    .select("id, student_id, status, fulfilled_at")
    .eq("reference", reference)
    .maybeSingle();
  if (!data || data.student_id !== profile.id || data.fulfilled_at || data.status === "success") {
    return { ok: false };
  }
  const result = await fulfilPaymentReference(reference, "reconcile");
  if (result.status === "success" || result.pending) return result;
  return result;
}
