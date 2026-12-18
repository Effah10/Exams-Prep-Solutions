import { NextResponse } from "next/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { rememberMockTransaction } from "@/lib/billing/paystack-client";
import { paystackMockEnabled } from "@/lib/billing/paystack-config";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  if (!paystackMockEnabled()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student") {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { reference?: string; outcome?: string } | null;
  const reference = body?.reference ?? "";
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("payments")
    .select("student_id, total_pesewas, preferred_method, environment")
    .eq("reference", reference)
    .maybeSingle();
  if (!data || data.student_id !== auth.profile.id) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  const outcome = body?.outcome ?? "pending";
  const status = outcome === "success" ? "success" : outcome === "abandoned" ? "abandoned" : outcome === "failed" ? "failed" : "pending";
  await admin
    .from("payments")
    .update({
      provider_response: {
        mock: true,
        mock_status: status,
        amount: data.total_pesewas ?? 0,
        channel: data.preferred_method === "card" ? "card" : "mobile_money",
      },
    })
    .eq("reference", reference)
    .eq("student_id", auth.profile.id);

  rememberMockTransaction({
    ok: outcome === "success",
    status: outcome === "success" ? "success" : outcome === "abandoned" ? "abandoned" : outcome === "failed" ? "failed" : "pending",
    reference,
    amountPesewas: data.total_pesewas ?? 0,
    currency: "GHS",
    environment: data.environment === "live" ? "live" : "test",
    channel: data.preferred_method === "card" ? "card" : "mobile_money",
    paidAt: outcome === "success" ? new Date().toISOString() : null,
    raw: { mock: true, outcome },
  });

  return NextResponse.json({ ok: true, mocked: true });
}
