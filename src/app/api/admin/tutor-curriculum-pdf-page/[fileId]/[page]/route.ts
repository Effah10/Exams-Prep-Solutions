import { NextResponse } from "next/server";

import { loadTutorCurriculumPdfPage } from "@/lib/tutor/knowledge/pdf-page-load.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Authenticated original-page PNG for any absolute page in a curriculum PDF. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ fileId: string; page: string }> },
) {
  const { fileId, page } = await context.params;
  const pageNumber = Number(page);
  const loaded = await loadTutorCurriculumPdfPage(fileId, pageNumber);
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
