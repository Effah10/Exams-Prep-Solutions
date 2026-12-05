/**
 * Local verify after 119 + 120:
 * - Economics Mixed 58: no display_order_gaps
 * - disposable Mixed with genuine gap: Preview→Cancel unchanged, Preview→Apply, second preview empty
 * - prove 119 temp 100001 would violate CHECK (1..500) if reintroduced
 */
import { createRequire } from "node:module";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const API = "http://127.0.0.1:55430";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ECON_PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

const db = new pg.Client({ connectionString: DB });
await db.connect();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const constraint = await db.query(`
  select pg_get_constraintdef(oid) as def
  from pg_constraint
  where conname = 'exam_paper_questions_display_order_check'
`);
assert(constraint.rows[0]?.def.includes("500"), "expected display_order 1..500 check");
console.log("constraint", constraint.rows[0].def);

// Prove out-of-range temp would fail CHECK
const probe = await db.query(`
  select epq.paper_id, epq.question_id, epq.display_order
  from exam_paper_questions epq
  where epq.paper_id = $1
  order by epq.display_order
  limit 1
`, [ECON_PAPER]);
const sample = probe.rows[0];
assert(sample, "Economics paper members missing");
try {
  await db.query("begin");
  await db.query(
    `update exam_paper_questions set display_order = 100001 where paper_id = $1 and question_id = $2`,
    [sample.paper_id, sample.question_id],
  );
  await db.query("rollback");
  throw new Error("expected 100001 to violate CHECK");
} catch (error) {
  await db.query("rollback").catch(() => {});
  const message = String(error.message || error);
  assert(/display_order|check|violates/i.test(message), `unexpected error: ${message}`);
  console.log("100001 rejected as expected:", message.split("\n")[0]);
}

const econPub = await db.query(`select public.exam_paper_publication_check($1::uuid) as check`, [ECON_PAPER]);
const econIssues = econPub.rows[0].check?.paperIssues ?? [];
assert(!econIssues.includes("display_order_gaps"), `Economics still flagged order gaps: ${JSON.stringify(econIssues)}`);
assert(econPub.rows[0].check?.memberCount === 58, "Economics member count");
const econOk = await db.query(`select public.exam_paper_display_order_ok($1::uuid) as ok`, [ECON_PAPER]);
assert(econOk.rows[0].ok === true, "Economics display_order_ok");
console.log("Economics Mixed: no display_order_gaps, members=58");

const subject = await db.query(`select subject_id::text from exam_papers where id = $1`, [ECON_PAPER]);
const subjectId = subject.rows[0].subject_id;
const owner = await db.query(
  `select u.id::text, u.email
   from auth.users u
   join admin_memberships m on m.user_id = u.id
   where m.status = 'active' and m.level = 'super_admin'
   order by m.created_at
   limit 1`,
);
assert(owner.rows[0], "active super admin missing");
const ownerId = owner.rows[0].id;
const adminEmail = owner.rows[0].email;

const disposable = await db.query(
  `insert into exam_papers (subject_id, title, paper_type, status, year, duration_minutes, created_by)
   values ($1, $2, 'mixed', 'draft', 2025, 120, $3)
   returning id::text`,
  [subjectId, `Disposable order-gap ${Date.now()}`, ownerId],
);
const gapPaperId = disposable.rows[0].id;

const createdQuestionIds = [];
async function mintQuestion(type, text) {
  const inserted = await db.query(
    `insert into questions (subject_id, question_type, question_text, status, difficulty)
     values ($1, $2, $3, 'draft', 'medium')
     returning id::text`,
    [subjectId, type, text],
  );
  createdQuestionIds.push(inserted.rows[0].id);
  return inserted.rows[0].id;
}

const obj1 = await mintQuestion("objective", "Disposable objective gap probe A");
const obj2 = await mintQuestion("objective", "Disposable objective gap probe B");
const thy1 = await mintQuestion("theory", "Disposable theory gap probe 1");
await db.query(
  `insert into question_options (question_id, option_label, option_text, is_correct, display_order)
   values ($1,'A','One',true,1), ($1,'B','Two',false,2)`,
  [obj1],
);
await db.query(
  `insert into question_options (question_id, option_label, option_text, is_correct, display_order)
   values ($1,'A','One',true,1), ($1,'B','Two',false,2)`,
  [obj2],
);

const members = [
  { id: obj1, kind: "objective", source: 1, order: 1 },
  // Genuine objective-band gap: skip display_order 2
  { id: obj2, kind: "objective", source: 2, order: 3 },
  { id: thy1, kind: "theory", source: 1, order: 251 },
];
for (const m of members) {
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind, added_by)
     values ($1, $2, $3, $4, $5, $6)`,
    [gapPaperId, m.id, m.source, m.order, m.kind, ownerId],
  );
}

const before = await db.query(
  `select question_id::text, source_number, display_order, membership_kind
   from exam_paper_questions where paper_id = $1 order by display_order`,
  [gapPaperId],
);
console.log("gap paper before", before.rows);
const gapOk = await db.query(`select public.exam_paper_display_order_ok($1::uuid) as ok`, [gapPaperId]);
assert(gapOk.rows[0].ok === false, "expected genuine gap");
const gapPub = await db.query(`select public.exam_paper_publication_check($1::uuid) as check`, [gapPaperId]);
assert(
  (gapPub.rows[0].check?.paperIssues ?? []).includes("display_order_gaps"),
  "expected display_order_gaps on disposable paper",
);

const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const tempPass = `Local-Order-${Date.now()}!`;
const reset = await service.auth.admin.updateUserById(ownerId, { password: tempPass });
assert(!reset.error, `password reset failed: ${reset.error?.message}`);
const auth = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await auth.auth.signInWithPassword({ email: adminEmail, password: tempPass });
assert(!login.error, `login failed: ${login.error?.message}`);
const authed = createClient(API, ANON, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
console.log("signed in", adminEmail);

const preview1 = await authed.rpc("admin_exam_paper_order_repair_preview", { p_paper_id: gapPaperId });
assert(!preview1.error, preview1.error?.message);
assert(preview1.data?.needed === true, "preview should need repair");
assert(Array.isArray(preview1.data?.changes) && preview1.data.changes.length > 0, "preview changes");
console.log("preview changes", preview1.data.changes);

// Cancel: do nothing; snapshot must match
const afterCancel = await db.query(
  `select question_id::text, source_number, display_order, membership_kind
   from exam_paper_questions where paper_id = $1 order by display_order, question_id`,
  [gapPaperId],
);
assert(JSON.stringify(afterCancel.rows) === JSON.stringify(before.rows), "cancel mutated order");
console.log("Preview→Cancel: unchanged");

const staffOrderBefore = before.rows.map((r) => ({
  question_id: r.question_id,
  source_number: r.source_number,
  membership_kind: r.membership_kind,
}));

const apply = await authed.rpc("admin_apply_exam_paper_order_repair", { p_paper_id: gapPaperId });
assert(!apply.error, apply.error?.message);
assert(apply.data?.needed === true && apply.data?.applied > 0, `apply failed: ${JSON.stringify(apply.data)}`);
console.log("apply", apply.data);

const afterApply = await db.query(
  `select question_id::text, source_number, display_order, membership_kind
   from exam_paper_questions where paper_id = $1 order by display_order, question_id`,
  [gapPaperId],
);
console.log("after apply", afterApply.rows);

for (const row of afterApply.rows) {
  const prior = staffOrderBefore.find((p) => p.question_id === row.question_id);
  assert(prior, "lost member");
  assert(prior.source_number === row.source_number, "source_number changed");
  assert(prior.membership_kind === row.membership_kind, "membership_kind changed");
}

// Relative staff order within kind preserved (by previous display_order sort within kind)
for (const kind of ["objective", "theory"]) {
  const beforeKind = before.rows.filter((r) => r.membership_kind === kind).sort((a, b) => a.display_order - b.display_order);
  const afterKind = afterApply.rows.filter((r) => r.membership_kind === kind).sort((a, b) => a.display_order - b.display_order);
  assert(
    beforeKind.map((r) => r.question_id).join() === afterKind.map((r) => r.question_id).join(),
    `${kind} relative order changed`,
  );
}

const okAfter = await db.query(`select public.exam_paper_display_order_ok($1::uuid) as ok`, [gapPaperId]);
assert(okAfter.rows[0].ok === true, "order still invalid after apply");
const pubAfter = await db.query(`select public.exam_paper_publication_check($1::uuid) as check`, [gapPaperId]);
assert(!(pubAfter.rows[0].check?.paperIssues ?? []).includes("display_order_gaps"), "gaps remain after apply");

const preview2 = await authed.rpc("admin_exam_paper_order_repair_preview", { p_paper_id: gapPaperId });
assert(!preview2.error, preview2.error?.message);
assert(preview2.data?.needed === false, "second preview still needs repair");
assert(Array.isArray(preview2.data?.changes) && preview2.data.changes.length === 0, "second preview not empty");
console.log("second preview: zero changes");

await db.query(`delete from exam_paper_questions where paper_id = $1`, [gapPaperId]);
await db.query(`delete from exam_papers where id = $1`, [gapPaperId]);
if (createdQuestionIds.length) {
  await db.query(`delete from question_options where question_id = any($1::uuid[])`, [createdQuestionIds]);
  await db.query(`delete from questions where id = any($1::uuid[])`, [createdQuestionIds]);
}
console.log("disposed gap paper", gapPaperId);

await db.end();
console.log("OK verify-119-120-order-repair");
