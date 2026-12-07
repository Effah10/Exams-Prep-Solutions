import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("../../scripts/local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
await db.connect();
const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
const as = async (id) => {
  await db.query("reset role");
  await one("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await db.query("set local role authenticated");
};
const rejects = async (fn, code) => {
  await db.query("savepoint denied");
  await assert.rejects(fn, { code });
  await db.query("rollback to denied");
};
try {
  await db.query("begin");
  const fixture = (await db.query(`select a.student_id, a.id prior, a.exam_paper_id mixed
    from public.exam_attempts a where a.active_section='done' and a.section_b_closed_at is not null
    and a.paper_snapshot->>'paperType'='mixed' and a.follow_on_paper_id is null
    order by a.submitted_at desc limit 1`)).rows[0];
  assert.ok(fixture);
  const student = fixture.student_id;
  const pair = (await db.query("select objective_paper_id, theory_paper_id from public.exam_paper_full_exam_pairs order by objective_paper_id limit 1")).rows[0];
  const marker = randomUUID();
  await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,jsonb_build_object('full_name','Fixture Marker'))", [marker, marker+"@example.test"]);
  await db.query("update public.profiles set role='admin',is_active=true where id=$1",[marker]);
  await db.query("select public.admin_bootstrap_membership($1,'super_admin')",[marker]);
  const guideQuestion = await one(`select epq.question_id from public.exam_paper_questions epq join public.questions q on q.id=epq.question_id
    where epq.paper_id=$1 and q.question_type='theory' order by epq.display_order limit 1`,[fixture.mixed]);
  await db.query("insert into public.theory_marking_points(question_id,point_text,marks,display_order) values ($1,'Fixture guide point',1,1)",[guideQuestion]);
  const start = (paper, follow = null) => one("select public.student_start_past_paper($1,gen_random_uuid(),$2)",[paper,follow]);
  const submit = (id, section) => one("select public.student_learning_submit($1,$2)",[id,section]);
  const open = (id) => one("select public.student_open_learning_attempt($1)",[id]);
  const released = (id) => one("select public.student_mixed_theory_result($1)",[id]);
  const beginTheory = async (id) => {
    await submit(id,"A");
    return one("select public.student_start_section_b($1)",[id]);
  };
  const saveAnswer = (id, item) => one("select public.student_learning_save_theory_response($1,$2,$3,'Saved fixture response',1)",
    [id,item.attemptQuestionId,item.question.nodes.find((node) => node.answerable).key]);
  await as(student);
  const skipped = await start(fixture.mixed);
  await submit(skipped.attemptId,"A");
  await db.query("select public.student_finish_section_a_only($1)",[skipped.attemptId]);
  const unstarted = await start(fixture.mixed);
  await submit(unstarted.attemptId,"A");
  const native = await start(fixture.mixed);
  const b = await beginTheory(native.attemptId);
  assert.equal((await saveAnswer(native.attemptId,b.questions[0])).text,"Saved fixture response");
  const submitted = await submit(native.attemptId,"B");
  await db.query("reset role");
  const ranking = () => one("select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) from public.ranking_entries r where attempt_id=$1",[native.attemptId]);
  const initialRanking = await ranking();
  await as(student);
  assert.equal(await released(native.attemptId),null);
  const paired = await start(pair.objective_paper_id,pair.theory_paper_id);
  const pairedB = await beginTheory(paired.attemptId);
  await saveAnswer(paired.attemptId, pairedB.questions[0]);
  await submit(paired.attemptId,"B");
  const standalone = await start(pair.theory_paper_id);
  await saveAnswer(standalone.attemptId,standalone.questions[0]);
  await submit(standalone.attemptId,null);
  await rejects(() => one("select public.admin_theory_assessment($1)",[native.attemptId]),"42501");

  await as(marker);
  const queue = async (paper) => (await one("select public.admin_theory_marking_queue(null,$1,null,50,0)",[paper])).items;
  const rows = await queue(fixture.mixed);
  for (const id of [fixture.prior,native.attemptId]) assert.equal(rows.filter((row)=>row.attemptId===id).length,1);
  assert.equal(rows.find((row)=>row.attemptId===native.attemptId).answered,1);
  for (const id of [skipped.attemptId,unstarted.attemptId]) {
    assert.ok(!rows.some((row)=>row.attemptId===id));
    await rejects(()=>one("select public.admin_theory_assessment($1)",[id]),"P0002");
  }
  assert.equal((await queue(pair.objective_paper_id)).filter((row)=>row.attemptId===paired.attemptId).length,1);
  assert.equal((await queue(pair.theory_paper_id)).filter((row)=>row.attemptId===standalone.attemptId).length,1);
  const detail = (id)=>one("select public.admin_theory_assessment($1)",[id]);
  const marks = async (id, obj) => {
    const d = await detail(id);
    assert.equal(d.assessment.status,"awaiting");
    assert.ok(d.questions.every((q)=>q.question.questionType==="theory"));
    assert.ok(Object.values(d.questions[0].responses).some((r)=>r.text==="Saved fixture response"));
    if (obj) assert.ok(d.questions[0].guide.some((p)=>p.pointText==="Fixture guide point"));
    let revision=d.assessment.revision;
    if(obj) await rejects(()=>one("select public.admin_save_theory_assessment_question($1,$2,'{}',null,$3)",[id,obj,revision]),"22023");
    for (const q of d.questions) {
      const draft = Object.fromEntries(q.scheme.targets.map((target)=>[target.key,Number(target.maximum)/2]));
      revision = (await one("select public.admin_save_theory_assessment_question($1,$2,$3,null,$4)",[id,q.attemptQuestionId,draft,revision])).revision;
    }
    await as(student);
    assert.equal(await released(id),null);
    await as(marker);
    const result = await one("select public.admin_finalise_theory_assessment($1,$2)",[id,revision]);
    assert.equal((await one("select public.admin_finalise_theory_assessment($1,$2)",[id,revision])).changed,false);
    return result;
  };
  const result = await marks(native.attemptId,native.questions[0].attemptQuestionId);
  const pairResult = await marks(paired.attemptId);
  await marks(standalone.attemptId);
  await as(student);
  const reopened=await open(native.attemptId);
  assert.equal(reopened.percentage,submitted.percentage);
  assert.equal(reopened.maximumScore,submitted.maximumScore);
  assert.equal(Number((await released(native.attemptId)).awarded),Number(result.awardedTotal));
  assert.equal(Number(result.maximumTotal),b.questions.reduce((sum,q)=>sum+Number(q.question.marks),0));
  assert.equal(Number((await released(paired.attemptId)).maximum),Number(pairResult.maximumTotal));
  assert.equal(await released(skipped.attemptId),null);
  await db.query("reset role");
  assert.equal(await one("select count(*)::int from public.theory_assessments where attempt_id=$1",[native.attemptId]),1);
  assert.equal(await one("select count(*)::int from public.theory_assessments where attempt_id=$1",[skipped.attemptId]),0);
  assert.ok(await one("select count(*)::int from public.ranking_entries where attempt_id=$1",[native.attemptId])<=1);
  assert.deepEqual(await ranking(),initialRanking);
  console.log("PASS: native mixed, paired and standalone marking, existing submitted queue recovery, skip exclusion, permissions, draft privacy, release and replay");
  if (process.env.MARKING_BROWSER === "1") {
    const email = await one("select email from auth.users where id=$1",[student]);
    await db.query("commit");
    const { chromium } = createRequire(new URL("../../scripts/local-023-browser/package.json", import.meta.url))("playwright-core");
    const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
    try {
      const page = await browser.newPage();
      const base = "http://127.0.0.1:3114";
      await page.goto(base + "/login");
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="password"]').fill("Runner!Test-141-Password");
      await page.locator('button[type="submit"]').click();
      await page.waitForURL("**/student/**");
      await page.goto(base + "/student/past-papers/" + native.attemptId + "/results");
      const summary = page.getByTestId("theory-marked-result");
      await summary.waitFor();
      assert.equal(await summary.innerText(), "Section B marks: " + result.awardedTotal + " / " + result.maximumTotal);
      assert.equal(await page.getByTestId("theory-awaiting-marking").count(),0);
      console.log("PASS: Chrome shows released Section B marks on the student's results page");
    } finally {
      await browser.close();
    }
  }
} finally {
  await db.query("rollback");
  await db.end();
}
