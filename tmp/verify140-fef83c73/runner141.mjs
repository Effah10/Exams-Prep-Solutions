import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("../../scripts/local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
const { chromium } = createRequire(new URL("../../scripts/local-023-browser/package.json", import.meta.url))("playwright-core");
await db.connect();
const value = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
const asStudent = async (id) => {
  await value("select set_config('request.jwt.claim.sub', $1, true)", [id]);
  await db.query("set local role authenticated");
};
try {
  await db.query("begin");
  const students = [];
  const email = randomUUID() + "@example.com";
  const password = "Runner!Test-141-Password";
  for (const address of [email, randomUUID() + "@example.com"]) {
    const key = process.env.RUNNER_TEST_SERVICE_KEY;
    const response = await fetch("http://127.0.0.1:55530/auth/v1/admin/users", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ email: address, password, email_confirm: true, user_metadata: { full_name: "Fixture Student" } }),
    });
    assert.ok(response.ok, "local fixture account creation: " + response.status);
    const { id } = await response.json();
    students.push(id);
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
    if (mixed) await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,102,101,10)", [id, theory]);
    if (mixed) {
      for (let n = 2; n <= 100; n++) {
        const q = await value("insert into public.questions(subject_id,question_type,question_text,status) values ($1,'objective',$2,'published') returning id", [subject, "Objective " + n]);
        await db.query("insert into public.question_options(question_id,option_label,option_text,is_correct,display_order) values ($1,'A','One',false,1),($1,'B','Two',true,2)", [q]);
        await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,$3,$4,1)", [id, q, n + 1, n]);
      }
      for (let n = 2; n <= 3; n++) {
        const q = await value("insert into public.questions(subject_id,question_type,question_text,status,model_answer) values ($1,'theory',$2,'published','Fixture solution') returning id", [subject, "Comprehension " + n]);
        await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,$3,$4,10)", [id, q, 102 + n, 100 + n]);
      }
    }
    return id;
  };
  const year = await value("select coalesce(max(year),2049)+1 from public.exam_papers where subject_id=$1", [subject]);
  const legacy = await paper(year, false);
  const mixed = await paper(year + 1, true);
  const standalone = await value(`insert into public.exam_papers(subject_id,year,paper_type,duration_minutes,status,questions_confirmed,exam_body,examination,session,country_code,question_selection_rule,expected_question_count)
    values ($1,$2,'theory',40,'published',true,'WAEC','WASSCE','may_june','GH','answer_all',3) returning id`, [subject,year+2]);
  await db.query(`insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number,marks)
    select $1, epq.question_id, row_number() over(order by epq.display_order), row_number() over(order by epq.display_order), epq.marks
    from public.exam_paper_questions epq join public.questions q on q.id=epq.question_id where epq.paper_id=$2 and q.question_type='theory'`, [standalone,mixed]);
  await db.query("insert into public.exam_paper_full_exam_pairs(objective_paper_id,theory_paper_id) values ($1,$2)", [legacy, standalone]);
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
  await asStudent(students[0]);
  const skip = await start(mixed);
  await value("select public.student_learning_save_answer($1,$2,$3,1)", [skip.attemptId, skip.questions[0].attemptQuestionId, correct]);
  const full = await start(mixed);
  const theoryOnly = await start(standalone);
  const legacyResume = await start(legacy);
  await value("select public.student_learning_save_answer($1,$2,$3,1)", [legacyResume.attemptId, legacyResume.questions[0].attemptQuestionId, correct]);
  await db.query("commit");
  const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const base = "http://127.0.0.1:3114";
    await page.goto(base + "/login");
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL("**/student/**");
    const openAttempt = (id) => page.goto(base + "/student/past-papers/" + id);
    const submitA = async () => {
      await page.getByRole("button", { name: "Submit Section A", exact: true }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Submit Section A", exact: true }).click();
      await page.getByTestId("section-a-complete").waitFor();
    };
    await openAttempt(legacyResume.attemptId);
    await page.locator('[role="radio"][aria-checked="true"]').waitFor({ timeout: 8000 }).catch(async (error) => {
      console.error((await page.locator("main").first().innerText()).slice(0, 800));
      throw error;
    });
    await openAttempt(theoryOnly.attemptId);
    await page.getByText("Explain", { exact: true }).waitFor();
    assert.equal(await page.getByText("Comprehension 2", { exact: true }).count(), 0);
    await openAttempt(skip.attemptId);
    assert.equal(await page.getByRole("radiogroup").count(), 2);
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await page.getByRole("radiogroup").count(), 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await submitA();
    await page.reload();
    await page.getByRole("button", { name: "Finish paper with Section A only" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Finish paper with Section A only" }).click();
    await page.getByTestId("mixed-past-paper-results").waitFor();
    assert.match(await page.getByTestId("mixed-past-paper-results").innerText(), /1 \/ 100 \(1%\)/);
    await page.getByText("Section B · Skipped").waitFor();
    await openAttempt(full.attemptId);
    await submitA();
    await page.getByTestId("start-section-b").click();
    await page.getByText("Question 1 of 3", { exact: false }).first().waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Question 2 of 3", { exact: false }).first().waitFor();
    assert.equal(await page.getByText("Comprehension 3", { exact: true }).count(), 0);
    const invalid = "x".repeat(20001);
    await page.locator("textarea").fill(invalid);
    await page.getByRole("button", { name: "Submit Section B", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit Section B", exact: true }).click();
    await page.getByText("An answer could not be saved.", { exact: false }).waitFor();
    assert.equal(await page.locator("textarea").inputValue(), invalid);
    const save = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(full.attemptId));
    await page.locator("textarea").fill("Saved comprehension response");
    await save;
    await page.reload();
    await page.getByTestId("open-question-navigator").click();
    await page.getByRole("dialog").getByRole("button", { name: /question 2/i }).click();
    assert.equal(await page.locator("textarea").inputValue(), "Saved comprehension response");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Question 3 of 3", { exact: false }).first().waitFor();
    await page.getByRole("button", { name: "Submit Section B", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit Section B", exact: true }).click();
    await page.getByTestId("mixed-past-paper-results").waitFor();
    await page.getByText("Review full paper", { exact: true }).first().click();
    await page.getByTestId("theory-awaiting-marking").waitFor();
  } finally {
    await browser.close();
  }
  await db.query("begin");
  await asStudent(students[0]);
  const paired = await value("select public.student_start_past_paper($1,gen_random_uuid(),$2)", [legacy,standalone]);
  assert.equal(paired.section.activeSection, "A");
  await value("select public.student_learning_submit($1,'A')", [paired.attemptId]);
  assert.equal((await value("select public.student_start_section_b($1)", [paired.attemptId])).questions.length, 3);
  await db.query("savepoint stale_skip");
  await assert.rejects(value("select public.student_finish_section_a_only($1)", [paired.attemptId]), /PRACTICE_SECTION_NOT_READY/);
  await db.query("rollback to savepoint stale_skip");
  await value("select public.student_finish_section_a_only($1)", [skip.attemptId]);
  await db.query("savepoint stale_start");
  await assert.rejects(value("select public.student_start_section_b($1)", [skip.attemptId]), /PRACTICE_INCOMPATIBLE_ATTEMPT/);
  await db.query("rollback to savepoint stale_start");
  await db.query("reset role");
  assert.equal(await value("select count(*)::int from public.theory_assessments where attempt_id=$1", [skip.attemptId]), 0);
  assert.equal(await value("select section_b_expires_at from public.exam_attempts where id=$1", [skip.attemptId]), null);
  assert.ok(await value("select count(*)::int from public.ranking_entries where attempt_id=$1", [skip.attemptId]) <= 1);
  console.log("PASS: browser skip and full paths, RPC skip retry and stale start rejection");
} finally {
  await db.query("rollback");
  await db.end();
}
