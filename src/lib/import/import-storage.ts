import "server-only";

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { IMPORT_BUCKET, MAX_IMPORT_BYTES } from "@/lib/import/batch-rules";
import { isImportHarnessActive } from "@/lib/import/harness-flags";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function harnessStorageEnabled() {
  return isImportHarnessActive();
}

function harnessFile(objectPath: string) {
  const root = path.join(process.cwd(), "scripts", "local-026-save-verify", "storage");
  const target = path.resolve(root, objectPath);
  if (!target.startsWith(root)) throw new Error("invalid_import_path");
  return target;
}

export function sha256Hex(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function importObjectPath(batchId: string, sha256: string) {
  return `${batchId}/${sha256}.docx`;
}

export async function uploadImportSource(batchId: string, sha256: string, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error("file_too_large");
  const objectPath = importObjectPath(batchId, sha256);
  if (harnessStorageEnabled()) {
    const target = harnessFile(objectPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return objectPath;
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(IMPORT_BUCKET).upload(objectPath, bytes, {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (error) {
    const failure = new Error(error.message);
    if (error.name) failure.name = error.name;
    throw failure;
  }
  return objectPath;
}

export async function downloadImportSource(objectPath: string) {
  if (harnessStorageEnabled()) {
    const target = harnessFile(objectPath);
    if (!fs.existsSync(target)) throw new Error("import_file_missing");
    return new Uint8Array(fs.readFileSync(target));
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(IMPORT_BUCKET).download(objectPath);
  if (error || !data) throw new Error("import_file_missing");
  return new Uint8Array(await data.arrayBuffer());
}

export async function removeImportSource(objectPath: string | null): Promise<{ ok: true } | { ok: false }> {
  if (!objectPath) return { ok: true };
  if (harnessStorageEnabled()) {
    try {
      const target = harnessFile(objectPath);
      fs.rmSync(target, { force: true });
      const parent = path.dirname(target);
      if (fs.existsSync(parent) && fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(IMPORT_BUCKET).remove([objectPath]);
  return error ? { ok: false } : { ok: true };
}

export function safeDocxFilename(name: string) {
  const base = name.split(/[/\\]/).pop()?.trim() ?? "upload.docx";
  return base.toLowerCase().endsWith(".docx") ? base : `${base}.docx`;
}
