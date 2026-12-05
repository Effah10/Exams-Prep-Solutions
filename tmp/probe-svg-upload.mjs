import { createClient } from "@supabase/supabase-js";

const API = "http://127.0.0.1:55430";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><text>2Ohm</text></svg>';
const up = await service.storage.from("question-imports").upload("probe-q3/test.svg", Buffer.from(svg), {
  contentType: "image/svg+xml",
  upsert: true,
});
console.log("svg upload", up);
const upPng = await service.storage.from("question-imports").upload("probe-q3/test.bin", Buffer.from(svg), {
  contentType: "application/octet-stream",
  upsert: true,
});
console.log("bin upload", upPng);
const list = await service.storage.from("question-imports").list("probe-q3");
console.log("list", list);
const buckets = await service.storage.listBuckets();
console.log(
  "buckets",
  buckets.data?.map((b) => ({ id: b.id, public: b.public, allowed: b.allowed_mime_types, size: b.file_size_limit })),
);
