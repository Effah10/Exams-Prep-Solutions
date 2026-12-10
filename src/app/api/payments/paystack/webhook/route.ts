import { NextResponse } from "next/server";

import { fulfilPaymentReference, recordProviderOutcome } from "@/lib/billing/fulfil";
import { paystackSignatureMatches } from "@/lib/billing/paystack-signature";
import { paystackSigningCredential } from "@/lib/billing/paystack-config";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature");
  if (!paystackSignatureMatches(rawBody, signature, paystackSigningCredential())) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let payload: {
    event?: string;
    data?: { id?: number | string; reference?: string; status?: string };
  };
  try {
    payload = JSON.parse(rawBody) as typeof payload;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const eventType = payload.event ?? "unknown";
  const reference = payload.data?.reference ?? "";
  const eventId = `${eventType}:${payload.data?.id ?? reference}:${reference}`;
  const admin = createSupabaseAdminClient();

  const inserted = await admin.from("payment_webhook_events").insert({
    provider: "paystack",
    event_id: eventId,
    event_type: eventType,
    payload,
    processing_status: "received",
  });

  if (inserted.error && inserted.error.code !== "23505") {
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  if (reference && (eventType === "charge.success" || eventType === "charge.failed")) {
    await fulfilPaymentReference(reference, "webhook");
  } else if (reference && eventType.includes("refund")) {
    await recordProviderOutcome(reference, "refunded", payload as Record<string, unknown>);
  } else if (reference && (eventType.includes("revers") || payload.data?.status === "reversed")) {
    await recordProviderOutcome(reference, "reversed", payload as Record<string, unknown>);
  } else if (reference) {
    await fulfilPaymentReference(reference, "webhook");
  }

  await admin
    .from("payment_webhook_events")
    .update({ processing_status: "processed", processed_at: new Date().toISOString() })
    .eq("provider", "paystack")
    .eq("event_id", eventId);

  return NextResponse.json({ ok: true });
}
