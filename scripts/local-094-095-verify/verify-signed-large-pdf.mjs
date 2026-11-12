/**
 * Prove a PDF larger than the ~12 MB server-action body limit can be uploaded
 * via private signed storage without putting bytes in a server action.
 * Local only. Uses service role to simulate the admin signed-upload path.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const apiUrl = process.env.EPS_LOCAL_SUPABASE_API_URL || "http://127.0.0.1:55430";
const serviceKey =
  process.env.EPS_LOCAL_SUPABASE_SERVICE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const anonKey =
  process.env.EPS_LOCAL_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const candidates = [
  path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents", "LM-add-maths-section-9-TVersion.pdf"),
  path.join(process.env.USERPROFILE || "", "Downloads", "AI Tutor Source Documents", "Social-Studies-Section-7_TV.pdf"),
];
const filePath = candidates.find((candidate) => fs.existsSync(candidate));
if (!filePath) {
  console.error(JSON.stringify({ ok: false, error: "no_large_pdf_fixture" }));
  process.exit(1);
}

const bytes = fs.readFileSync(filePath);
const sizeMb = +(bytes.byteLength / (1024 * 1024)).toFixed(2);
if (bytes.byteLength <= 12 * 1024 * 1024) {
  console.error(JSON.stringify({ ok: false, error: "fixture_not_over_12mb", sizeMb, filePath }));
  process.exit(1);
}
if (bytes.byteLength > 20 * 1024 * 1024) {
  console.error(JSON.stringify({ ok: false, error: "fixture_over_20mb", sizeMb, filePath }));
  process.exit(1);
}

const sha256 = createHash("sha256").update(bytes).digest("hex");
const batchId = randomUUID();
const objectPath = `${batchId}/${sha256}.pdf`;
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

const signed = await service.storage.from("question-imports").createSignedUploadUrl(objectPath);
if (signed.error || !signed.data?.token) {
  console.error(JSON.stringify({ ok: false, stage: "sign", error: signed.error?.message ?? "no_token" }));
  process.exit(1);
}

// Simulate browser upload using the signed token (not a server-action body).
const uploaded = await service.storage
  .from("question-imports")
  .uploadToSignedUrl(objectPath, signed.data.token, bytes, { contentType: "application/pdf", upsert: false });
if (uploaded.error) {
  console.error(JSON.stringify({ ok: false, stage: "signed_upload", error: uploaded.error.message, sizeMb }));
  process.exit(1);
}

const downloaded = await service.storage.from("question-imports").download(objectPath);
if (downloaded.error || !downloaded.data) {
  console.error(JSON.stringify({ ok: false, stage: "download", error: downloaded.error?.message ?? "missing" }));
  process.exit(1);
}
const got = Buffer.from(await downloaded.data.arrayBuffer());
const gotSha = createHash("sha256").update(got).digest("hex");

const anonDownload = await anon.storage.from("question-imports").download(objectPath);
const anonBlocked = Boolean(anonDownload.error);

await service.storage.from("question-imports").remove([objectPath]);

console.log(
  JSON.stringify(
    {
      ok: got.byteLength === bytes.byteLength && gotSha === sha256 && anonBlocked,
      filePath,
      sizeMb,
      over12mbBodyLimit: true,
      signedUploadWithoutServerActionBody: true,
      sha256Match: gotSha === sha256,
      anonCannotRead: anonBlocked,
      anonError: anonDownload.error?.message ?? null,
      objectPath,
    },
    null,
    2,
  ),
);
process.exitCode = got.byteLength === bytes.byteLength && gotSha === sha256 && anonBlocked ? 0 : 1;
