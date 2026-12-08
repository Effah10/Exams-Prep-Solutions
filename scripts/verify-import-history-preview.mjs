// Authenticated acceptance checks for the disposable loopback stack.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const { Client } = createRequire(new URL("./local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const { chromium } = createRequire(new URL("./local-023-browser/package.json", import.meta.url))("playwright-core");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
const key = process.env.IMPORT_WORKSPACE_SERVICE_KEY;
assert.ok(key);
const source = process.env.IMPORT_SOCIAL_STUDIES_DOCS;
assert.ok(source);
const password = "Local!Import-History-Preview";
const base = "http://127.0.0.1:3114";
const history = base + "/admin/questions/import";
const token = randomUUID();
await db.connect();
const one = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
const team = await one("insert into admin_teams(name) values ($1) returning id", ["Preview " + token]);

async function createStaff(level, permissions = []) {
  const email = randomUUID() + "@example.test";
  const response = await fetch("http://127.0.0.1:55530/auth/v1/admin/users", {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Local Preview Staff" } }),
  });
  assert.ok(response.ok);
  const { id } = await response.json();
  await db.query("update profiles set role='admin',is_active=true where id=$1", [id]);
  await db.query("select admin_bootstrap_membership($1,$2,$3,null,$4::text[])", [id, level, level === "super_admin" ? null : team, permissions]);
  return { id, email, level };
}

const admin = await createStaff("super_admin");
const contributor = await createStaff("client_admin", ["content.view", "content.contribute"]);
const subject = await one("select id from subjects where slug='social-studies' limit 1");
assert.ok(subject);
const makePaper = (kind, title) => one(`insert into exam_papers
  (subject_id,year,title,paper_type,exam_body,examination,session,country_code,duration_minutes,paper_number)
  values ($1,2024,$2,$3,'WAEC','WASSCE','may_june','GH',60,$4) returning id`, [subject, title, kind, randomUUID().slice(0, 8)]);
const destination = await makePaper("objective", "Social Studies 2024 upload destination");
const objective = await makePaper("objective", "Social Studies 2024 Objective");
const theory = await makePaper("theory", "Social Studies 2024 Theory");
const objectivePath = join(source, "2024 WASSCE OBJECTIVES.docx");
const extraction = extractPaperDocx(readFileSync(objectivePath));
assert.equal(extraction.status, "ok");
const questions = extraction.result.sections.find((section) => section.kind === "objective").extraction.questions;
assert.equal(questions.length, 50);
await db.query("begin");
await db.query("select set_config('eps.import_item_internal','1',true)");
for (const [index, question] of questions.entries()) {
  const qid = await one("insert into questions(subject_id,question_type,question_text,status) values ($1,'objective',$2,'draft') returning id", [subject, question.questionText]);
  for (const [position, option] of question.options.entries()) {
    await db.query("insert into question_options(question_id,option_label,option_text,display_order,is_correct) values ($1,$2,$3,$4,false)", [qid, option.label, option.text, position + 1]);
  }
  await db.query("insert into exam_paper_questions(paper_id,question_id,display_order,source_number) values ($1,$2,$3,$4)", [objective, qid, index + 1, question.sourceNumber]);
}
for (const index of [1, 2]) {
  const qid = await one(`insert into questions(subject_id,question_type,question_text,status,model_answer)
    values ($1,'theory',$2,'draft','Private solution sentinel') returning id`, [subject, "Staff theory prompt " + index]);
  await db.query("insert into exam_paper_questions(paper_id,question_id,display_order,source_number,marks) values ($1,$2,$3,$3,5)", [theory, qid, index]);
  await db.query(`insert into theory_question_parts(question_id,stable_key,source_label,prompt,display_order,marks)
    values ($1,'a','a','Theory subpart preview',1,5)`, [qid]);
}
const insertBatch = (owner, label, paper, date) => one(`insert into import_batches
  (created_by,source_filename,source_bytes,source_sha256,exam_paper_id,updated_at)
  values ($1,$2,8,$3,$4,$5) returning id`, [owner, `${token} ${label}.docx`, randomUUID().replaceAll("-", "").repeat(2), paper, date]);
const oldLinked = await insertBatch(admin.id, "old linked", objective, "2020-01-01");
const privateBatches = new Map([
  [admin.id, await insertBatch(admin.id, "owner only", null, "2025-01-01")],
  [contributor.id, await insertBatch(contributor.id, "contributor only", null, "2025-01-02")],
]);
for (let index = 0; index < 23; index++) await insertBatch(admin.id, "new " + index, null, new Date());
await db.query("commit");

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
try {
  for (const who of [admin, contributor]) {
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [who.id]);
    await db.query("set local role authenticated");
    for (const [archived, subjectFilter, oldPaperFilter] of [
      [false, null, null], [false, null, destination], [true, subject, destination],
    ]) {
      const original = await one("select admin_import_workspace_page($1,'',$2,null,null,$3,1)", [archived, subjectFilter, oldPaperFilter]);
      assert.equal(original.total === 0, Boolean(oldPaperFilter));
      console.log(who.level, { archived, uploadDestination: Boolean(oldPaperFilter), oldRpcTotal: original.total });
    }
    await db.query("rollback");
    const tab = await browser.newPage({ viewport: { width: 1460, height: 920 } });
    await tab.goto(base + "/admin/login");
    await tab.locator('input[type="email"]').fill(who.email);
    await tab.locator('input[type="password"]').fill(password);
    await tab.locator('button[type="submit"]').click();
    await tab.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login");
    const rows = tab.getByTestId("import-workspace-row");
    for (const suffix of ["", "?paper=" + destination]) {
      await tab.goto(history + suffix);
      await rows.first().waitFor();
    }
    await tab.goto(history + `?subject=${subject}&paper=${destination}&archived=1`);
    await tab.getByRole("button", { name: "Continue to documents" }).click();
    await tab.getByText("One combined document", { exact: true }).click();
    await tab.locator('input[type="file"]').first().setInputFiles(objectivePath);
    const wizard = tab.getByTestId("guided-import-wizard");
    await wizard.getByText("2024 WASSCE OBJECTIVES.docx", { exact: true }).waitFor();
    const clear = tab.getByRole("button", { name: "Clear all" });
    await clear.click();
    await tab.waitForURL((url) => url.searchParams.get("paper") === destination && !url.searchParams.has("archived") && !url.searchParams.has("subject"));
    await rows.first().waitFor();
    await wizard.getByText("2024 WASSCE OBJECTIVES.docx", { exact: true }).waitFor();
    await tab.getByText("Filters", { exact: true }).click();
    await tab.locator('select[name="historyPaper"]').selectOption(destination);
    await tab.getByText("No workspaces match these filters.").waitFor();
    assert.equal(new URL(tab.url()).searchParams.get("historyPaper"), destination);
    await tab.locator('select[name="historyPaper"]').selectOption("");
    await rows.first().waitFor();
    await tab.getByRole("button", { name: "Done", exact: true }).click();
    await wizard.getByText("2024 WASSCE OBJECTIVES.docx", { exact: true }).waitFor();
    const search = tab.getByRole("textbox", { name: "Search imports" });
    await search.fill(token + " old linked");
    await rows.getByRole("link", { name: "Resume", exact: true }).first().waitFor();
    await tab.waitForURL((url) => url.searchParams.get("q") === token + " old linked");
    assert.equal(await rows.count(), 1);
    assert.ok(await rows.locator(`a[href$="/${oldLinked}"]`).count());
    await search.fill(token);
    await tab.waitForURL((url) => url.searchParams.get("q") === token);
    const other = who.id === admin.id ? contributor : admin;
    await tab.locator('select[name="size"]').selectOption("20");
    await tab.waitForURL((url) => url.searchParams.get("size") === "20");
    if (who.id === admin.id) {
      assert.equal(await rows.count(), 20);
      await tab.getByRole("link", { name: "Next", exact: true }).click();
      await tab.waitForURL((url) => url.searchParams.get("page") === "2");
      await tab.goBack();
      await tab.reload();
      assert.equal(await rows.count(), 20);
    }
    await search.fill(token + (who.id === admin.id ? " owner only" : " contributor only"));
    await tab.waitForURL((url) => url.searchParams.get("q")?.endsWith(" only"));
    assert.ok(await rows.locator(`a[href$="/${privateBatches.get(who.id)}"]`).count());
    await search.fill(token + (other.id === admin.id ? " owner only" : " contributor only"));
    await tab.getByText("No workspaces match these filters.").waitFor();
    console.log("PASS:", who.level, "history URLs, retained file, older linked and own unassigned visibility");

    if (who.id === admin.id) {
      const preview = (id) => base + "/admin/exam-papers/" + id + "?tab=preview";
      await tab.goto(preview(objective));
      const cards = tab.getByTestId("paper-preview-question");
      const verify = async (first, last) => {
        await cards.getByRole("heading", { name: `Question ${first} of 50` }).waitFor();
        await cards.getByRole("heading", { name: `Question ${last} of 50` }).waitFor();
        assert.equal(await cards.count(), 2);
        assert.ok(await cards.getByRole("radio").count() > 0);
      };
      await verify(1, 2);
      await tab.getByRole("link", { name: "Next", exact: true }).click();
      await verify(3, 4);
      await tab.getByRole("navigation", { name: "Question navigator" }).getByRole("link", { name: "50", exact: true }).click();
      await verify(49, 50);
      await tab.setViewportSize({ width: 390, height: 844 });
      await verify(49, 50);
      await tab.goto(preview(theory));
      await cards.getByText("Theory subpart preview").waitFor();
      assert.equal(await cards.count(), 1);
      assert.equal(await tab.getByText("Private solution sentinel").count(), 0);
      await tab.getByRole("link", { name: "Next", exact: true }).click();
      await cards.getByText("Staff theory prompt 2").waitFor();
      assert.equal(await one("select count(*)::int from exam_attempts where exam_paper_id in ($1,$2)", [objective,theory]), 0);
      console.log("PASS: real Social Studies question content in objective preview pairs, mobile theory, no solution or attempt");
      const rpc = "public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer)";
      await db.query(`revoke execute on function ${rpc} from authenticated`);
      try {
        await tab.goto(history);
        await tab.getByText("Import information could not be loaded.", { exact: true }).waitFor();
        assert.equal(await tab.getByText("No workspaces match these filters.").count(), 0);
        console.log("PASS: failed history request renders an error instead of an empty list");
      } finally {
        await db.query(`grant execute on function ${rpc} to authenticated`);
      }
    } else {
      await wizard.getByRole("button", { name: "Continue to review" }).click();
      await tab.waitForURL(/\/admin\/questions\/import\/[0-9a-f-]+/, { timeout: 60000 });
      const batch = new URL(tab.url()).pathname.split("/").at(-1);
      assert.equal(await one("select count(*)::int from import_batch_items where batch_id=$1", [batch]), 50);
      assert.equal(await one("select exam_paper_id from import_batches where id=$1", [batch]), destination);
      await tab.getByTestId("import-item-objective-1").click();
      const createNew = tab.getByRole("button", { name: "Create as new question" });
      if (await createNew.isVisible()) await createNew.click();
      const confirm = tab.getByTestId("import-confirm-answer");
      await confirm.check();
      const saving = tab.waitForResponse((response) => response.request().method() === "POST"
        && new URL(response.url()).pathname.endsWith(batch));
      await tab.getByTestId("import-save").click();
      assert.ok((await saving).ok());
      assert.ok(await one("select saved_question_id from import_batch_items where batch_id=$1 and source_number=1", [batch]));
      console.log("PASS: retained client DOCX uploaded and extracted 50 questions, then saved question 1");
    }
    await tab.close();
  }
} finally {
  await browser.close();
  await db.end();
}
