import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const url = "http://127.0.0.1:55430";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const storagePath =
  "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06/ba2f17628302c0804b47830aab3a7bf2bbbeb0a281ea8b53b94ead399d69993d.docx";

const supabase = createClient(url, serviceKey);
const { data, error } = await supabase.storage.from("question-imports").download(storagePath);
if (error) {
  console.error("DOWNLOAD_ERROR", error);
  process.exit(1);
}
const buf = Buffer.from(await data.arrayBuffer());
const out = path.join("tmp", "COMPLETE-2025-local.docx");
fs.writeFileSync(out, buf);
console.log("WROTE", out, buf.length);
