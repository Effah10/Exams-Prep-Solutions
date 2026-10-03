/**
 * Case 1 of the 027 corrections: abandoned imports must never delete a question the item
 * only linked to, even when that question is still a draft.
 *   node scripts/local-026-save-verify/check-027-delete.mjs
 */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");

const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EDITOR = id(2);
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER = id(840);
const BATCH = id(841);
const LINKED_DRAFT = id(842); // linked to an existing draft: must survive
const OWN_DRAFT = id(843); // created by this import and unused: must be deleted
const PUBLISHED = id(844); // saved here but later published: must survive

const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();

async function internal(run) {
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  try {
    await run();
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function asEditor(sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [EDITOR]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return out;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

await internal(async () => {
  await db.query(`delete from public.import_batch_items where batch_id = $1::uuid`, [BATCH]);
});
await db.query(`delete from public.import_batches where id = $1::uuid`, [BATCH]);
await db.query(`delete from public.exam_paper_questions where paper_id = $1::uuid`, [PAPER]);
await db.query(`delete from public.exam_papers where id = $1::uuid`, [PAPER]);
await db.query(`delete from public.questions where id = any($1::uuid[])`, [[LINKED_DRAFT, OWN_DRAFT, PUBLISHED]]);

await db.query(
  `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number, paper_type, duration_minutes, status, created_by, updated_by)
   values ($1, $2, 'Abandoned import paper', 'WAEC', 'WASSCE', 2020, '1', 'objective', 45, 'draft', $3, $3)`,
  [PAPER, SUBJECT, EDITOR],
);
await db.query(
  `insert into public.questions (id, subject_id, question_type, question_text, explanation, status) values
     ($1, $4, 'objective', 'Existing bank draft the import linked to', 'Kept.', 'draft'),
     ($2, $4, 'objective', 'Draft this import created and never used', 'Kept.', 'draft'),
     ($3, $4, 'objective', 'Question published after the import saved it', 'Kept.', 'published')`,
  [LINKED_DRAFT, OWN_DRAFT, PUBLISHED, SUBJECT],
);
await db.query(
  `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
   values ($1, $2, 'abandoned', 'linked-case.docx', 50, $3, $4, '{}'::jsonb)`,
  [BATCH, EDITOR, "9".repeat(64), PAPER],
);
await internal(async () => {
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state,
       saved_question_id, linked_question_id, duplicate_decision
     ) values
       ($1, $2, 1, 1, '{}'::jsonb, '{}'::jsonb, true, 'saved', null, $3, 'link_existing'),
       ($4, $2, 2, 2, '{}'::jsonb, '{}'::jsonb, true, 'saved', $5, null, null),
       ($6, $2, 3, 3, '{}'::jsonb, '{}'::jsonb, true, 'saved', $7, null, null)`,
    [id(845), BATCH, LINKED_DRAFT, id(846), OWN_DRAFT, id(847), PUBLISHED],
  );
});

const preview = await asEditor(`select public.admin_preview_import_removal($1::uuid) as value`, [BATCH]);
console.log("preview:", JSON.stringify(preview.rows[0].value));

const removal = await asEditor(`select public.admin_delete_abandoned_import($1::uuid, true) as value`, [BATCH]);
console.log("delete:", JSON.stringify(removal.rows[0].value));

const after = await db.query(
  `select id::text as id, status from public.questions where id = any($1::uuid[]) order by id`,
  [[LINKED_DRAFT, OWN_DRAFT, PUBLISHED]],
);
console.log("questions still in the bank:", after.rows.map((row) => ({ id: row.id.slice(-4), status: row.status })));

await db.end();
