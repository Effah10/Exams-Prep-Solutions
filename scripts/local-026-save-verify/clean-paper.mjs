import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
const paper = "23000000-0000-4000-8000-000000000650";
const editor = "23000000-0000-4000-8000-000000000002";
const subject = "44444444-4444-4444-8444-444444444444";
const batch = "8b2e695f-933d-44cf-8c32-672836ed8330";
await db.connect();
await db.query(
  `insert into public.exam_papers (
     id, subject_id, title, year, paper_type, duration_minutes, expected_question_count, status, created_by, updated_by
   ) values ($1, $2, 'Version guard paper', 2024, 'objective', 30, 2, 'draft', $3, $3)
   on conflict (id) do nothing`,
  [paper, subject, editor],
);
await db.query(`update public.import_batches set exam_paper_id = $1 where id = $2`, [paper, batch]);
const before = await db.query(`select updated_at::text from public.import_batch_items where batch_id = $1 order by sequence`, [batch]);
await db.query("begin");
await db.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
await db.query("set local role authenticated");
await db.query(`select public.admin_refresh_import_batch_duplicates($1)`, [batch]);
await db.query("commit");
const after = await db.query(`select updated_at::text from public.import_batch_items where batch_id = $1 order by sequence`, [batch]);
console.log(JSON.stringify({ paper, before: before.rows, after: after.rows, unchanged: JSON.stringify(before.rows) === JSON.stringify(after.rows) }));
await db.end();
