import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { IMPORT_BUCKET, MAX_IMPORT_PDF_BYTES } from "@/lib/import/batch-rules";
import { importObjectPath } from "@/lib/import/import-storage";

/** Signed upload for PDFs that must bypass the ~12 MB server-action body limit. */
export async function createImportPdfSignedUpload(batchId: string, sha256: string) {
  const objectPath = importObjectPath(batchId, sha256, "pdf");
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(IMPORT_BUCKET).createSignedUploadUrl(objectPath);
  if (error || !data?.token) {
    return { ok: false as const, error: error?.message ?? "sign_failed" };
  }
  return { ok: true as const, storagePath: objectPath, token: data.token, bucket: IMPORT_BUCKET };
}

export async function downloadImportPdfForFinalize(storagePath: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(IMPORT_BUCKET).download(storagePath);
  if (error || !data) return { ok: false as const, error: "import_file_missing" };
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_IMPORT_PDF_BYTES) {
    return { ok: false as const, error: "file_too_large" };
  }
  return { ok: true as const, bytes };
}

export async function removeImportPdfObject(storagePath: string | null) {
  if (!storagePath) return { ok: true as const };
  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(IMPORT_BUCKET).remove([storagePath]);
  return error ? { ok: false as const } : { ok: true as const };
}
