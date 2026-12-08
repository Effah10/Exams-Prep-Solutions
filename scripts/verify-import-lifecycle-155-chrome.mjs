/**
 * Chrome half of lifecycle 155 verify against the already-running local Next (3114).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const { chromium } = createRequire(path.join(root, "scripts/local-023-browser/package.json"))("playwright-core");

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
const password = "Local!Lifecycle-155";
const token = randomUUID().slice(0, 8);

const db = new Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0] || {})[0] ?? null;

const email = `life155c-${token}@example.test`;
const created = await fetch(`${AUTH}/auth/v1/admin/users`, {
  method: "POST",
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Life155 Chrome" } }),
});
const body = await created.text();
assert.ok(created.ok, body);
const { id } = JSON.parse(body);
await db.query(`update public.profiles set role='admin', is_active=true where id=$1`, [id]);
await db.query(`select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[],'{}'::text[],null)`, [id]);

const subject =
  (await one(`select id from public.subjects where slug='social-studies' limit 1`)) ||
  (await one(`select id from public.subjects order by name limit 1`));
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true)`);
const paper = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2096, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'published') returning id`,
  [subject, `Life155 Chrome ${token}`, `c${token.slice(0, 5)}`],
);
const qid = await one(
  `insert into public.questions (subject_id, question_type, question_text, status, version)
   values ($1,'objective','Chrome Q','published',1) returning id`,
  [subject],
);
await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1,$2,1,1)`,
  [paper, qid],
);
const batch = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, extracted_at, document_role)
   values ($1,'completed',$2,10,repeat('9',64),$3,now(),'questions') returning id`,
  [id, `${token}-chrome-published.docx`, paper],
);
await db.query(
  `insert into public.import_batch_items
     (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings, saved_question_id)
   values ($1,1,1,'{}'::jsonb,'{"questionText":"Chrome","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"A"}'::jsonb,
           'saved', true, '[]'::jsonb, '[]'::jsonb, $2)`,
  [batch, qid],
);
assert.equal(await one(`select public.import_batch_lifecycle($1)`, [batch]), "published");
await db.query("commit");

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
  const badgeText = (await tab.getByTestId("import-workspace-badge").first().innerText()).trim();
  const actionText = (await tab.getByTestId("import-workspace-primary-action").first().innerText()).trim();
  assert.match(badgeText, /Published/i);
  assert.match(actionText, /View paper/i);
  await tab.getByText("Filters", { exact: true }).click();
  await tab.locator('select[name="status"]').selectOption("published");
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 60000 });
  assert.match((await tab.getByTestId("import-workspace-badge").first().innerText()).trim(), /Published/i);
  assert.match(
    (await tab.getByTestId("import-workspace-primary-action").first().innerText()).trim(),
    /View paper/i,
  );
  console.log("PASS: Chrome Import Centre", { badgeText, actionText, app: APP });
} finally {
  await browser.close();
  await db.end();
}
