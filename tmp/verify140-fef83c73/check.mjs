import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("../../scripts/local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55541/postgres" });
await db.connect();
const value = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
const asStudent = async (id) => {
  await value("select set_config('request.jwt.claim.sub', $1, true)", [id]);
  await db.query("set local role authenticated");
};
try {
  await db.query("begin");
  const students = [randomUUID(), randomUUID()];
  for (const id of students) {
    await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,jsonb_build_object('full_name','Fixture Student'))", [id, id + "@example.test"]);
    await db.query("update public.profiles set is_active=true where id=$1", [id]);
    if (!(await value("select public.has_active_entitlement($1)", [id]))) {
      await db.query("insert into public.subscriptions(student_id,plan_id,status,source,starts_at,expires_at) values ($1,'55555555-5555-4555-8555-555555555555','trial','trial',now()-interval '1 day',now()+interval '14 days')", [id]);
    }
  }
  const subject = await value("select id from public.subjects where is_active order by name limit 1");
  const objective = await value("insert into public.questions(subject_id,question_type,question_text,status) values ($1,'objective','Choose two','published') returning id", [subject]);
  const correct = await value("insert into public.question_options(question_id,option_label,option_text,is_correct,display_order) values ($1,'B','Two',true,2) returning id", [objective]);
  await db.query("insert into public.question_options(question_id,option_label,option_text,is_correct,display_order) values ($1,'A','One',false,1)", [objective]);
  const theory = await value("insert into public.questions(subject_id,question_type,question_text,status,model_answer) values ($1,'theory','Explain','published','Fixture solution') returning id", [subject]);
  const paper = async (year, mixed) => {
    const id = await value(`insert into public.exam_papers(subject_id,year,paper_type,duration_minutes,section_a_duration_minutes,section_b_duration_minutes,status,ai_theory_marking,questions_confirmed,exam_body,examination,session,country_code)
      values ($1,$2,$3,90,$4,$5,'published',$6,true,'WAEC','WASSCE','may_june','GH') returning id`,
    [subject, year, mixed ? "mixed" : "objective", mixed ? 50 : null, mixed ? 40 : null, mixed]);
    await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,1,1,1)", [id, objective]);
    if (mixed) await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,2,2,10)", [id, theory]);
    return id;
  };
  const legacy = await paper(2050, false);
  const mixed = await paper(2051, true);
  const start = (id) => value("select public.student_start_past_paper($1,gen_random_uuid(),null)", [id]);
  await asStudent(students[1]);
  const other = await start(legacy);
  await value("select public.student_learning_save_answer($1,$2,$3,1)", [other.attemptId, other.questions[0].attemptQuestionId, correct]);
  await db.query("reset role");
  await asStudent(students[0]);
  const bad = await start(legacy);
  const good = await start(mixed);
  await db.query("reset role");
  await db.query("update public.exam_attempts set started_at=clock_timestamp()-interval '91 minutes', expires_at=clock_timestamp()-interval '1 minute' where id=any($1::uuid[])", [[other.attemptId,bad.attemptId]]);
  await db.query("delete from public.attempt_answer_keys where attempt_question_id=$1", [bad.questions[0].attemptQuestionId]);
  const snapshot = () => value(`select jsonb_build_array(to_jsonb(a),
    (select jsonb_agg(to_jsonb(x) order by x.id) from public.attempt_answers x join public.attempt_questions q on q.id=x.attempt_question_id where q.attempt_id=a.id),
    (select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.ranking_entries r where r.student_id=a.student_id))
    from public.exam_attempts a where a.id=$1`, [other.attemptId]);
  const before = await snapshot();
  assert.ok(before[1]?.length);
  await asStudent(students[0]);
  for (const sql of ["select public.student_learning_finalize_due($1::uuid)", "select public.student_learning_finalize_due()"]) {
    await db.query("savepoint denied");
    await assert.rejects(db.query(sql, sql.includes("$1") ? [students[1]] : []), { code: "42501" });
    await db.query("rollback to savepoint denied");
  }
  const exams = await value("select public.student_exams_catalogue()");
  assert.ok(exams.papers.some((p) => p.id === mixed));
  assert.ok((await value("select public.student_mock_catalogue()")).subjects.length);
  const open = () => value("select public.student_open_learning_attempt($1)", [good.attemptId]);
  assert.equal((await open()).section.activeSection, "A");
  assert.equal((await open()).section.sectionBExpiresAt, null);
  await value("select public.student_learning_submit($1,'A')", [good.attemptId]);
  const reopened = await open();
  assert.equal(reopened.section.activeSection, "break");
  assert.equal(reopened.section.sectionBExpiresAt, null);
  assert.deepEqual(reopened.questions, []);
  const b = await value("select public.student_start_section_b($1)", [good.attemptId]);
  assert.equal(b.section.activeSection, "B");
  assert.equal(b.questions[0].question.questionType, "theory");
  assert.ok(Math.abs(Date.parse(b.section.sectionBExpiresAt) - Date.parse(b.serverNow) - 40 * 60000) < 5000);
  await db.query("reset role");
  assert.deepEqual(await snapshot(), before);
  assert.equal(await value("select status from public.exam_attempts where id=$1", [bad.attemptId]), "in_progress");
  console.log("PASS: direct finaliser denied, cross-student attempt/answers/ranking unchanged, Exams and Mock available, resume A, submit A, reopen break, start timed B");
} finally {
  await db.query("rollback");
  await db.end();
}
