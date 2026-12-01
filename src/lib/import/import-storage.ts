import "server-only";

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { IMPORT_BUCKET, MAX_IMPORT_BYTES, MAX_IMPORT_PDF_BYTES } from "@/lib/import/batch-rules";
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

export function importObjectPath(batchId: string, sha256: string, kind: "docx" | "pdf" = "docx") {
  return `${batchId}/${sha256}.${kind}`;
}

export async function uploadImportSource(
  batchId: string,
  sha256: string,
  bytes: Uint8Array,
  kind: "docx" | "pdf" = "docx",
) {
  const limit = kind === "pdf" ? MAX_IMPORT_PDF_BYTES : MAX_IMPORT_BYTES;
  if (bytes.byteLength > limit) throw new Error("file_too_large");
  const objectPath = importObjectPath(batchId, sha256, kind);
  if (harnessStorageEnabled()) {
    const target = harnessFile(objectPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return objectPath;
  }
  const admin = createSupabaseAdminClient();
  const contentType =
    kind === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const { error } = await admin.storage.from(IMPORT_BUCKET).upload(objectPath, bytes, {
    contentType,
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

export function safeImportFilename(name: string, kind: "docx" | "pdf") {
  const base = name.split(/[/\\]/).pop()?.trim() || (kind === "pdf" ? "upload.pdf" : "upload.docx");
  const lower = base.toLowerCase();
  if (kind === "pdf") return lower.endsWith(".pdf") ? base : `${base}.pdf`;
  return lower.endsWith(".docx") ? base : `${base}.docx`;
}

export function importAssetObjectPath(batchId: string, itemId: string, assetId: string, mime: string) {
  const ext =
    mime === "image/png"
      ? "png"
      : mime === "image/jpeg"
        ? "jpg"
        : mime === "image/gif"
          ? "gif"
          : mime === "image/bmp"
            ? "bmp"
            : mime === "image/svg+xml"
              ? "svg"
              : "bin";
  const safeId = assetId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  return `${batchId}/assets/${itemId}/${safeId}.${ext}`;
}

export async function uploadImportAsset(objectPath: string, bytes: Uint8Array, contentType: string) {
  if (harnessStorageEnabled()) {
    const target = harnessFile(objectPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return objectPath;
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.storage.from(IMPORT_BUCKET).upload(objectPath, bytes, {
    contentType,
    upsert: true,
  });
  if (error) throw new Error(error.message);
  return objectPath;
}

export async function signImportAsset(objectPath: string, expiresIn = 60 * 60) {
  if (harnessStorageEnabled()) {
    return `/api/dev/import-asset?path=${encodeURIComponent(objectPath)}`;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage.from(IMPORT_BUCKET).createSignedUrl(objectPath, expiresIn);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? "sign_failed");
  return data.signedUrl;
}
