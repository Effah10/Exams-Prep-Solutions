// Run against the disposable browser stack seeded by the Integrated Science upload.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("./local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const connectionString = "postgresql://postgres:postgres@127.0.0.1:55531/postgres";
const db = new Client({ connectionString });
const writer = new Client({ connectionString });
await db.connect();
await writer.connect();
const one = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
const actor = async (id) => {
  await db.query("reset role");
  await one("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await db.query("set local role authenticated");
};
const rejects = async (action, code) => {
  await db.query("savepoint reject_publication");
  await assert.rejects(action, { code });
  await db.query("rollback to reject_publication");
};

try {
  await db.query("begin");
  const fixture = (await db.query(`select b.id, b.exam_paper_id, b.created_by
    from public.import_batches b join public.import_batch_items i on i.batch_id=b.id
    where b.source_filename='2024 june questions.docx' and i.review_state='saved'
    order by b.created_at desc limit 1`)).rows[0];
  assert.ok(fixture, "Upload the client fixture and save one item before running this check");
  const { id: batch, exam_paper_id: paper, created_by: reviewer } = fixture;
  const aggregate = (await db.query(`select item_kind, review_state, count(*)::int as count
    from public.import_batch_items where batch_id=$1 group by 1,2 order by 1,2`, [batch])).rows;
  assert.deepEqual(aggregate, [
    { item_kind: "objective", review_state: "pending", count: 45 },
    { item_kind: "objective", review_state: "saved", count: 1 },
    { item_kind: "theory", review_state: "pending", count: 6 },
  ]);
  const student = await one("select id from public.profiles where role='student' and is_active and public.has_active_entitlement(id) limit 1");
  const visible = async () => (await one("select public.student_exams_catalogue()")).papers.some((row) => row.id === paper);
  await actor(student);
  assert.equal(await visible(), false);
  await actor(reviewer);
  const check = await one("select public.admin_exam_paper_publication_check($1)", [paper]);
  assert.equal(check.importBlockers.length, 51);
  assert.equal(new Set(check.importBlockers.map((entry) => entry.itemId)).size, 51);
  assert.equal(check.publishable, false);
  const fromPaper = await one("select public.admin_publish_exam_paper($1,true)", [paper]);
  assert.equal(fromPaper.ok, false);
  assert.equal(fromPaper.check.importBlockers.length, 51);
  const fromImport = await one("select public.admin_publish_import_paper($1)", [batch]);
  assert.equal(fromImport.ok, false);
  assert.equal(fromImport.issues.filter((entry) => entry.itemId).length, 51);
  await rejects(() => one("select public.admin_set_exam_paper_status($1,'published',true)", [paper]), "23514");
  const objectiveBlocker = check.importBlockers.find((entry) => entry.kind === "objective");
  const theoryBlocker = check.importBlockers.find((entry) => entry.kind === "theory");
  await rejects(() => one("select public.admin_remove_import_item($1,false)", [objectiveBlocker.itemId]), "23514");
  await rejects(() => one("select public.admin_remove_theory_import_item($1,false)", [theoryBlocker.itemId]), "23514");
  await rejects(() => one("select public.admin_remove_import_batch($1,false)", [batch]), "23514");
  await actor(student);
  assert.equal(await visible(), false);
  await db.query("reset role");
  assert.equal(await one("select status from public.exam_papers where id=$1", [paper]), "draft");
  assert.equal(await one(`select q.status from public.questions q
    join public.exam_paper_questions epq on epq.question_id=q.id where epq.paper_id=$1`, [paper]), "draft");
  await db.query("savepoint split_paper");
  const separate = await one(`insert into public.exam_papers(subject_id, title, exam_body, examination, year, paper_type,
    paper_number, session, country_code, duration_minutes)
    select subject_id, 'Split import fixture', exam_body, examination, year, 'theory',
      left(gen_random_uuid()::text, 8), session, country_code, 60 from public.exam_papers where id=$1 returning id`, [paper]);
  await one("select public.theory_import_open_write()");
  await db.query("update public.import_batch_sections set exam_paper_id=$2 where batch_id=$1 and kind='theory'", [batch, separate]);
  await actor(reviewer);
  assert.equal((await one("select public.admin_exam_paper_publication_check($1)", [paper])).importBlockers.length, 45);
  assert.equal((await one("select public.admin_exam_paper_publication_check($1)", [separate])).importBlockers.length, 6);
  await db.query("rollback to split_paper");

  // This is a transactional publication fixture only. Keep the actual client review untouched.
  const savedQuestion = await one("select saved_question_id from public.import_batch_items where batch_id=$1 and review_state='saved'", [batch]);
  const theory = (await db.query(`select id, updated_at::text from public.import_batch_items
    where batch_id=$1 and item_kind='theory' order by sequence limit 1`, [batch])).rows[0];
  await actor(reviewer);
  await rejects(() => one("select public.admin_set_theory_import_exclusion($1,$2,'  ')", [theory.id, theory.updated_at]), "22023");
  const exclusionVersion = await one(`select public.admin_set_theory_import_exclusion($1,$2,'Duplicate fixture entry')::text`, [theory.id, theory.updated_at]);
  assert.equal((await one("select public.admin_exam_paper_publication_check($1)", [paper])).importBlockers.length, 50);
  await one("select public.admin_set_theory_import_exclusion($1,$2,null)", [theory.id, exclusionVersion]);
  assert.equal((await one("select public.admin_exam_paper_publication_check($1)", [paper])).importBlockers.length, 51);
  await db.query("reset role");
  await one("select set_config('eps.import_item_internal','1',true)");
  await one("select set_config('eps.theory_import_internal','1',true)");
  await db.query(`update public.import_batch_items set review_state='excluded',
    review_history=coalesce(review_history,'[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'kind','excluded','by',$2::uuid,'note','Intentional exclusion in rolled-back publication fixture'))
    where batch_id=$1 and review_state='pending'`, [batch, reviewer]);
  await actor(reviewer);
  assert.equal((await one("select public.admin_exam_paper_publication_check($1)", [paper])).importBlockers.length, 0);

  // Keep a real section edit uncommitted without touching the saved member.
  await writer.query("begin");
  await writer.query("select public.theory_import_open_write()");
  const edit = await writer.query(`update public.import_batch_sections set updated_at=clock_timestamp()
    where batch_id=$1 and kind='theory'`, [batch]);
  assert.ok(edit.rowCount);
  await rejects(() => one("select public.admin_publish_exam_paper($1,true)", [paper]), "P0001");
  await writer.query("rollback");
  await db.query("reset role");
  assert.equal(await one("select status from public.questions where id=$1", [savedQuestion]), "draft");
  await actor(reviewer);
  assert.equal((await one("select public.admin_publish_exam_paper($1,true)", [paper])).ok, true);
  await actor(student);
  assert.equal(await visible(), true);
  console.log("PASS: real 52-item partial paper blocked through all three RPCs; writer conflict rolls back promotion; complete disposition publishes and reaches Exams.");
} finally {
  await writer.query("rollback");
  await db.query("rollback");
  await writer.end();
  await db.end();
}
