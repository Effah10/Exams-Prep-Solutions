import { NextResponse } from "next/server";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { buildTextPdf } from "@/lib/tutor/knowledge/pdf-fixture.ts";
import { renderTutorPdfPage } from "@/lib/tutor/knowledge/pdf-page.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fixture = buildTextPdf([
  [{ text: "Fixture original page 1", x: 72, y: 720 }],
  // Intentionally blank page for empty:N / confirm-blank fixture journeys.
  [],
  [{ text: "Fixture original page 3", x: 72, y: 720 }],
]);

/** Fixture picture only. It is not a stored curriculum and it is absent in production. */
export async function GET(_request: Request, context: { params: Promise<{ page: string }> }) {
  if (!allowDevFixtures()) return new NextResponse(null, { status: 404 });
  const page = Number((await context.params).page);
  const png = Number.isInteger(page) && page >= 1 ? await renderTutorPdfPage(fixture, page) : null;
  if (!png) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(png), {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" },
  });
}
