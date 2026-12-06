import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function withAuth(userId, fn) {
  await db.query("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await db.query(`set local role authenticated`);
    const value = await fn();
    await db.query("commit");
    return { ok: true, value };
  } catch (e) {
    try { await db.query("rollback"); } catch { /* */ }
    return { ok: false, error: String(e.message || e) };
  }
}

const student = (await db.query(`select id::text from public.profiles where role='student' and is_active order by created_at limit 1`)).rows[0];
const subject = (await db.query(`select id::text from public.subjects where is_active order by name limit 1`)).rows[0];

await withAuth(student.id, async () => {
  await db.query(`select public.student_set_ranking_participation(true, 'VerifyNick')`);
});

await db.query("begin");
const paper = (await db.query(
  `insert into public.exam_papers
     (subject_id, year, paper_type, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
      status, ai_theory_marking, questions_confirmed, exam_body, examination, session, country_code)
   values ($1::uuid, 1998, 'mixed', 5, 2, 3, 'published', true, true, 'WAEC', 'WASSCE', 'may_june', 'GH')
   returning id::text`,
  [subject.id],
)).rows[0].id;
const oq = (await db.query(
  `insert into public.questions (subject_id, question_type, question_text, status)
   values ($1::uuid,'objective','Rank obj','published') returning id::text`,
  [subject.id],
)).rows[0].id;
await db.query(
  `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
   values ($1::uuid,'A','One',false,1),($1::uuid,'B','Two',true,2)`,
  [oq],
);
const tq = (await db.query(
  `insert into public.questions (subject_id, question_type, question_text, status, model_answer)
   values ($1::uuid,'theory','Rank th','published','ans') returning id::text`,
  [subject.id],
)).rows[0].id;
await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
   values ($1::uuid,$2::uuid,1,1,1),($1::uuid,$3::uuid,2,2,5)`,
  [paper, oq, tq],
);
await db.query("commit");

const start = await withAuth(student.id, async () =>
  (await db.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [paper])).rows[0].r,
);
assert(start.ok, start.error);
const id = start.value.attemptId;
await db.query(`update exam_attempts set ranking_opt_in=true, ranking_nickname='VerifyNick',
  ranking_conditions_hash=encode(sha256(convert_to('verify','UTF8')),'hex')
  where id=$1::uuid`, [id]).catch(() => null);

const closeA = await withAuth(student.id, async () =>
  (await db.query(`select public.student_learning_submit($1::uuid,'A') r`, [id])).rows[0].r,
);
assert(closeA.ok, closeA.error);
const startB = await withAuth(student.id, async () =>
  (await db.query(`select public.student_start_section_b($1::uuid) r`, [id])).rows[0].r,
);
assert(startB.ok, startB.error);
const finish = await withAuth(student.id, async () =>
  (await db.query(`select public.student_learning_submit($1::uuid,'B') r`, [id])).rows[0].r,
);
assert(finish.ok, finish.error);
await withAuth(student.id, async () => {
  await db.query(`select public.ranking_try_record($1::uuid)`, [id]);
  await db.query(`select public.ranking_try_record($1::uuid)`, [id]);
});
const n = (await db.query(`select count(*)::int n from ranking_entries where attempt_id=$1::uuid`, [id])).rows[0].n;
console.log(JSON.stringify({ status: finish.value.status, rankingEntries: n }, null, 2));
assert(n === 1, `expected 1 ranking entry, got ${n}`);

await db.query(`delete from ranking_entries where attempt_id=$1::uuid`, [id]);
await db.query(`delete from attempt_answers where attempt_question_id in (select id from attempt_questions where attempt_id=$1::uuid)`, [id]);
await db.query(`delete from attempt_answer_keys where attempt_question_id in (select id from attempt_questions where attempt_id=$1::uuid)`, [id]);
await db.query(`delete from attempt_questions where attempt_id=$1::uuid`, [id]);
await db.query(`delete from exam_attempts where id=$1::uuid`, [id]);
await db.query(`delete from exam_paper_questions where paper_id=$1::uuid`, [paper]);
await db.query(`delete from exam_papers where id=$1::uuid`, [paper]);
await db.end();
console.log("RANKING OK");
