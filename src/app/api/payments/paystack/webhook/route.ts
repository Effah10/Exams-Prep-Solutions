import { NextResponse } from "next/server";

import { fulfilPaymentReference, recordProviderOutcome } from "@/lib/billing/fulfil";
import { paystackSignatureMatches } from "@/lib/billing/paystack-signature";
import { classifyPaystackEvent } from "@/lib/billing/paystack-events";
import { allowsTestPaymentFulfilment, paystackEnvironment, paystackSigningCredential } from "@/lib/billing/paystack-config";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (paystackEnvironment() === "test" && !allowsTestPaymentFulfilment()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature");
  if (!paystackSignatureMatches(rawBody, signature, paystackSigningCredential())) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let payload: Parameters<typeof classifyPaystackEvent>[0];
  try {
    payload = JSON.parse(rawBody) as typeof payload;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const event = classifyPaystackEvent(payload);
  const admin = createSupabaseAdminClient();

  const inserted = await admin.from("payment_webhook_events").insert({
    provider: "paystack",
    event_id: event.eventId,
    event_type: event.type,
    payload,
    processing_status: "received",
  });

  if (inserted.error && inserted.error.code !== "23505") {
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  try {
    if (event.action === "verify") {
      const result = await fulfilPaymentReference(event.reference, "webhook");
      if (result.reason === "fulfil_failed") {
        return NextResponse.json({ ok: false }, { status: 500 });
      }
    } else if (event.action === "refund") {
      await recordProviderOutcome(event.reference, event, payload as Record<string, unknown>);
    }
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  await admin
    .from("payment_webhook_events")
    .update({ processing_status: "processed", processed_at: new Date().toISOString() })
    .eq("provider", "paystack")
    .eq("event_id", event.eventId);

  return NextResponse.json({ ok: true });
}
