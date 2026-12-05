/**
 * Attach a disposable staff-replacement figure to Q3 on the separate import batch
 * so the real import-review lightbox can be exercised in the browser.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const result = JSON.parse(fs.readFileSync("tmp/verify-q9-separate-import.json", "utf8"));
const API = "http://127.0.0.1:55430";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const q3 = await db.query(
  `select id::text, working from import_batch_items where batch_id = $1 and source_number = 3`,
  [result.separateBatchId],
);
if (!q3.rows[0]) throw new Error("Q3 missing");

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH26AAAAAElFTkSuQmCC",
  "base64",
);
const assetId = randomUUID();
const storagePath = `${result.separateBatchId}/assets/${assetId}.png`;
const upload = await service.storage.from("question-imports").upload(storagePath, png, {
  contentType: "image/png",
  upsert: true,
});
if (upload.error) throw upload.error;

const working = q3.rows[0].working;
working.assets = [
  {
    id: assetId,
    role: "question",
    paragraph: 19,
    alt: "Replacement figure for Q3 circuit",
    storagePath,
    staffReplacement: true,
    recovered: false,
  },
];
working.resolvedWarnings = Array.from(new Set([...(working.resolvedWarnings || []), "unsupported_content:19"]));

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(
  `update import_batch_items
   set working = $2::jsonb,
       warnings = $3::jsonb,
       resolved_warnings = '["unsupported_content"]'::jsonb
   where id = $1`,
  [
    q3.rows[0].id,
    JSON.stringify(working),
    JSON.stringify([
      {
        code: "unsupported_content",
        severity: "error",
        message: "Paragraph 19 contains image that cannot be imported.",
        paragraphs: [19],
      },
    ]),
  ],
);
await db.query("commit");
await db.end();
console.log(JSON.stringify({ q3ItemId: q3.rows[0].id, storagePath, reviewUrl: result.reviewUrl }, null, 2));
