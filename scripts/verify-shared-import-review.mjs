// Disposable Supabase acceptance check. Browser fixtures are committed locally for Chrome to read.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("./local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
await db.connect();
const one = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
const as = async (id) => {
  await db.query("reset role");
  await one("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await db.query("set local role authenticated");
};
const rejects = async (action, code) => {
  await db.query("savepoint denied");
  await assert.rejects(action, { code });
  await db.query("rollback to denied");
};
try {
  await db.query("begin");
  const useBrowser = process.env.IMPORT_HANDOVER_BROWSER === "1";
  const localPassword = "Local!Import-Handover-Fixture";
  const student = await one("select id from public.profiles where role='student' and is_active and public.has_active_entitlement(id) limit 1");
  const paper = await one("select p.id from public.exam_papers p where exists (select 1 from public.exam_paper_questions q where q.paper_id=p.id) limit 1");
  const team = await one("insert into public.admin_teams(name) values ($1) returning id", ["Import handover " + randomUUID()]);
  const accounts = new Map();
  async function staff(permissions, level = "client_admin") {
    let id = randomUUID();
    const email = id+"@example.test";
    if (useBrowser) {
      const key = process.env.IMPORT_WORKSPACE_SERVICE_KEY;
      assert.ok(key);
      const result = await fetch("http://127.0.0.1:55530/auth/v1/admin/users", {
        method: "POST",
        headers: { apikey: key, Authorization: "Bearer "+key, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: localPassword, email_confirm: true, user_metadata: { full_name: "Import Review Fixture" } }),
      });
      assert.ok(result.ok);
      id = (await result.json()).id;
      accounts.set(id,email);
    } else {
      await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,jsonb_build_object('full_name','Import Review Fixture'))", [id,email]);
    }
    await db.query("update public.profiles set role='admin',is_active=true where id=$1", [id]);
    await db.query("select public.admin_bootstrap_membership($1,$2,$3,null,$4::text[])", [id,level,level === "super_admin" ? null : team,permissions]);
    return id;
  }
  const owner = await staff([], "super_admin");
  const contributor = await staff(["content.view","content.contribute"]);
  const viewer = await staff(["content.view"]);
  const digest = randomUUID().replaceAll("-","").repeat(2);
  const insert = (actor,paperId,separate=false) => one(
    `insert into public.import_batches(created_by,status,source_filename,source_bytes,source_sha256,exam_paper_id,separate_import)
     values ($1,'in_review',$2||'.docx',100,$2,$3,$4) returning id`,[actor,digest,paperId,separate],
  );
  await as(owner);
  const shared = await insert(owner,paper);
  const privateId = await insert(owner,null,true);
  await db.query("reset role");
  const draft = (questionText) => ({
    questionText, correctOptionLabel: "A", answer: { status: "candidate", label: "A" },
    options: ["A","B","C","D"].map((label) => ({ label, text: "Fixture option " + label })),
  });
  await db.query("select set_config('eps.import_item_internal','1',true)");
  const item = (await db.query(
    `insert into public.import_batch_items(batch_id,sequence,extracted,working,updated_at)
     values ($1,1,$2,$2,clock_timestamp()-interval '1 hour') returning id,updated_at::text`,[shared,draft("Uploader draft")],
  )).rows[0];
  await db.query("select set_config('eps.import_item_internal','0',true)");
  const patch = (content) => one("select public.admin_patch_import_item_working($1,$2,$3,true)", [item.id,draft(content),item.updated_at]);
  await as(contributor);
  assert.equal(await one("select created_by from public.import_batches where id=$1",[shared]),owner);
  assert.equal(await one("select count(*)::int from public.import_batches where id=$1",[privateId]),0);
  assert.equal(await one("select working->>'questionText' from public.import_batch_items where id=$1",[item.id]),"Uploader draft");
  const changed = await patch("Contributor correction");
  assert.equal(changed.id,item.id);
  await rejects(()=>one("select public.admin_publish_import_paper($1)",[shared]),"42501");
  await rejects(()=>one("select public.admin_cleanup_import_shells(array[$1]::uuid[],false)",[shared]),"42501");
  await rejects(()=>insert(contributor,paper),"23505");
  const preMigrationArchive = await insert(contributor,paper,true);
  assert.equal(await one("select public.admin_set_import_archive_state($1,true,'in_review')",[shared]),true);
  assert.equal(await one("select public.admin_set_import_archive_state($1,false,'abandoned')",[shared]),true);
  await rejects(()=>one("select public.admin_set_import_archive_state($1,true,'in_review')",[privateId]),"42501");
  await as(owner);
  await db.query("update public.import_batches set status='completed' where id=$1",[shared]);
  await as(contributor);
  assert.equal(await one("select public.admin_set_import_archive_state($1,true,'completed')",[shared]),true);
  assert.equal(await one("select public.admin_set_import_archive_state($1,false,'abandoned')",[shared]),true);
  assert.equal(await one("select status from public.import_batches where id=$1",[shared]),"completed");
  await db.query("reset role");
  await db.query("update public.import_batches set status='completed' where id=$1",[preMigrationArchive]);
  await as(contributor);
  await one("select public.admin_set_import_archive_state($1,true,'completed')",[preMigrationArchive]);
  await db.query("reset role");
  await db.query("update public.import_batches set archived_from_status=null where id=$1",[preMigrationArchive]);
  await as(contributor);
  assert.equal(await one("select public.admin_set_import_archive_state($1,false,'abandoned')",[preMigrationArchive]),true);
  assert.equal(await one("select status from public.import_batches where id=$1",[preMigrationArchive]),"completed");
  await as(owner);
  await rejects(()=>patch("Stale overwrite"),"P0001");
  assert.equal(await one("select working->>'questionText' from public.import_batch_items where id=$1",[item.id]),"Contributor correction");
  assert.equal(await one("select updated_by from public.import_batch_items where id=$1",[item.id]),contributor);
  const shell = await one(`insert into public.import_batches(created_by,status,source_filename,source_bytes,source_sha256)
    values ($1,'abandoned','empty-shell.docx',1,$2) returning id`,[owner,randomUUID().replaceAll("-","").repeat(2)]);
  const cleanup = (ids, confirm) => one("select public.admin_cleanup_import_shells($1,$2)",[ids,confirm]);
  const preview = await cleanup([shell,shared],false);
  assert.equal(preview.find((entry)=>entry.id===shell).outcome,"eligible");
  assert.equal(preview.find((entry)=>entry.id===shared).outcome,"protected");
  await db.query("update public.import_batches set import_group_id=gen_random_uuid() where id=$1",[shell]);
  assert.equal((await cleanup([shell],true))[0].outcome,"protected");
  await db.query("update public.import_batches set import_group_id=null where id=$1",[shell]);
  assert.equal((await cleanup([shell],true))[0].outcome,"deleted");
  await as(viewer);
  assert.equal(await one("select count(*)::int from public.import_batch_items where id=$1",[item.id]),1);
  await rejects(()=>patch("Viewer edit"),"42501");
  await rejects(()=>one("select public.admin_set_import_archive_state($1,true,'completed')",[shared]),"42501");
  await as(student);
  assert.equal(await one("select count(*)::int from public.import_batch_items where id=$1",[item.id]),0);
  assert.equal(await one("select public.admin_can_view_import_batch($1)",[shared]),false);
  console.log("PASS: shared linked review, private unassigned batch, distinct uploader and editor, stale conflict, archive/restore, scoped SHA protection, viewer/student restrictions");
  await db.query("reset role");
  const subject = await one("select subject_id from public.exam_papers where id=$1",[paper]);
  const newPaper = await one(`insert into public.exam_papers(subject_id,year,title,paper_type,duration_minutes,status,questions_confirmed,exam_body,examination,session,country_code)
    values ($1,2001,$2,'objective',45,'draft',true,'Fixture Board','WASSCE','may_june','GH') returning id`,[subject,"Readiness fixture "+randomUUID()]);
  if (process.env.VERIFY_IMPORT_WARNING_RESOLUTION === "1") {
    const warningFixture = randomUUID();
    await db.query("select set_config('eps.import_item_internal','1',true)");
    const batch = await insert(owner,newPaper,true);
    const working = draft(`Which fixture choice should be selected? ${warningFixture}`);
    const stage = (sequence, kind, content, warnings, section = null) => one(`
      insert into public.import_batch_items(batch_id,sequence,source_number,item_kind,section_id,extracted,working,warnings)
      values ($1,$2,$2,$3,$4,$5,$5,$6) returning id`,
      [batch,sequence,kind,section,content,JSON.stringify(warnings)]);
    const objective = await stage(1,"objective",working,[{code:"theory_prompt_in_option",severity:"error"},{code:"manual_numbering",severity:"info"}]);
    const structural = await stage(2,"objective",working,[{code:"unsupported_content",severity:"error"}]);
    const theoryPaper = await one(`insert into public.exam_papers(subject_id,year,title,paper_type,status,exam_body,examination,session,country_code)
      values ($1,2001,$2,'theory','draft','Fixture Board','WASSCE','may_june','GH') returning id`,[subject,"Theory warning fixture "+randomUUID()]);
    const section = await one(`insert into public.import_batch_sections(batch_id,kind,ordinal,exam_paper_id)
      values ($1,'theory',1,$2) returning id`,[batch,theoryPaper]);
    const tree = {prompt:"Discuss effects on the individual.",parts:[],suggestion:{blocks:[{text:"Effects on the nation"},{text:"A suitable fixture answer."}]}};
    const theory = await stage(3,"theory",tree,[{code:"prompt_answer_scope_mismatch",severity:"warning"}],section);
    await db.query("select set_config('eps.import_item_internal','0',true)");
    const stamp = (id) => one("select updated_at::text from public.import_batch_items where id=$1",[id]);
    const save = async (id, payload, codes = null) => one("select public.admin_save_import_item($1,$2,$3,true,$4)",[id,await stamp(id),payload,codes]);
    const resolve = async (id, mode) => one("select public.admin_resolve_theory_scope_review($1,$2,$3)",[id,await stamp(id),mode]);
    await as(viewer);
    await rejects(()=>resolve(theory,"confirmed"),"42501");
    await rejects(()=>save(objective,working,["theory_prompt_in_option"]),"42501");
    await as(contributor);
    await rejects(()=>resolve(theory,null),"22023");
    await rejects(()=>resolve(theory,"junk"),"22023");
    await rejects(()=>resolve(theory,"corrected"),"23514");
    await rejects(async()=>one("select public.admin_resolve_import_item_warning($1,$2,'unsupported_content',null)",[structural,await stamp(structural)]),"23514");
    assert.equal((await save(structural,working,["unsupported_content"])).savedQuestionId,null);
    const first = await save(objective,working,["theory_prompt_in_option"]);
    assert.ok(first.savedQuestionId);
    assert.equal((await save(objective,working)).savedQuestionId,first.savedQuestionId);
    assert.equal(await one("select count(*)::int from public.exam_paper_questions where paper_id=$1",[newPaper]),1);
    const changed = await save(objective,{...working,questionText:`A revised fixture question? ${warningFixture}`},["theory_prompt_in_option"]);
    assert.ok(!changed.resolvedWarnings.includes("theory_prompt_in_option"));
    assert.ok((await resolve(theory,"confirmed")).resolvedWarnings.includes("prompt_answer_scope_mismatch"));
    await one("select public.admin_correct_theory_import_item($1,$2,$3)",[theory,await stamp(theory),{...tree,prompt:"Discuss two effects on the individual."}]);
    assert.equal(await one("select resolved_warnings ? 'prompt_answer_scope_mismatch' from public.import_batch_items where id=$1",[theory]),false);
    console.log("PASS: migration 163 shared role, RPC guards, objective save/repeat, theory confirmation and edit invalidation");
    if (useBrowser) {
      await db.query("reset role");
      await db.query("select set_config('eps.import_item_internal','1',true)");
      const browserObjective = await stage(4,"objective",draft(`Which browser fixture choice is correct? ${warningFixture}`),[{code:"theory_prompt_in_option",severity:"error"}]);
      await db.query("commit");
      const { chromium } = createRequire(new URL("./local-023-browser/package.json", import.meta.url))("playwright-core");
      const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
      try {
        const page = await browser.newPage();
        page.setDefaultTimeout(30000);
        const base = "http://127.0.0.1:3114";
        await page.goto(base+"/admin/login");
        await page.locator('input[type=email]').fill(accounts.get(contributor));
        await page.locator('input[type=password]').fill(localPassword);
        await page.locator('button[type=submit]').click();
        await page.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login");
        await page.goto(base+"/admin/questions/import/"+batch);
        await page.getByTestId("import-item-objective-4").click();
        await page.getByTestId("import-confirm-answer").check();
        await page.getByTestId("import-save").click();
        await page.getByTestId("import-confirm-review-ack").check();
        const objectiveSave = page.waitForResponse((response)=>response.request().method()==="POST" && response.url().endsWith(batch));
        await page.getByTestId("import-confirm-review-save").click();
        const objectiveResponse = await objectiveSave;
        assert.ok(objectiveResponse.ok());
        const browserQuestion = await one("select saved_question_id from public.import_batch_items where id=$1",[browserObjective]);
        const sentVersion = objectiveResponse.request().postData()?.match(/name="[^"]*expectedUpdatedAt"\r?\n\r?\n([^\r\n]+)/)?.[1];
        assert.ok(browserQuestion,JSON.stringify({sentVersion,actualVersion:await stamp(browserObjective),body:(await objectiveResponse.text()).slice(0,300)}));
        await page.reload();
        await page.getByTestId("import-filter-saved").click();
        await page.getByTestId("import-item-objective-4").click();
        await page.getByTestId("import-saved-bank").waitFor();
        const beforeObjectiveRepeat = await one("select count(*)::int from public.questions");
        await page.getByTestId("import-reopen-saved").click();
        const objectiveRepeat = page.waitForResponse((response)=>response.request().method()==="POST" && response.url().endsWith(batch));
        await page.getByTestId("import-save").click();
        assert.match(await (await objectiveRepeat).text(),/"ok":true/);
        await page.getByTestId("import-saved-bank").waitFor();
        assert.equal(await one("select count(*)::int from public.questions"),beforeObjectiveRepeat);
        assert.equal(await one("select saved_question_id from public.import_batch_items where id=$1",[browserObjective]),browserQuestion);
        assert.equal(await one("select count(*)::int from public.exam_paper_questions where paper_id=$1",[newPaper]),2);
        await page.getByTestId("import-filter-all").click();
        await page.getByTestId("import-item-theory-3").click();
        await page.getByTestId("theory-scope-confirm").click();
        await page.getByTestId("theory-scope-confirm").waitFor({state:"hidden"});
        await page.getByTestId("theory-approve-suggestion-root").click();
        await page.getByTestId("theory-save").click();
        await page.getByTestId("import-filter-saved").click();
        await page.getByTestId("import-item-theory-3").waitFor();
        const theoryQuestion = await one("select saved_question_id from public.import_batch_items where id=$1",[theory]);
        assert.ok(theoryQuestion);
        await page.reload();
        await page.getByTestId("import-filter-saved").click();
        await page.getByTestId("import-item-theory-3").click();
        await page.getByTestId("theory-scope-review").waitFor({state:"hidden"});
        assert.match(await page.getByTestId("import-filter-saved").innerText(),/\b2\b/);
        assert.match(await page.getByTestId("import-filter-all").innerText(),/\b4\b/);
        const beforeTheoryRepeat = await one("select count(*)::int from public.questions");
        const repeatedSave = page.waitForResponse((response)=>response.request().method()==="POST" && response.url().endsWith(batch));
        await page.getByTestId("theory-save").click();
        assert.match(await (await repeatedSave).text(),/"ok":true/);
        assert.equal(await one("select count(*)::int from public.questions"),beforeTheoryRepeat);
        assert.equal(await one("select saved_question_id from public.import_batch_items where id=$1",[theory]),theoryQuestion);
        assert.equal(await one("select count(*)::int from public.exam_paper_questions where paper_id=$1",[theoryPaper]),1);
        console.log("PASS: authenticated shared editor saved, refreshed and resaved both items with stable IDs and memberships");
      } finally {
        await browser.close();
      }
      await db.end();
      process.exit(0);
    }
    await db.query("rollback");
    process.exit(0);
  }
  const question = await one(`insert into public.questions(subject_id,question_type,question_text,explanation,status)
    values ($1,'objective','Which option is correct in this fixture?','The first option is correct.','draft') returning id`,[subject]);
  await db.query(`insert into public.question_options(question_id,option_label,option_text,is_correct,display_order)
    values ($1,'A','First option',true,1),($1,'B','Second option',false,2),($1,'C','Third option',false,3),($1,'D','Fourth option',false,4)`,[question]);
  await db.query("insert into public.exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,1,1)",[newPaper,question]);
  await as(student);
  const exams = () => one("select public.student_exams_catalogue()");
  const mockCount = async () => (await one("select public.student_mock_catalogue()")).subjects.find((s)=>s.subjectId===subject || s.id===subject)?.pools?.mixed ?? 0;
  assert.ok(!(await exams()).papers.some((p)=>p.id===newPaper));
  const beforeMock = await mockCount();
  await as(owner);
  const published = await one("select public.admin_publish_exam_paper($1,true)",[newPaper]);
  assert.ok(published.ok,JSON.stringify(published));
  await as(student);
  assert.ok((await exams()).papers.some((p)=>p.id===newPaper));
  assert.equal(await mockCount(),beforeMock+1);
  console.log("PASS: authored draft stayed hidden until publication; published paper reached Exams and its eligible question entered Mock");
  if (useBrowser) {
    await db.query("commit");
    const waiter = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres", application_name: "import-archive-lock-fixture" });
    await waiter.connect();
    try {
      const racedBatch = await one(`insert into public.import_batches(created_by,status,source_filename,source_bytes,source_sha256,exam_paper_id)
        values ($1,'completed','archive-race.docx',10,$2,$3) returning id`,[owner,randomUUID().replaceAll("-","").repeat(2),paper]);
      await db.query("begin");
      await db.query("update public.import_batches set exam_paper_id=null where id=$1",[racedBatch]);
      await waiter.query("begin");
      await waiter.query("select set_config('request.jwt.claim.sub',$1,true)",[contributor]);
      await waiter.query("set local role authenticated");
      const archive = waiter.query("select public.admin_set_import_archive_state($1,true,'completed')",[racedBatch])
        .then(() => "unexpected-success", (error) => error.code);
      let waiting = false;
      for (let tick = 0; tick < 60 && !waiting; tick++) {
        await db.query("select pg_stat_clear_snapshot()");
        waiting = await one("select exists(select 1 from pg_stat_activity where application_name='import-archive-lock-fixture' and wait_event_type='Lock')");
        if (!waiting) await new Promise((resolve) => setTimeout(resolve,10));
      }
      await db.query("commit");
      assert.ok(waiting,"archive must be waiting for the batch lock");
      assert.equal(await archive,"42501");
      assert.equal(await one("select status from public.import_batches where id=$1",[racedBatch]),"completed");
      console.log("PASS: archive rechecks access after waiting on a batch that becomes private");
    } finally {
      await db.query("rollback");
      await waiter.end();
    }
    const raceDigest = randomUUID().replaceAll("-","").repeat(2);
    const race = await Promise.all([owner, contributor].map(async (actor) => {
      const connection = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
      await connection.connect();
      try {
        await connection.query("begin");
        await connection.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
        await connection.query("set local role authenticated");
        await connection.query(`insert into public.import_batches(created_by,source_filename,source_bytes,source_sha256,exam_paper_id)
          values ($1,'simultaneous.docx',10,$2,$3)`,[actor,raceDigest,paper]);
        await connection.query("commit");
        return "created";
      } catch (error) {
        await connection.query("rollback");
        return error.code;
      } finally {
        await connection.end();
      }
    }));
    assert.deepEqual(race.sort(),["23505","created"]);
    const { chromium } = createRequire(new URL("./local-023-browser/package.json", import.meta.url))("playwright-core");
    const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
    try {
      let clientBatch;
      let clientPaper;
      for (const actor of [owner, contributor, viewer]) {
        const page = await browser.newPage();
        const base = "http://127.0.0.1:3114";
        await page.goto(base+"/admin/login");
        await page.locator('input[type="email"]').fill(accounts.get(actor));
        await page.locator('input[type="password"]').fill(localPassword);
        await page.locator('button[type="submit"]').click();
        await page.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login");
        await page.goto(base+"/admin/questions/import?q="+digest);
        await page.locator(`a[href="/admin/questions/import/${shared}"]`).first().waitFor();
        assert.equal(await page.locator(`a[href="/admin/questions/import/${privateId}"]`).count(), actor === owner ? 2 : 0);
        await page.goto(base+"/admin/questions/import/"+shared);
        await page.getByRole("heading", { name: digest+".docx", exact: true }).first().waitFor({ timeout: 10000 }).catch(async (error) => {
          console.log("Detail diagnostic", actor === owner ? "uploader" : actor === contributor ? "contributor" : "viewer",
            new URL(page.url()).pathname, (await page.locator("main").first().innerText().catch(() => "")).slice(0, 400));
          throw error;
        });
        if (actor === viewer) {
          assert.equal(await page.getByTestId("import-save").count(),0);
        }
        if (actor === owner) {
          const before = await one("select count(*)::int from public.exam_attempts where exam_paper_id=$1",[paper]);
          await page.goto(base+"/admin/exam-papers/"+paper+"?tab=preview");
          await page.getByTestId("paper-preview-question").first().waitFor();
          assert.equal(await one("select count(*)::int from public.exam_attempts where exam_paper_id=$1",[paper]),before);
          if (process.env.IMPORT_CLIENT_QUESTIONS && process.env.IMPORT_CLIENT_ANSWERS) {
            clientPaper = await one(`insert into public.exam_papers(subject_id,year,title,paper_type,duration_minutes,status,exam_body,examination,session,country_code)
              values ((select id from public.subjects where slug='integrated-science' limit 1),2024,$1,'mixed',120,'draft','WAEC','WASSCE','may_june','GH') returning id`,
            ["Integrated Science 2024 client DOCX " + randomUUID()]);
            await page.goto(base+"/admin/questions/import?paper="+clientPaper);
            await page.getByRole("button",{name:"Continue to documents"}).click();
            await page.getByText("Two separate documents",{exact:true}).click();
            await page.locator('input[type=file]').nth(0).setInputFiles(process.env.IMPORT_CLIENT_QUESTIONS);
            await page.locator('input[type=file]').nth(1).setInputFiles(process.env.IMPORT_CLIENT_ANSWERS);
            await page.getByRole("button",{name:"Continue to review"}).click();
            await page.waitForURL(/\/admin\/questions\/import\/[0-9a-f-]+/, {timeout:90000}).catch(async (error) => {
              console.log((await page.getByTestId("guided-import-wizard").innerText()).slice(-2500));
              throw error;
            });
            clientBatch = new URL(page.url()).pathname.split("/").at(-1);
            console.log("PASS: client question and separate answer DOCX uploaded through Chrome");
          }
        }
        if (actor === contributor && clientBatch) {
          await page.goto(base+"/admin/questions/import/"+clientBatch);
          await page.getByTestId("import-filename").waitFor();
          await page.getByTestId("import-item-objective-1").click();
          console.log("PASS: second contributor reopened client extraction");
          const answer = page.locator('input[type=radio][name^=correct-][value="0:A"]');
          await answer.check();
          assert.match(await page.getByTestId("import-option-0").inputValue(), /boiling/i);
          await page.getByTestId("import-confirm-answer").check();
          const saving = page.waitForResponse((response) => response.request().method() === "POST"
            && new URL(response.url()).pathname.endsWith(clientBatch));
          await page.getByTestId("import-save").click();
          assert.ok((await saving).ok());
          const saved = await one(`select saved_question_id from public.import_batch_items
            where batch_id=$1 and sequence=1 and working->>'correctOptionLabel'='A'`,[clientBatch]);
          assert.ok(saved,"source-confirmed answer must be saved to the Question Bank");
          console.log("PASS: second contributor saved the source-confirmed answer to the Question Bank");
          await page.goto(base+"/admin/exam-papers/"+clientPaper+"?tab=preview");
          await page.getByTestId("paper-preview-question").filter({hasText:"liquid changes into vapour"}).waitFor();
          console.log("PASS: student-style preview rendered the saved client question");
        }
        await page.close();
      }
      console.log("PASS: one winner for simultaneous linked uploads; Chrome role handover and no-attempt staff preview");
    } finally {
      await browser.close();
    }
  }
} finally {
  await db.query("rollback");
  await db.end();
}
