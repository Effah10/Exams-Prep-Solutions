import "server-only";

import {
  appBaseUrl,
  configuredChannels,
  paystackEnvironment,
  paystackMockEnabled,
  paystackSecretKey,
} from "@/lib/billing/paystack-config";

export type PaystackVerifyResult = {
  ok: boolean;
  status: string;
  reference: string;
  amountPesewas: number;
  currency: string;
  environment: "test" | "live" | null;
  channel: string | null;
  paidAt: string | null;
  raw: Record<string, unknown>;
};

function mockStore() {
  const globalStore = globalThis as typeof globalThis & {
    __epsPaystackMock?: Map<string, PaystackVerifyResult>;
  };
  globalStore.__epsPaystackMock ??= new Map();
  return globalStore.__epsPaystackMock;
}

export function rememberMockTransaction(result: PaystackVerifyResult) {
  mockStore().set(result.reference, result);
}

export class PaystackCheckoutEmailError extends Error {}

export async function initializePaystackTransaction(input: {
  email: string;
  amountPesewas: number;
  reference: string;
  planSlug: string;
  studentId: string;
  preferredMethod?: string | null;
}) {
  if (!Number.isSafeInteger(input.amountPesewas) || input.amountPesewas <= 0) {
    throw new Error("Invalid checkout amount");
  }
  if (paystackMockEnabled()) {
    rememberMockTransaction({
      ok: false,
      status: "pending",
      reference: input.reference,
      amountPesewas: input.amountPesewas,
      currency: "GHS",
      environment: "test",
      channel: input.preferredMethod === "card" ? "card" : "mobile_money",
      paidAt: null,
      raw: { mock: true },
    });
    return {
      authorizationUrl: `/student/payments/mock-checkout?reference=${encodeURIComponent(input.reference)}`,
      reference: input.reference,
      accessCode: undefined,
    };
  }

  const channels = configuredChannels();
  const preferred = input.preferredMethod === "card" ? "card" : input.preferredMethod === "mobile_money" ? "mobile_money" : null;
  if (!preferred || !channels.includes(preferred)) throw new Error("Payment channel unavailable");

  const response = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${paystackSecretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: input.email,
      amount: input.amountPesewas,
      currency: "GHS",
      reference: input.reference,
      callback_url: `${appBaseUrl()}/student/payments/callback`,
      channels: [preferred],
      metadata: {
        student_id: input.studentId,
        plan: input.planSlug,
        environment: paystackEnvironment(),
      },
    }),
  });

  const payload = (await response.json()) as {
    status?: boolean;
    data?: { authorization_url?: string; reference?: string; access_code?: string };
    message?: string;
  };

  if (!response.ok || !payload.status || !payload.data?.authorization_url) {
    if (/invalid email address/i.test(payload.message ?? "")) throw new PaystackCheckoutEmailError();
    throw new Error(payload.message || "Paystack could not start checkout.");
  }
  const url = new URL(payload.data.authorization_url);
  if (url.origin !== "https://checkout.paystack.com" || payload.data.reference !== input.reference) {
    throw new Error("Unexpected payment provider checkout");
  }

  return {
    authorizationUrl: payload.data.authorization_url,
    reference: payload.data.reference ?? input.reference,
    accessCode: payload.data.access_code,
  };
}

export async function verifyPaystackTransaction(reference: string): Promise<PaystackVerifyResult> {
  if (paystackMockEnabled()) {
    const stored = mockStore().get(reference);
    if (!stored || stored.status === "pending") {
      const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
      const admin = createSupabaseAdminClient();
      const { data } = await admin
        .from("payments")
        .select("provider_response, total_pesewas, environment, preferred_method")
        .eq("reference", reference)
        .maybeSingle();
      const response = (data?.provider_response ?? {}) as {
        mock_status?: string;
        amount?: number;
        channel?: string;
      };
      if (data && response.mock_status) {
        return {
          ok: response.mock_status === "success",
          status: response.mock_status,
          reference,
          amountPesewas: typeof response.amount === "number" ? response.amount : data.total_pesewas ?? 0,
          currency: "GHS",
          environment: data.environment === "live" ? "live" : "test",
          channel: response.channel ?? null,
          paidAt: response.mock_status === "success" ? new Date().toISOString() : null,
          raw: { mock: true, ...response },
        };
      }
    }
    if (!stored) {
      return {
        ok: false,
        status: "abandoned",
        reference,
        amountPesewas: 0,
        currency: "GHS",
        environment: "test",
        channel: null,
        paidAt: null,
        raw: { mock: true, missing: true },
      };
    }
    return stored;
  }

  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${paystackSecretKey()}` },
    cache: "no-store",
  });
  const payload = (await response.json()) as {
    status?: boolean;
    data?: {
      status?: string;
      reference?: string;
      amount?: number;
      currency?: string;
      domain?: string;
      channel?: string;
      paid_at?: string;
    };
  };
  const data = payload.data ?? {};
  const domain = data.domain === "live" || data.domain === "test" ? data.domain : null;
  return {
    ok: Boolean(payload.status) && data.status === "success",
    status: data.status ?? "failed",
    reference: data.reference ?? reference,
    amountPesewas: typeof data.amount === "number" ? data.amount : -1,
    currency: data.currency ?? "",
    environment: domain,
    channel: data.channel ?? null,
    paidAt: data.paid_at ?? null,
    raw: (payload.data ?? {}) as Record<string, unknown>,
  };
}
