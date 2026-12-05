/**
 * Local verify for migration 124: unapproved refresh, approved preserve,
 * concurrent Suggest → one row, draftSource round-trip. No hosted SQL / no push.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSuggestionWorkingContent,
  draftAnswerAndMarks,
  suggestionDraftSource,
} from "../src/lib/content/paper-answers-review.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const migration = path.join(root, "supabase/migrations/20261127120000_124_paper_review_draft_upsert.sql");
const db = new pg.Client({ connectionString: DB });
await db.connect();

await db.query(fs.readFileSync(migration, "utf8"));
console.log("applied/ensured 124");

const versionRow = await db.query(
  `select version from supabase_migrations.schema_migrations where version like '%124%' or version like '%20261127120000%' order by version`,
).catch(() => ({ rows: [] }));
console.log("schema_migrations 124-ish", versionRow.rows.map((r) => r.version));

// Record migration version if missing (local apply path often runs SQL without marking).
const marked = await db.query(
  `select 1 from supabase_migrations.schema_migrations where version = '20261127120000'`,
).catch(() => ({ rows: [] }));
if (!marked.rows.length) {
  await db
    .query(`insert into supabase_migrations.schema_migrations (version) values ('20261127120000') on conflict do nothing`)
    .catch(() => null);
}

const admin = (
  await db.query(
    `select u.id::text
     from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at
     limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

const probe = (
  await db.query(
    `select q.id::text, left(q.question_text, 80) as stem
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'::uuid
       and q.question_type = 'theory'
       and epq.source_number = 3
     limit 1`,
  )
).rows[0];
assert(probe, "Q3 theory probe missing");
const qid = probe.id;
console.log("probe", probe);

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`delete from theory_suggested_solutions where question_id = $1 and stable_key = 'paper_review_draft'`, [
  qid,
]);
await db.query("commit");

async function asAdmin(client) {
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
  await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: admin.id, role: "authenticated" }),
  ]);
  await client.query(`set local role authenticated`);
}

async function withAdmin(client, fn) {
  await client.query("begin");
  try {
    await asAdmin(client);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

const localDraft = draftAnswerAndMarks({
  questionText: "Define opportunity cost.",
  importedSuggestion: "",
  existingAnswer: "",
  existingPoints: [],
  maximum: 2,
});
assert(localDraft.answerSource === "local", `expected local source, got ${localDraft.answerSource}`);
assert(localDraft.modelAnswer.trim().length > 0, "local define draft empty");

const working1 = buildSuggestionWorkingContent(localDraft.modelAnswer, localDraft.points, "local");
assert(suggestionDraftSource(working1) === "local", "draftSource local missing");

const id1 = await withAdmin(db, async (client) => {
  const res = await client.query(`select public.admin_upsert_paper_review_draft($1::uuid, $2::jsonb) as id`, [
    qid,
    JSON.stringify(working1),
  ]);
  return res.rows[0].id;
});
assert(id1, "first upsert failed");

const row1 = (
  await db.query(
    `select id::text, approval_status, working_content, approved_by::text, approved_at
     from theory_suggested_solutions where id = $1`,
    [id1],
  )
).rows[0];
assert(row1.approval_status === "unapproved", "first draft should be unapproved");
assert(row1.working_content?.draftSource === "local", "reload must keep draftSource=local");

const refreshed = buildSuggestionWorkingContent(
  `${localDraft.modelAnswer} (refreshed)`,
  localDraft.points,
  "local",
);
const id2 = await withAdmin(db, async (client) => {
  const res = await client.query(`select public.admin_upsert_paper_review_draft($1::uuid, $2::jsonb) as id`, [
    qid,
    JSON.stringify(refreshed),
  ]);
  return res.rows[0].id;
});
assert(id2 === id1, "unapproved refresh must update same row");
const row2 = (
  await db.query(`select working_content from theory_suggested_solutions where id = $1`, [id1])
).rows[0];
assert(
  String(row2.working_content?.blocks?.[0]?.text || "").includes("(refreshed)"),
  "unapproved draft should refresh working content",
);

// Approve the draft (content + approval details) via internal write flag.
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(
  `update theory_suggested_solutions
     set approval_status = 'approved',
         approved_by = $2::uuid,
         approved_at = now(),
         working_content = $3::jsonb
   where id = $1`,
  [id1, admin.id, JSON.stringify(refreshed)],
);
await db.query("commit");
const approvedBefore = (
  await db.query(
    `select working_content, approval_status, approved_by::text, approved_at::text
     from theory_suggested_solutions where id = $1`,
    [id1],
  )
).rows[0];

const overwriteAttempt = buildSuggestionWorkingContent("SHOULD NOT REPLACE APPROVED", [{ text: "noop", marks: 1 }], "ai");
const id3 = await withAdmin(db, async (client) => {
  const res = await client.query(`select public.admin_upsert_paper_review_draft($1::uuid, $2::jsonb) as id`, [
    qid,
    JSON.stringify(overwriteAttempt),
  ]);
  return res.rows[0].id;
});
assert(id3 === id1, "approved upsert must return same id");
const approvedAfter = (
  await db.query(
    `select working_content, approval_status, approved_by::text, approved_at::text
     from theory_suggested_solutions where id = $1`,
    [id1],
  )
).rows[0];
assert(approvedAfter.approval_status === "approved", "approval_status must stay approved");
assert(approvedAfter.approved_by === approvedBefore.approved_by, "approved_by must be preserved");
assert(approvedAfter.approved_at === approvedBefore.approved_at, "approved_at must be preserved");
assert(
  JSON.stringify(approvedAfter.working_content) === JSON.stringify(approvedBefore.working_content),
  "approved working_content must be preserved",
);
assert(approvedAfter.working_content?.draftSource === "local", "approved draftSource must stay local");

// Concurrent Suggest on a fresh unapproved question — one row, no unique errors.
const concurrentQ = (
  await db.query(
    `select q.id::text
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'::uuid
       and q.question_type = 'theory'
       and epq.source_number = 6
     limit 1`,
  )
).rows[0];
assert(concurrentQ, "Q6 concurrent probe missing");
assert(concurrentQ.id !== qid, "probe ids must differ");
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`delete from theory_suggested_solutions where question_id = $1 and stable_key = 'paper_review_draft'`, [
  concurrentQ.id,
]);
await db.query("commit");

const concurrentWorking = buildSuggestionWorkingContent(
  "Concurrent draft body for opportunity-cost style answer.",
  [
    { text: "Point A", marks: 1 },
    { text: "Point B", marks: 1 },
  ],
  "imported",
);

async function concurrentUpsert(label) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    const id = await withAdmin(client, async (tx) => {
      const res = await tx.query(`select public.admin_upsert_paper_review_draft($1::uuid, $2::jsonb) as id`, [
        concurrentQ.id,
        JSON.stringify({
          ...concurrentWorking,
          blocks: [{ text: `${concurrentWorking.blocks[0].text} [${label}]` }],
        }),
      ]);
      return res.rows[0].id;
    });
    return { ok: true, id, label };
  } catch (error) {
    return { ok: false, error: String(error?.message || error), label };
  } finally {
    await client.end();
  }
}

const concurrent = await Promise.all([
  concurrentUpsert("A"),
  concurrentUpsert("B"),
  concurrentUpsert("C"),
]);
assert(concurrent.every((r) => r.ok), `concurrent upsert errors: ${JSON.stringify(concurrent)}`);
const ids = new Set(concurrent.map((r) => r.id));
assert(ids.size === 1, `expected one draft id, got ${[...ids].join(",")}`);
const count = (
  await db.query(
    `select count(*)::int as n from theory_suggested_solutions
     where question_id = $1 and stable_key = 'paper_review_draft'`,
    [concurrentQ.id],
  )
).rows[0].n;
assert(count === 1, `expected one paper_review_draft row, got ${count}`);
const concurrentRow = (
  await db.query(
    `select working_content->>'draftSource' as src from theory_suggested_solutions
     where question_id = $1 and stable_key = 'paper_review_draft'`,
    [concurrentQ.id],
  )
).rows[0];
assert(concurrentRow.src === "imported", `concurrent draftSource should be imported, got ${concurrentRow.src}`);

// Cleanup disposable drafts created by this script.
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`delete from theory_suggested_solutions where question_id = $1 and stable_key = 'paper_review_draft'`, [
  qid,
]);
await db.query(`delete from theory_suggested_solutions where question_id = $1 and stable_key = 'paper_review_draft'`, [
  concurrentQ.id,
]);
await db.query("commit");

await db.end();
console.log(
  JSON.stringify({
    ok: true,
    cases: ["unapproved_refresh", "approved_preserve", "concurrent_one_row", "draftSource_local_imported"],
    probeQuestionId: qid,
    concurrentQuestionId: concurrentQ.id,
  }),
);
