import { NextResponse } from "next/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { buildServerQuote } from "@/lib/billing/quote";

export async function POST(request: Request) {
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student" || !auth.profile.isActive) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { plan?: string; promoCode?: string } | null;
  const quoted = await buildServerQuote({
    planSlug: body?.plan,
    promoCode: typeof body?.promoCode === "string" ? body.promoCode : "",
    studentId: auth.profile.id,
  });

  if (!quoted.ok) {
    return NextResponse.json({ ok: false, reason: quoted.reason }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    quote: {
      planSlug: quoted.quote.planSlug,
      planPricePesewas: quoted.quote.planPricePesewas,
      discountPesewas: quoted.quote.discountPesewas,
      feePesewas: quoted.quote.feePesewas,
      totalPesewas: quoted.quote.totalPesewas,
      fingerprint: quoted.quote.fingerprint,
      promoCode: quoted.quote.promoCode,
      promoProblem: quoted.quote.promoProblem,
    },
  });
}
