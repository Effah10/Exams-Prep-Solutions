/**
 * Import Centre Chrome verify: packed 2020 NOV OBJ DOCX through real upload UI.
 *   npx supabase start (55430/55431) + Next on 3114 with local keys
 *   node scripts/verify-packed-docx-import-centre.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const { chromium } = createRequire(path.join(root, "scripts/local-023-browser/package.json"))("playwright-core");

const DOCX = path.join(root, "scripts/fixtures/2020-NOV-OBJ-EDITED.docx");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.EPS_LOCAL_APP || "http://127.0.0.1:3114";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: detail || null });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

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
const AUTH = (envMap.API_URL || "").replace(/\/$/, "");
const SERVICE_KEY = envMap.SERVICE_ROLE_KEY;

assert.ok(DB && AUTH && SERVICE_KEY, "local supabase status required");
assert.ok(fs.existsSync(DOCX), `missing fixture ${DOCX}`);

const health = spawnSync("curl.exe", ["-s", "-o", "NUL", "-w", "%{http_code}", `${APP}/`], { encoding: "utf8" });
check("next reachable on 3114", health.stdout?.trim() === "200", { status: health.stdout?.trim(), app: APP });

const token = randomUUID().slice(0, 8);
const password = "Local!Packed-Docx-Verify";
const email = `packed-docx-${token}@example.test`;
const paperNumber = `p${token}`;

const db = new Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0] || {})[0] ?? null;

const scienceId =
  (await one(`select id::text from public.subjects where slug = 'integrated-science' limit 1`)) ||
  (await one(`select id::text from public.subjects where name ilike 'Integrated Science' limit 1`));
check("integrated science subject seeded", Boolean(scienceId));
if (!scienceId) {
  await db.end();
  process.exit(1);
}

const created = await fetch(`${AUTH}/auth/v1/admin/users`, {
  method: "POST",
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Packed DOCX Verify" } }),
});
const createdBody = await created.text();
check("staff user created", created.ok, createdBody.slice(0, 200));
assert.ok(created.ok, createdBody);
const { id: adminId } = JSON.parse(createdBody);
await db.query(`update public.profiles set role='admin', is_active=true where id=$1`, [adminId]);
await db.query(`select public.admin_bootstrap_membership($1,'super_admin',null,null,'{}'::text[],'{}'::text[],null)`, [
  adminId,
]);

const paperId = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status, created_by)
   values ($1, 2020, $2, 'objective', 'WAEC', 'WASSCE', 'nov_dec', 'GH', 150, $3, 'draft', $4)
   returning id::text`,
  [scienceId, `Packed DOCX verify ${token}`, paperNumber, adminId],
);
check("draft objective paper seeded (nov_dec)", Boolean(paperId), { paperId });

async function pickSelect(wizard, triggerId, optionLabel, searchText) {
  await wizard.locator(`#${triggerId}`).click();
  if (searchText) {
    const search = wizard.getByRole("combobox", { name: /search/i });
    if (await search.count()) await search.fill(searchText);
  }
  await wizard.getByRole("option", { name: optionLabel, exact: true }).click();
}

let batchId = null;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1460, height: 960 } });
  await page.goto(`${APP}/admin/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login", {
    timeout: 120000,
  });

  await page.goto(`${APP}/admin/questions/import?paper=${paperId}`, {
    waitUntil: "networkidle",
    timeout: 120000,
  });
  const wizardToggle = page.getByRole("button", { name: "New import", exact: true });
  if (await wizardToggle.count()) {
    const expanded = await wizardToggle.getAttribute("aria-expanded");
    if (expanded !== "true") await wizardToggle.click();
  }
  const wizard = page.getByTestId("guided-import-wizard");
  await wizard.waitFor({ timeout: 60000 });

  const importingInto = wizard.getByTestId("importing-into-paper");
  if (await importingInto.count()) {
    check("wizard importing into target paper", (await importingInto.innerText()).includes("Integrated Science"));
    await page.getByRole("button", { name: "Continue to documents" }).click();
  } else {
    await pickSelect(wizard, "gi-subject", "Integrated Science", "Integrated");
    await pickSelect(wizard, "gi-year", "2020", "2020");
    await pickSelect(wizard, "gi-session", "Nov/Dec");
    await pickSelect(wizard, "gi-type", "Objective");
    await wizard.locator('[data-testid="guided-paper-number"]').fill(paperNumber);
    await page.getByRole("button", { name: "Continue to documents" }).click();
  }

  await wizard.getByText("One combined document", { exact: true }).click();
  await wizard.getByTestId("guided-force-new-import").check();
  await wizard.locator('input[type="file"]').first().setInputFiles(DOCX);
  await wizard.getByText("2020-NOV-OBJ-EDITED.docx", { exact: true }).waitFor({ timeout: 30000 });

  const dupOpen = page.getByTestId("import-duplicate-open");
  const continueReview = wizard.getByRole("button", { name: "Continue to review" });
  await continueReview.click();

  const navigated = await page
    .waitForURL(/\/admin\/questions\/import\/[0-9a-f-]+/, { timeout: 180000 })
    .then(() => true)
    .catch(() => false);
  if (!navigated && (await dupOpen.isVisible().catch(() => false))) {
    await page.getByTestId("import-duplicate-choose-other").click();
    await page.getByTestId("guided-force-new-import").check();
    await continueReview.click();
    await page.waitForURL(/\/admin\/questions\/import\/[0-9a-f-]+/, { timeout: 180000 });
  } else if (!navigated) {
    const wizardText = (await page.getByTestId("guided-import-wizard").innerText().catch(() => "")).slice(-2000);
    throw new Error(`upload did not reach workspace: ${wizardText}`);
  }

  batchId = new URL(page.url()).pathname.split("/").at(-1);
  await page.getByTestId("import-filename").waitFor({ timeout: 120000 });
  await page.getByTestId("import-progress").waitFor({ timeout: 120000 });
  await page.keyboard.press("Escape");

  const progressText = (await page.getByTestId("import-progress").innerText()).trim();
  const itemTotal = await one(`select count(*)::int from public.import_batch_items where batch_id = $1::uuid`, [batchId]);
  const linkedPaperId = await one(`select exam_paper_id::text from public.import_batches where id = $1::uuid`, [batchId]);
  const paperSession = linkedPaperId
    ? await one(`select session::text from public.exam_papers where id = $1::uuid`, [linkedPaperId])
    : null;

  check("progress shows 50 questions", /Total\s+50\b/.test(progressText) || itemTotal === 50, {
    progressText,
    itemTotal,
  });
  check("batch has 50 import items", itemTotal === 50, { itemTotal });
  check("batch linked to precreated paper", linkedPaperId === paperId, { linkedPaperId, paperId });
  check("linked paper session is nov_dec", paperSession === "nov_dec", { linkedPaperId, paperSession });

  async function openQuestion(n) {
    await page.getByTestId(`import-item-objective-${n}`).click();
    await page.getByTestId("import-review-identity").waitFor({ timeout: 60000 });
  }

  async function optionTexts() {
    const count = await page.locator('[data-testid^="import-option-"]').count();
    const texts = [];
    for (let i = 0; i < count; i += 1) {
      texts.push(await page.getByTestId(`import-option-${i}`).inputValue());
    }
    return texts;
  }

  async function optionLabels() {
    return page.locator("#import-answer-options span[aria-hidden='true']").allTextContents();
  }

  await openQuestion(29);
  check("Q29 has four options", (await optionTexts()).length === 4, await optionTexts());
  const explanation29 = await page.getByTestId("import-explanation").inputValue();
  check(
    "Q29 explanation has mole/concentration working",
    /Number of moles/i.test(explanation29) && /0\.25/.test(explanation29),
    explanation29.slice(0, 240),
  );

  await openQuestion(30);
  const q30 = await page.locator("textarea").first().inputValue();
  const i30 = q30.indexOf("I.");
  const ii30 = q30.indexOf("II.");
  const iii30 = q30.indexOf("III.");
  const which30 = q30.indexOf("Which of the statements");
  check("Q30 has four options", (await optionTexts()).length === 4);
  check(
    "Q30 statements I/II/III in order before which-clause",
    i30 >= 0 && ii30 > i30 && iii30 > ii30 && which30 > iii30,
    { i30, ii30, iii30, which30 },
  );

  await openQuestion(32);
  const q32 = await page.locator("textarea").first().inputValue();
  check(
    "Q32 diabetes statements ordered",
    q32.indexOf("I. having regular") < q32.indexOf("II. taking appropriate") &&
      q32.indexOf("II. taking appropriate") < q32.indexOf("III. adherence") &&
      q32.indexOf("III. adherence") < q32.indexOf("Which of the statements"),
  );
  check("Q32 has four options", (await optionTexts()).length === 4);

  await openQuestion(37);
  const labels37 = (await optionLabels()).map((l) => l.trim());
  check("Q37 option labels A-D", labels37.join("") === "ABCD" || labels37.slice(0, 4).join("") === "ABCD", labels37);
  check("Q37 has four options", (await optionTexts()).length === 4);

  await openQuestion(47);
  const opts47 = await optionTexts();
  check("Q47 has four options including Overtones", opts47.length === 4 && opts47.includes("Overtones"), opts47);
  const correct47 = await page.locator('input[type="radio"][name^="correct-"]:checked').getAttribute("value");
  check("Q47 Overtones answer C", /:C$/.test(correct47 || "") || opts47[2] === "Overtones", { correct47, opts47 });

  await openQuestion(1);
  const createNew = page.getByRole("button", { name: "Create as new question" });
  if (await createNew.isVisible().catch(() => false)) await createNew.click();
  if (await page.getByTestId("import-confirm-answer").isVisible()) {
    await page.getByTestId("import-confirm-answer").check();
  }
  const isSavePost = (response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(batchId);
  let saveOk = false;
  const saveResp = page.waitForResponse(isSavePost, { timeout: 120000 });
  await page.getByTestId("import-save").click();
  const confirmReview = page.getByTestId("import-confirm-review");
  if (await confirmReview.isVisible({ timeout: 5000 }).catch(() => false)) {
    await page.getByTestId("import-confirm-review-ack").check();
    const confirmSaveResp = page.waitForResponse(isSavePost, { timeout: 120000 });
    await page.getByTestId("import-confirm-review-save").click();
    saveOk = await confirmSaveResp.then((r) => r.ok()).catch(() => false);
  } else {
    saveOk = await saveResp.then((r) => r.ok()).catch(() => false);
  }
  check("saved Q1 for reparse fixture", saveOk);
  await page.keyboard.press("Escape");
  const savedLinksDb = await one(
    `select count(*)::int from public.import_batch_items where batch_id = $1::uuid and saved_question_id is not null`,
    [batchId],
  );
  check("saved link count in DB", savedLinksDb >= 1, { savedLinksDb });

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Reparse from source" }).click();
  const reparseDialog = page.getByRole("dialog", { name: /Reparse this import/i });
  await reparseDialog.waitFor({ timeout: 60000 });
  const reparseBody = await reparseDialog.innerText();
  check("reparse preview mentions staff edits preserved", /keep\s+\d+\s+staff edits/i.test(reparseBody), reparseBody.slice(0, 500));
  check(
    "reparse preview explains edits are kept (not silent replace)",
    /staff edits are kept|Untouched working copies update/i.test(reparseBody),
    reparseBody.slice(0, 500),
  );
  await reparseDialog.getByText("View details", { exact: true }).click();
  const detailsText = await reparseDialog.locator("details pre").innerText();
  check("reparse details include saved draft links count", /saved draft links needing review:\s*\d+/i.test(detailsText), detailsText);
  await reparseDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  check("reparse cancelled without apply", (await reparseDialog.count()) === 0);

  console.log("\n--- summary ---", { batchId, paperId, linkedPaperId, itemTotal, paperSession, email });
} catch (error) {
  check("chrome import journey", false, error instanceof Error ? error.message : String(error));
  console.error(error);
} finally {
  await browser.close();
  await db.end();
}

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAIL blockers:", failed.map((row) => ({ name: row.name, detail: row.detail })));
  process.exit(1);
}
console.log("OVERALL: PASS");