import { NextResponse } from "next/server";

import { loadTutorPdfPage } from "@/lib/tutor/knowledge/pdf-page-load.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ originalId: string; page: string }> }) {
  const { originalId, page } = await context.params;
  const pageNumber = Number(page);
  const loaded = await loadTutorPdfPage(originalId, pageNumber);
  if (!("png" in loaded)) return new NextResponse(null, { status: loaded.status });
  return new NextResponse(new Uint8Array(loaded.png), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
