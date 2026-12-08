/**
 * Disposable local verification for migration 155.
 * SQL: admin_import_workspace_page + archive preserve.
 * Chrome: authenticated Import Centre against local Next + local Supabase.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"));
const { Client } = require("pg");
const { chromium } = createRequire(path.join(root, "scripts/local-023-browser/package.json"))("playwright-core");

function parseStatusEnv(text) {
  const map = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=\"?(.*?)\"?$/.exec(line.trim());
    if (match) map[match[1]] = match[2];
  }
  return map;
}

const statusOut = await new Promise((resolve, reject) => {
  const child = spawn("npx", ["supabase", "status", "-o", "env"], { cwd: root, shell: true });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });
  child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err || out || String(code)))));
});
const envMap = parseStatusEnv(statusOut);
const DB = envMap.DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const AUTH = (envMap.API_URL || "http://127.0.0.1:55430").replace(/\/$/, "");
const SERVICE_KEY = envMap.SERVICE_ROLE_KEY;
const ANON_KEY = envMap.ANON_KEY;
assert.ok(SERVICE_KEY && ANON_KEY, "local supabase keys required");

const password = "Local!Lifecycle-155";
const token = randomUUID().slice(0, 8);
const appPort = 3125;
const APP = `http://127.0.0.1:${appPort}`;

const db = new Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => {
  const { rows } = await db.query(sql, params);
  return rows[0] ? Object.values(rows[0])[0] : null;
};

async function createStaff() {
  const email = `life155-${token}@example.test`;
  const response = await fetch(`${AUTH}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Lifecycle 155 Staff" },
    }),
  });
  const bodyText = await response.text();
  assert.ok(response.ok, `create user failed: ${response.status} ${bodyText}`);
  const { id } = JSON.parse(bodyText);
  await db.query(`update public.profiles set role='admin', is_active=true where id=$1`, [id]);
  await db.query(`select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[],'{}'::text[],null)`, [
    id,
  ]);
  return { id, email };
}

const staff = await createStaff();
const subject =
  (await one(`select id from public.subjects where slug='social-studies' limit 1`)) ||
  (await one(`select id from public.subjects order by name limit 1`));
assert.ok(subject, "need a subject");

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true)`);
await db.query(`select set_config('request.jwt.claim.sub',$1,true)`, [staff.id]);

const paper = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2098, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'draft')
   returning id`,
  [subject, `Life155 Paper ${token}`, token.slice(0, 6)],
);
const q1 = await one(
  `insert into public.questions (subject_id, question_type, question_text, status, version)
   values ($1,'objective','Life155 Q1','draft',1) returning id`,
  [subject],
);
const q2 = await one(
  `insert into public.questions (subject_id, question_type, question_text, status, version)
   values ($1,'objective','Life155 Q2','draft',1) returning id`,
  [subject],
);
const partial = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'completed',$2,10,repeat('c',64),$3,now(),'questions') returning id`,
  [staff.id, `${token}-partial.docx`, paper],
);
for (const [seq, qid] of [
  [1, q1],
  [2, q2],
]) {
  await db.query(
    `insert into public.import_batch_items
       (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings, saved_question_id)
     values ($1,$2,$2,'{}'::jsonb,'{"questionText":"Q","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"A"}'::jsonb,
             'saved', true, '[]'::jsonb, '[]'::jsonb, $3)`,
    [partial, seq, qid],
  );
}
await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1,$2,1,1)`,
  [paper, q1],
);
assert.equal(await one(`select public.import_batch_lifecycle($1)`, [partial]), "saved_unlinked");

await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1,$2,2,2)`,
  [paper, q2],
);
assert.equal(await one(`select public.import_batch_lifecycle($1)`, [partial]), "saved_linked");

await db.query(`update public.exam_papers set status='published' where id=$1`, [paper]);
assert.equal(await one(`select public.import_batch_lifecycle($1)`, [partial]), "published");

const answers = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, extracted_at, document_role, answer_key, import_group_id)
   values ($1,'completed',$2,8,repeat('d',64),now(),'answers',
           '{"entries":[{"number":1,"label":"A"}],"conflicts":[],"unmatched":[],"duplicates":[]}'::jsonb, $3)
   returning id`,
  [staff.id, `${token}-answers.docx`, partial],
);
await db.query(`update public.import_batches set import_group_id=$1 where id=$1`, [partial]);
assert.equal(await one(`select public.import_batch_lifecycle($1)`, [answers]), "answers_only");

const revision = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role, import_group_id)
   values ($1,'in_review',$2,12,repeat('e',64),$3,now(),'questions',$4) returning id`,
  [staff.id, `${token}-revision.docx`, paper, partial],
);
await db.query(
  `insert into public.import_batch_items
     (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings)
   values ($1,1,1,'{}'::jsonb,'{"questionText":"Rev","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":null}'::jsonb,
           'pending', false, '[]'::jsonb, '[]'::jsonb)`,
  [revision],
);
assert.equal(
  await one(`select public.import_workspace_lifecycle(array[$1::uuid,$2::uuid,$3::uuid])`, [partial, answers, revision]),
  "in_review",
);

await db.query(`set local role authenticated`);
const page = await one(
  `select public.admin_import_workspace_page(false, $1, null, null, 'in_review', null, 1, 20)`,
  [token],
);
const row = (page.workspaces || []).find((entry) => (entry.batchIds || []).includes(revision));
assert.ok(row, "revision workspace missing");
assert.equal(row.lifecycle, "in_review");
assert.equal(row.hasPublishedPaper, true);

const beforeStatus = await one(`select status from public.exam_papers where id=$1`, [paper]);
const beforeMembers = await one(`select count(*)::int from public.exam_paper_questions where paper_id=$1`, [paper]);
assert.equal(await one(`select public.admin_set_import_archive_state($1, true, 'in_review')`, [revision]), true);
assert.equal(await one(`select status from public.import_batches where id=$1`, [revision]), "abandoned");
assert.equal(await one(`select status from public.exam_papers where id=$1`, [paper]), beforeStatus);
assert.equal(await one(`select count(*)::int from public.exam_paper_questions where paper_id=$1`, [paper]), beforeMembers);
assert.equal(await one(`select count(*)::int from public.questions where id = any($1::uuid[])`, [[q1, q2]]), 2);
await db.query("rollback");
console.log("PASS: SQL lifecycle + admin_import_workspace_page + archive preserve");

// Persist UI fixture outside the rolled-back transaction.
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true)`);
const uiPaper = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2097, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'published')
   returning id`,
  [subject, `Life155 UI ${token}`, `u${token.slice(0, 5)}`],
);
const uq = await one(
  `insert into public.questions (subject_id, question_type, question_text, status, version)
   values ($1,'objective','UI Q','published',1) returning id`,
  [subject],
);
await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1,$2,1,1)`,
  [uiPaper, uq],
);
const uiBatch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'completed',$2,10,repeat('f',64),$3,now(),'questions') returning id`,
  [staff.id, `${token}-ui-published.docx`, uiPaper],
);
await db.query(
  `insert into public.import_batch_items
     (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings, saved_question_id)
   values ($1,1,1,'{}'::jsonb,'{"questionText":"UI","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"A"}'::jsonb,
           'saved', true, '[]'::jsonb, '[]'::jsonb, $2)`,
  [uiBatch, uq],
);
await db.query("commit");

const nextEnv = {
  ...process.env,
  PORT: String(appPort),
  NEXT_PUBLIC_SUPABASE_URL: AUTH,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  NEXT_PUBLIC_APP_URL: APP,
};
const nextLog = [];
const nextProc = spawn("npx", ["next", "dev", "--webpack", "-H", "127.0.0.1", "-p", String(appPort)], {
  cwd: root,
  shell: true,
  env: nextEnv,
  stdio: ["ignore", "pipe", "pipe"],
});
let nextReady = false;
const note = (chunk) => {
  const text = String(chunk);
  nextLog.push(text);
  if (/Ready in|Local:\s+http:\/\/127\.0\.0\.1:3125|started server/i.test(text)) nextReady = true;
};
nextProc.stdout.on("data", note);
nextProc.stderr.on("data", note);
nextProc.on("exit", (code) => {
  if (!nextReady) nextLog.push(`next exited early code=${code}`);
});

for (let i = 0; i < 120 && !nextReady; i += 1) {
  try {
    const res = await fetch(`${APP}/admin/login`);
    if (res.status > 0) {
      nextReady = true;
      break;
    }
  } catch {
    /* still booting */
  }
  await sleep(1000);
}
if (!nextReady) {
  nextProc.kill("SIGTERM");
  throw new Error(`local Next failed to start for Chrome check\n${nextLog.join("")}`);
}

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
try {
  const tab = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await tab.goto(`${APP}/admin/login`);
  await tab.locator('input[type="email"]').fill(staff.email);
  await tab.locator('input[type="password"]').fill(password);
  await tab.locator('button[type="submit"]').click();
  await tab.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login", {
    timeout: 90000,
  });
  await tab.goto(`${APP}/admin/questions/import?q=${encodeURIComponent(token)}`);
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 90000 });
  const badgeText = (await tab.getByTestId("import-workspace-badge").first().innerText()).trim();
  const actionText = (await tab.getByTestId("import-workspace-primary-action").first().innerText()).trim();
  assert.match(badgeText, /Published/i);
  assert.match(actionText, /View paper/i);
  // Filters agree with lifecycle
  await tab.getByText("Filters", { exact: true }).click();
  await tab.locator('select[name="status"]').selectOption("published");
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 60000 });
  assert.match((await tab.getByTestId("import-workspace-badge").first().innerText()).trim(), /Published/i);
  assert.match(
    (await tab.getByTestId("import-workspace-primary-action").first().innerText()).trim(),
    /View paper/i,
  );
  console.log("PASS: Chrome Import Centre", { badgeText, actionText });
} finally {
  await browser.close();
  nextProc.kill("SIGTERM");
  await db.end();
}
