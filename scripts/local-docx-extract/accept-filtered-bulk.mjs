import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const meta = JSON.parse(fs.readFileSync(path.join(root, "tmp/redesign-screenshots/accept-science-batch.json"), "utf8"));

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const admin = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
const rows = (
  await db.query(
    `select id::text, source_number from import_batch_items
     where batch_id=$1 and review_state <> 'saved' and source_number not in (4,9)
       and jsonb_array_length(coalesce(extracted->'options','[]'::jsonb)) >= 2
       and public.import_working_matches_extracted_candidate(working, extracted)
       and not public.import_batch_has_blocking_warnings(coalesce(warnings,'[]'::jsonb), coalesce(resolved_warnings,'[]'::jsonb))
     order by sequence
     limit 2`,
    [meta.batchId],
  )
).rows;
if (rows.length !== 2) throw new Error(`expected 2 unsaved eligible, got ${rows.length}`);
await db.query(
  `update import_batch_items
   set answer_confirmed=false, answer_confirmed_at=null, answer_confirmed_by=null,
       review_state='pending', updated_at=now()
   where id = any($1::uuid[])`,
  [rows.map((r) => r.id)],
);
await db.query("commit");

const selected = await admin.rpc("admin_bulk_confirm_import_answers", {
  p_batch_id: meta.batchId,
  p_item_ids: [rows[0].id],
});
const afterSelected = (
  await db.query(
    `select source_number, answer_confirmed from import_batch_items
     where id = any($1::uuid[]) order by source_number`,
    [rows.map((r) => r.id)],
  )
).rows;
const remaining = await admin.rpc("admin_bulk_confirm_import_answers", { p_batch_id: meta.batchId });
const out = {
  selectedCount: selected.data?.count ?? null,
  selectedError: selected.error?.message ?? null,
  afterSelected,
  remainingConfirm: remaining.data?.count ?? null,
  remainingError: remaining.error?.message ?? null,
};
fs.writeFileSync(path.join(root, "tmp/redesign-screenshots/accept-filtered-bulk.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await db.end();
if (selected.error || Number(selected.data?.count) !== 1) process.exit(1);
if (!(afterSelected[0].answer_confirmed === true && afterSelected[1].answer_confirmed === false)) process.exit(2);
