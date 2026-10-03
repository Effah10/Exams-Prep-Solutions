import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
const editor = "23000000-0000-4000-8000-000000000002";
const [mode, batchId] = process.argv.slice(2);
await db.connect();
const batch = (await db.query(`select exam_paper_id::text as paper from public.import_batches where id = $1`, [batchId])).rows[0];

if (mode === "inject") {
  // Another tab edits Q12 after this browser loaded it: a genuine version conflict.
  await db.query("begin");
  await db.query("select set_config('eps.import_item_internal', '1', true)");
  const q12 = await db.query(
    `update public.import_batch_items
     set working = jsonb_set(working, '{questionText}', to_jsonb((working ->> 'questionText') || ' [edited in another tab]')), updated_at = now()
     where batch_id = $1 and source_number = 12 returning updated_at::text`,
    [batchId],
  );
  await db.query("commit");
  // Someone already put an unrelated question on the paper as number 30.
  const foreign = await db.query(
    `select q.id::text as id from public.questions q
     where q.subject_id = (select subject_id from public.exam_papers where id = $1) and q.question_type = 'objective'
       and not exists (select 1 from public.import_batch_items i where i.saved_question_id = q.id and i.batch_id = $2)
     order by q.created_at limit 1`,
    [batch.paper, batchId],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, added_by)
     values ($1, $2, 30, 1, $3)`,
    [batch.paper, foreign.rows[0].id, editor],
  );
  console.log(JSON.stringify({ q12: q12.rows[0], foreignQuestion: foreign.rows[0].id }));
} else if (mode === "unblock") {
  // The editor removes the unrelated question from the paper through the real paper function.
  const foreign = await db.query(
    `select epq.question_id::text as id from public.exam_paper_questions epq
     where epq.paper_id = $1 and epq.source_number = 30
       and not exists (select 1 from public.import_batch_items i where i.saved_question_id = epq.question_id and i.batch_id = $2)`,
    [batch.paper, batchId],
  );
  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
  await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await db.query("set local role authenticated");
  for (const row of foreign.rows) await db.query(`select public.admin_remove_exam_paper_question($1::uuid, $2::uuid)`, [batch.paper, row.id]);
  await db.query("commit");
  console.log(JSON.stringify({ removed: foreign.rows.map((row) => row.id) }));
} else {
  const items = await db.query(
    `select count(*)::int as total,
            count(*) filter (where review_state = 'saved')::int as saved,
            count(distinct saved_question_id)::int as distinct_questions,
            count(*) filter (where answer_confirmed)::int as confirmed
     from public.import_batch_items where batch_id = $1`,
    [batchId],
  );
  const members = await db.query(
    `select count(*)::int as members,
            count(distinct question_id)::int as distinct_members,
            count(*) filter (where question_id in (select saved_question_id from public.import_batch_items where batch_id = $2))::int as from_batch,
            coalesce(min(display_order), 0) as min_order, coalesce(max(display_order), 0) as max_order
     from public.exam_paper_questions where paper_id = $1`,
    [batch.paper, batchId],
  );
  const questions = await db.query(
    `select count(*)::int as bank_questions from public.questions where question_text like $1`,
    [`%(${process.argv[4] ?? "fifty-a"})%`],
  );
  const paper = await db.query(`select status, title, expected_question_count from public.exam_papers where id = $1`, [batch.paper]);
  const audits = await db.query(
    `select action, metadata from public.admin_audit_logs where action = 'import_bulk_save' and entity_id = $1 order by created_at`,
    [batchId],
  );
  console.log(JSON.stringify({ paperId: batch.paper, ...items.rows[0], ...members.rows[0], ...questions.rows[0], paper: paper.rows[0], bulkAudits: audits.rows }, null, 1));
}
await db.end();
