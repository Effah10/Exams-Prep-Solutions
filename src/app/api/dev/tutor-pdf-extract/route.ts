import { NextResponse } from "next/server";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { buildTextPdf } from "@/lib/tutor/knowledge/pdf-fixture.ts";
import { extractTutorPdf } from "@/lib/tutor/knowledge/pdf-extract.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fixture = buildTextPdf([
  [{ text: "Fixture original page 1", x: 72, y: 720 }],
  [{ text: "Fixture original page 2", x: 72, y: 720 }],
]);

/** Fixture extraction only. It is not a stored curriculum and it is absent unless fixtures are enabled. */
export async function GET(request: Request) {
  if (!allowDevFixtures()) return new NextResponse(null, { status: 404 });
  const mode = new URL(request.url).searchParams.get("case");
  const bytes = mode === "malformed" ? Buffer.from("not a pdf") : fixture;
  const extracted = mode === "range"
    ? await extractTutorPdf(fixture, { pageStart: 5, pageEnd: 9 })
    : await extractTutorPdf(bytes);
  if (!extracted.ok) return NextResponse.json({ ok: false, code: extracted.code });
  return NextResponse.json({ ok: true, text: extracted.text });
}
