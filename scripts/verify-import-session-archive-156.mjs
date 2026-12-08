/**
 * Disposable-DB verify for migration 156: session distinctness, blank session,
 * hide-from-history, shell protect reasons, draft revision for published questions.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const { chromium } = createRequire(path.join(root, "scripts/local-023-browser/package.json"))("playwright-core");
const { spawnSync } = await import("node:child_process");

const statusOut = spawnSync("npx", ["supabase", "status", "-o", "env"], {
  cwd: root,
  shell: true,
  encoding: "utf8",
}).stdout;
const envMap = Object.fromEntries(
  statusOut
    .split(/\r?\n/)
    .map((line) => /^([A-Z0-9_]+)=\"?(.*?)\"?$/.exec(line.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const DB = envMap.DB_URL;
const AUTH = envMap.API_URL.replace(/\/$/, "");
const SERVICE_KEY = envMap.SERVICE_ROLE_KEY;
const APP = process.env.EPS_LOCAL_APP || "http://127.0.0.1:3114";
const password = "Local!Session-156";
const token = randomUUID().slice(0, 8);

const db = new Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0] || {})[0] ?? null;

const email = `sess156-${token}@example.test`;
const created = await fetch(`${AUTH}/auth/v1/admin/users`, {
  method: "POST",
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Session156" } }),
});
const createdBody = await created.text();
assert.ok(created.ok, createdBody);
const { id: adminId } = JSON.parse(createdBody);
await db.query(`update public.profiles set role='admin', is_active=true where id=$1`, [adminId]);
await db.query(`select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[],'{}'::text[],null)`, [adminId]);

const subject =
  (await one(`select id from public.subjects where slug='integrated-science' limit 1`)) ||
  (await one(`select id from public.subjects order by name limit 1`));
assert.ok(subject, "need subject");

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true)`);

const may = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2020, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'draft') returning id`,
  [subject, `Science May ${token}`, `m${token.slice(0, 5)}`],
);
const nov = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2020, $2, 'objective', 'WAEC', 'WASSCE', 'nov_dec', 'GH', 60, $3, 'draft') returning id`,
  [subject, `Science Nov ${token}`, `n${token.slice(0, 5)}`],
);
const blank = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2020, $2, 'objective', 'WAEC', 'WASSCE', null, 'GH', 60, $3, 'draft') returning id`,
  [subject, `Science Blank ${token}`, `b${token.slice(0, 5)}`],
);

assert.notEqual(may, nov);
assert.equal(await one(`select session from public.exam_papers where id=$1`, [may]), "may_june");
assert.equal(await one(`select session from public.exam_papers where id=$1`, [nov]), "nov_dec");
assert.equal(await one(`select session from public.exam_papers where id=$1`, [blank]), null);

const published = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2097, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'published') returning id`,
  [subject, `Pub ${token}`, `p${token.slice(0, 5)}`],
);
const pubQ = await one(
  `insert into public.questions (subject_id, question_type, question_text, status, version)
   values ($1,'objective','Published stem','published',1) returning id`,
  [subject],
);
await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1,$2,1,1)`,
  [published, pubQ],
);

const batch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'completed',$2,10,repeat('a',64),$3,now(),'questions') returning id`,
  [adminId, `${token}-pub-correct.docx`, published],
);
const item = await one(
  `insert into public.import_batch_items
     (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings, saved_question_id)
   values ($1,1,1,'{}'::jsonb,$2::jsonb,'saved', true, '[]'::jsonb, '[]'::jsonb, $3) returning id`,
  [
    batch,
    JSON.stringify({
      questionText: "Published stem",
      options: [
        { label: "A", text: "a" },
        { label: "B", text: "b" },
      ],
      correctOptionLabel: "A",
    }),
    pubQ,
  ],
);

const beforeMembers = await one(`select count(*)::int from public.exam_paper_questions where paper_id=$1 and question_id=$2`, [
  published,
  pubQ,
]);
const working = {
  questionText: "Corrected published stem",
  options: [
    { label: "A", text: "a" },
    { label: "B", text: "b" },
  ],
  correctOptionLabel: "A",
};

await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [adminId]);
await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
await db.query(`set local role authenticated`);

const saveResult = await one(
  `select public.admin_save_import_item(
      $1,
      (select updated_at from public.import_batch_items where id = $1),
      $2::jsonb,
      true,
      '{}'::text[],
      null,
      null
    )`,
  [item, JSON.stringify(working)],
);
assert.ok(saveResult?.savedQuestionId);
assert.notEqual(saveResult.savedQuestionId, pubQ);
assert.equal(
  await one(`select count(*)::int from public.exam_paper_questions where paper_id=$1 and question_id=$2`, [published, pubQ]),
  beforeMembers,
);
assert.equal(await one(`select status from public.questions where id=$1`, [pubQ]), "published");
assert.equal(await one(`select question_text from public.questions where id=$1`, [pubQ]), "Published stem");
assert.equal(await one(`select status from public.questions where id=$1`, [saveResult.savedQuestionId]), "draft");

const answerBatch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, document_role, answer_key, extracted_at)
   values ($1,'abandoned',$2,10,repeat('b',64),'answers','{"entries":[{"number":1,"label":"A"}]}'::jsonb,now()) returning id`,
  [adminId, `${token}-answers.docx`],
);
const emptyShell = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256)
   values ($1,'abandoned',$2,0,repeat('c',64)) returning id`,
  [adminId, `${token}-empty.docx`],
);

const outcomes = await one(`select public.admin_cleanup_import_shells(array[$1::uuid,$2::uuid], false)`, [
  answerBatch,
  emptyShell,
]);
const answerOutcome = outcomes.find((row) => row.id === answerBatch);
const emptyOutcome = outcomes.find((row) => row.id === emptyShell);
assert.equal(answerOutcome.outcome, "protected");
assert.equal(answerOutcome.reason, "has_answers");
assert.equal(emptyOutcome.outcome, "eligible");

await one(`select public.admin_hide_imports_from_history(array[$1::uuid])`, [answerBatch]);
assert.ok(await one(`select history_hidden_at is not null from public.import_batches where id=$1`, [answerBatch]));
assert.equal(await one(`select answer_key is not null from public.import_batches where id=$1`, [answerBatch]), true);

const mayBatch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'in_review',$2,10,repeat('d',64),$3,now(),'questions') returning id`,
  [adminId, `${token}-may.docx`, may],
);
const novBatch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'in_review',$2,10,repeat('e',64),$3,now(),'questions') returning id`,
  [adminId, `${token}-nov.docx`, nov],
);
await db.query("commit");

console.log("PASS: SQL session distinct + blank + hide history + shell reasons + published preserved", {
  may,
  nov,
  blank,
  answerOutcome,
  emptyOutcome,
});

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
try {
  const tab = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await tab.goto(`${APP}/admin/login`);
  await tab.locator('input[type="email"]').fill(email);
  await tab.locator('input[type="password"]').fill(password);
  await tab.locator('button[type="submit"]').click();
  await tab.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login", {
    timeout: 90000,
  });

  await tab.goto(`${APP}/admin/questions/import?q=${encodeURIComponent(token)}`);
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 90000 });
  const titles = await tab.locator('[data-testid="import-workspace-row"] h2').allTextContents();
  const joined = titles.join(" | ");
  assert.match(joined, /May\/June|May\/June/i);
  assert.match(joined, /Nov\/Dec/i);
  assert.ok(!/Science Blank.*·\s*·/.test(joined), "blank session must not leave a double separator gap");

  await tab.goto(`${APP}/admin/exam-papers?q=${encodeURIComponent(token)}`);
  await tab.getByTestId("exam-paper-list-row").first().waitFor({ timeout: 90000 });
  const sessions = await tab.locator('[data-testid="exam-paper-session"]').allTextContents();
  assert.ok(sessions.some((text) => /May\/June/i.test(text)));
  assert.ok(sessions.some((text) => /Nov\/Dec/i.test(text)));
  const blankRow = tab.locator('[data-testid="exam-paper-list-row"]').filter({ hasText: `Science Blank ${token}` });
  if (await blankRow.count()) {
    assert.equal(await blankRow.locator('[data-testid="exam-paper-session"]').count(), 0);
  }

  console.log("PASS: Chrome session display", { titles, sessions, app: APP, mayBatch, novBatch });
} finally {
  await browser.close();
  await db.end();
}
