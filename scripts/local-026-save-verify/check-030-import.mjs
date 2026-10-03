/** Publishes paper B through the Import Centre entry point and reports the shared rules. */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");
const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EDITOR = id(2);
const PAPER_B = id(750);
const BATCH_B = id(751);

const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();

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

const before = await db.query(
  `select status, (select count(*)::int from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id where epq.paper_id = $1::uuid and q.status = 'draft') as drafts
   from public.exam_papers where id = $1::uuid`,
  [PAPER_B],
);
console.log("before the blocked attempt, paper B:", before.rows[0]);

const blocked = await asEditor(`select public.admin_publish_import_paper($1::uuid) as value`, [BATCH_B]);
console.log("Import Centre publish while problems remain:", JSON.stringify(blocked.rows[0].value));

const after = await db.query(
  `select status, (select count(*)::int from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id where epq.paper_id = $1::uuid and q.status = 'draft') as drafts
   from public.exam_papers where id = $1::uuid`,
  [PAPER_B],
);
console.log("after the blocked attempt, paper B:", after.rows[0]);

// Correct the three questions the check named.
await db.query(`update public.questions set explanation = 'Arbitration settles disputes without going to court.' where id = $1::uuid`, [id(7303)]);
await db.query(`update public.question_options set is_correct = false where question_id = $1::uuid and option_label = 'C'`, [id(7306)]);
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`update public.import_batch_items set answer_confirmed = true where id = $1::uuid`, [id(7409)]);
await db.query("commit");

const published = await asEditor(`select public.admin_publish_import_paper($1::uuid) as value`, [BATCH_B]);
const value = published.rows[0].value;
console.log("Import Centre publish after the corrections:", JSON.stringify({ ok: value.ok, paperId: value.paperId, issues: value.issues }));

const final = await db.query(
  `select p.status as paper_status, count(*) filter (where q.status = 'published')::int as published, count(*) filter (where q.status = 'draft')::int as drafts
   from public.exam_papers p
   join public.exam_paper_questions epq on epq.paper_id = p.id
   join public.questions q on q.id = epq.question_id
   where p.id = $1::uuid group by p.status`,
  [PAPER_B],
);
console.log("paper B after publication:", final.rows[0]);

const audit = await db.query(
  `select action, metadata ->> 'count' as count from public.admin_audit_logs where entity_id = $1::uuid order by created_at desc limit 4`,
  [PAPER_B],
);
console.log("audit:", audit.rows);

const stamps = await db.query(
  `select count(*) filter (where first_published_at is not null)::int as stamped
   from public.questions q join public.exam_paper_questions epq on epq.question_id = q.id where epq.paper_id = $1::uuid`,
  [PAPER_B],
);
console.log("questions with first_published_at:", stamps.rows[0]);

await db.end();
