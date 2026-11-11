import "server-only";

import { createHash } from "node:crypto";

import { evaluateAdminAccess } from "@/lib/auth/portal-policy";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tutorCurriculumObjectStore } from "@/lib/tutor/knowledge/curriculum-storage.ts";
import { renderTutorPdfPage, tutorPdfPageDecision, type TutorPdfLocation } from "@/lib/tutor/knowledge/pdf-page.ts";

const files = new Map<string, Uint8Array>();

function remember(sha: string, bytes: Uint8Array) {
  const found = files.get(sha);
  if (found) return found;
  if (files.size >= 2) files.delete(files.keys().next().value ?? "");
  files.set(sha, bytes);
  return bytes;
}

function locationFrom(value: unknown): TutorPdfLocation & { sha256: string | null; storagePath: string | null } {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const kind = row.kind === "bytes" || row.kind === "object" ? row.kind : "none";
  const numberOrNull = (item: unknown) => typeof item === "number" && Number.isInteger(item) ? item : null;
  return {
    kind,
    sha256: typeof row.sha256 === "string" ? row.sha256 : null,
    rangeStart: numberOrNull(row.rangeStart),
    rangeEnd: numberOrNull(row.rangeEnd),
    pageCount: numberOrNull(row.pageCount),
    storagePath: typeof row.storagePath === "string" ? row.storagePath : null,
  };
}

/** Loads and renders one page after the caller's content.view check. It does not return the PDF. */
export async function loadTutorPdfPage(originalId: string, page: number): Promise<{ png: Buffer } | { status: 401 | 403 | 404 }> {
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return { status: 404 };
  const auth = await getOptionalAuth();
  if (evaluateAdminAccess(auth) !== "ok") return { status: 401 };
  const supabase = await createSupabaseServerClient();
  const located = await supabase.rpc("admin_locate_tutor_pdf", { p_original_id: originalId });
  if (located.error) return { status: located.error.message.includes("TUTOR_FORBIDDEN") ? 403 : 404 };
  const location = locationFrom(located.data);
  if (tutorPdfPageDecision(location, page) !== "ok" || !location.sha256) return { status: 404 };

  let bytes = files.get(location.sha256) ?? null;
  if (!bytes && location.kind === "object") {
    if (!location.storagePath) return { status: 404 };
    const downloaded = await tutorCurriculumObjectStore().get(location.storagePath);
    if (!downloaded) return { status: 404 };
    const sha = createHash("sha256").update(downloaded).digest("hex");
    if (sha !== location.sha256) return { status: 404 };
    bytes = remember(location.sha256, downloaded);
  }
  if (!bytes && location.kind === "bytes") {
    const encoded = await supabase.rpc("admin_read_tutor_pdf_bytes", { p_original_id: originalId });
    if (encoded.error || typeof encoded.data !== "string") return { status: encoded.error?.message.includes("TUTOR_FORBIDDEN") ? 403 : 404 };
    const decoded = Buffer.from(encoded.data, "base64");
    const sha = createHash("sha256").update(decoded).digest("hex");
    if (sha !== location.sha256) return { status: 404 };
    bytes = remember(location.sha256, decoded);
  }
  if (!bytes) return { status: 404 };
  const png = await renderTutorPdfPage(bytes, page);
  return png ? { png } : { status: 404 };
}

/**
 * Renders one absolute PDF page from the stored curriculum file.
 * Fragment originals (e.g. 381–385) do not clamp this view.
 */
export async function loadTutorCurriculumPdfPage(
  curriculumFileId: string,
  page: number,
): Promise<{ png: Buffer } | { status: 401 | 403 | 404 }> {
  if (!/^[0-9a-f-]{36}$/i.test(curriculumFileId)) return { status: 404 };
  const auth = await getOptionalAuth();
  if (evaluateAdminAccess(auth) !== "ok") return { status: 401 };
  const supabase = await createSupabaseServerClient();
  const located = await supabase.rpc("admin_locate_tutor_curriculum_pdf", {
    p_curriculum_file_id: curriculumFileId,
  });
  if (located.error) return { status: located.error.message.includes("TUTOR_FORBIDDEN") ? 403 : 404 };
  const location = locationFrom(located.data);
  if (tutorPdfPageDecision(location, page) !== "ok" || !location.sha256 || !location.storagePath) {
    return { status: 404 };
  }
  let bytes = files.get(location.sha256) ?? null;
  if (!bytes) {
    const downloaded = await tutorCurriculumObjectStore().get(location.storagePath);
    if (!downloaded) return { status: 404 };
    const sha = createHash("sha256").update(downloaded).digest("hex");
    if (sha !== location.sha256) return { status: 404 };
    bytes = remember(location.sha256, downloaded);
  }
  const png = await renderTutorPdfPage(bytes, page);
  return png ? { png } : { status: 404 };
}
