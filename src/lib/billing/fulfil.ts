import "server-only";

import { allowsTestPaymentFulfilment, paystackEnvironment } from "@/lib/billing/paystack-config";
import { verifyPaystackTransaction } from "@/lib/billing/paystack-client";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type FulfilResult = {
  ok: boolean;
  status: string;
  reason?: string;
  paymentId?: string;
  reference?: string;
  pending?: boolean;
};

function outcomeFromProvider(status: string) {
  if (status === "success") return "success";
  if (status === "abandoned") return "abandoned";
  if (status === "reversed") return "reversed";
  if (status === "refunded" || status === "refund") return "refunded";
  if (status === "failed") return "failed";
  if (status === "ongoing" || status === "pending" || status === "processing" || status === "queued") return "pending";
  return "pending";
}

/**
 * Shared fulfilment for callback verification, webhooks and reconciliation.
 * The browser redirect alone never grants access.
 */
export async function fulfilPaymentReference(reference: string, source: "callback" | "webhook" | "reconcile"): Promise<FulfilResult> {
  const admin = createSupabaseAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("id, reference, student_id, status, total_pesewas, currency, environment, fulfilled_at")
    .eq("reference", reference)
    .maybeSingle();

  if (!payment) {
    return { ok: false, status: "missing", reason: "unknown_reference", reference };
  }
  if (payment.environment !== "test" && payment.environment !== "live") {
    return { ok: false, status: "rejected", reason: "invalid_environment", reference };
  }
  if (payment.environment !== paystackEnvironment()) {
    return { ok: false, status: "rejected", reason: "environment_mismatch", reference };
  }
  if (payment.environment === "test" && !allowsTestPaymentFulfilment()) {
    return { ok: false, status: "rejected", reason: "test_database_not_isolated", reference };
  }

  if (payment.status === "refunded" || payment.status === "reversed") {
    return { ok: true, status: payment.status, paymentId: payment.id, reference };
  }

  if (payment.total_pesewas === 0 && payment.status === "success") {
    return { ok: true, status: "success", paymentId: payment.id, reference };
  }

  const verified = await verifyPaystackTransaction(reference);
  if (verified.reference !== reference) {
    return { ok: false, status: payment.status, reason: "reference_mismatch", paymentId: payment.id, reference };
  }
  if (!verified.environment) {
    return { ok: false, status: "rejected", reason: "invalid_environment", reference };
  }
  if (verified.environment !== payment.environment) {
    return { ok: false, status: "rejected", reason: "environment_mismatch", reference };
  }

  const outcome = outcomeFromProvider(verified.status);
  if (outcome === "pending") {
    return { ok: true, status: "pending", pending: true, paymentId: payment.id, reference };
  }

  if (outcome === "success") {
    if (verified.currency !== "GHS" || payment.currency !== "GHS") {
      return { ok: false, status: "rejected", reason: "currency_mismatch", paymentId: payment.id, reference };
    }
    if (verified.amountPesewas !== payment.total_pesewas) {
      await admin.rpc("billing_fulfill_payment", {
        p_reference: reference,
        p_outcome: "success",
        p_amount_pesewas: verified.amountPesewas,
        p_currency: verified.currency,
        p_environment: verified.environment,
        p_channel: verified.channel,
        p_paid_at: verified.paidAt,
        p_provider_response: { source, verified: verified.raw },
      });
      return { ok: false, status: payment.status, reason: "amount_mismatch", paymentId: payment.id, reference };
    }
  }

  const { data, error } = await admin.rpc("billing_fulfill_payment", {
    p_reference: reference,
    p_outcome: outcome,
    p_amount_pesewas: outcome === "success" ? verified.amountPesewas : payment.total_pesewas ?? 0,
    p_currency: verified.currency || payment.currency,
    p_environment: verified.environment,
    p_channel: verified.channel,
    p_paid_at: verified.paidAt,
    p_provider_response: { source, verified: verified.raw },
  });

  if (error) {
    return { ok: false, status: payment.status, reason: "fulfil_failed", paymentId: payment.id, reference };
  }

  const result = (data ?? {}) as { ok?: boolean; status?: string; reason?: string; paymentId?: string };
  return {
    ok: result.ok === true,
    status: result.status ?? outcome,
    reason: result.reason,
    paymentId: result.paymentId ?? payment.id,
    reference,
  };
}

export async function fulfilZeroValuePayment(reference: string) {
  const admin = createSupabaseAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("reference, total_pesewas, currency, environment")
    .eq("reference", reference)
    .maybeSingle();
  if (!payment || payment.total_pesewas !== 0) {
    return { ok: false, status: "rejected", reason: "not_zero_value", reference };
  }
  if (payment.environment === "test" && !allowsTestPaymentFulfilment()) {
    return { ok: false, status: "rejected", reason: "test_database_not_isolated", reference };
  }
  if (payment.environment !== "test" && payment.environment !== "live") {
    return { ok: false, status: "rejected", reason: "invalid_environment", reference };
  }
  if (payment.environment !== paystackEnvironment()) {
    return { ok: false, status: "rejected", reason: "environment_mismatch", reference };
  }
  const { data, error } = await admin.rpc("billing_fulfill_payment", {
    p_reference: reference,
    p_outcome: "success",
    p_amount_pesewas: 0,
    p_currency: payment.currency,
    p_environment: payment.environment,
    p_channel: "zero_value",
    p_paid_at: new Date().toISOString(),
    p_provider_response: { zero_value: true },
  });
  if (error) return { ok: false, status: "failed", reason: "fulfil_failed", reference };
  const result = (data ?? {}) as { ok?: boolean; status?: string; reason?: string };
  return { ok: result.ok === true, status: result.status ?? "success", reason: result.reason, reference };
}

export async function recordProviderOutcome(
  reference: string,
  refund: { amount: number; currency: string; environment: "test" | "live" },
  raw: Record<string, unknown>,
) {
  if (refund.environment === "test" && !allowsTestPaymentFulfilment()) return;
  if (refund.environment !== paystackEnvironment()) return;
  const admin = createSupabaseAdminClient();
  const { data: payment, error } = await admin
    .from("payments")
    .select("total_pesewas, currency, environment")
    .eq("reference", reference)
    .maybeSingle();
  if (error) throw error;
  // Partial refunds require reconciliation. Only full refunds revoke access.
  if (!payment || payment.total_pesewas !== refund.amount ||
      payment.currency !== refund.currency || payment.environment !== refund.environment) return;
  const result = await admin.rpc("billing_fulfill_payment", {
    p_reference: reference,
    p_outcome: "refunded",
    p_amount_pesewas: refund.amount,
    p_currency: refund.currency,
    p_environment: refund.environment,
    p_channel: null,
    p_paid_at: new Date().toISOString(),
    p_provider_response: raw,
  });
  if (result.error) throw result.error;
}
