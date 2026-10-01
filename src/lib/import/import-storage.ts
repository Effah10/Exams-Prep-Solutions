import "server-only";

import { createHash } from "node:crypto";

import { IMPORT_BUCKET, MAX_IMPORT_BYTES } from "@/lib/import/batch-rules";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export function sha256Hex(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function importObjectPath(batchId: string, sha256: string) {
  return `${batchId}/${sha256}.docx`;
}

export async function uploadImportSource(batchId: string, sha256: string, bytes: Uint8Array, filename: string) {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error("file_too_large");
  const admin = createSupabaseAdminClient();
  const path = importObjectPath(batchId, sha256);
  const { error } = await admin.storage.from(IMPORT_BUCKET).upload(path, bytes, {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return path;
}

export async function downloadImportSource(path: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(IMPORT_BUCKET).download(path);
  if (error || !data) throw new Error("import_file_missing");
  return new Uint8Array(await data.arrayBuffer());
}

export async function removeImportSource(path: string | null) {
  if (!path) return;
  const admin = createSupabaseAdminClient();
  await admin.storage.from(IMPORT_BUCKET).remove([path]);
}

export function safeDocxFilename(name: string) {
  const base = name.split(/[/\\]/).pop()?.trim() ?? "upload.docx";
  return base.toLowerCase().endsWith(".docx") ? base : `${base}.docx`;
}
