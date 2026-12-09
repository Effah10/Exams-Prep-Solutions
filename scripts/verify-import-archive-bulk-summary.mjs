/**
 * Chrome verify: archived Import Centre bulk-result summary (single aggregate line + details list).
 * Requires local Next on 3114 and disposable Supabase (55430/55431).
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
const password = "Local!BulkSummary-Archive";
const token = randomUUID().slice(0, 8);

const report = { steps: [], hideSummary: null, deleteSummary: null, rowsAfterDelete: null, pass: false };

function log(step, ok, detail = "") {
  report.steps.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? ` — ${detail}` : ""}`);
}

const db = new Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0] || {})[0] ?? null;

const email = `bulksum-${token}@example.test`;
const created = await fetch(`${AUTH}/auth/v1/admin/users`, {
  method: "POST",
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "BulkSummary" } }),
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

const sha = (c) => randomUUID().replaceAll("-", "") + c.repeat(32);

const paper = await one(
  `insert into public.exam_papers
     (subject_id, year, title, paper_type, exam_body, examination, session, country_code, duration_minutes, paper_number, status)
   values ($1, 2095, $2, 'objective', 'WAEC', 'WASSCE', 'may_june', 'GH', 60, $3, 'draft') returning id`,
  [subject, `BulkPaper ${token}`, `bp${token.slice(0, 4)}`],
);

await db.query("begin");
const emptyDelete = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256)
   values ($1,'abandoned',$2,0,$3) returning id`,
  [adminId, `${token}-empty-delete.docx`, sha("a")],
);
const answersProtect = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, answer_key, extracted_at)
   values ($1,'abandoned',$2,10,$3,'{"entries":[{"number":1,"label":"A"}]}'::jsonb,now()) returning id`,
  [adminId, `${token}-answers-protect.docx`, sha("b")],
);
const paperProtect = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
   values ($1,'abandoned',$2,0,$3,$4) returning id`,
  [adminId, `${token}-paper-protect.docx`, sha("c"), paper],
);
const hideOk = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256)
   values ($1,'abandoned',$2,0,$3) returning id`,
  [adminId, `${token}-hide-ok.docx`, sha("d")],
);
const hideFlip = await one(
  `insert into public.import_batches
     (created_by, status, source_filename, source_bytes, source_sha256)
   values ($1,'abandoned',$2,0,$3) returning id`,
  [adminId, `${token}-hide-flip.docx`, sha("e")],
);
await db.query("commit");

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
try {
  const tab = await browser.newPage({ viewport: { width: 1400, height: 960 } });
  const importArchived = `${APP}/admin/questions/import?archived=1&q=${encodeURIComponent(token)}`;

  await tab.goto(`${APP}/admin/login`);
  await tab.locator('input[type="email"]').fill(email);
  await tab.locator('input[type="password"]').fill(password);
  await tab.locator('button[type="submit"]').click();
  await tab.waitForURL((url) => url.pathname.startsWith("/admin/") && url.pathname !== "/admin/login", {
    timeout: 90000,
  });

  await tab.goto(importArchived);
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 90000 });
  const rowCount = await tab.getByTestId("import-workspace-row").count();
  log("archived rows seeded", rowCount >= 4, `rows=${rowCount}`);

  async function enableSelection() {
    await tab.getByText("Filters", { exact: true }).click();
    await tab.getByRole("button", { name: /^Select$/i }).click();
    await tab.getByText("Filters", { exact: true }).click();
    await tab.getByText(/\d+ selected/i).first().waitFor({ timeout: 15000 }).catch(() => null);
  }

  await enableSelection();

  async function selectRow(filenamePart) {
    const row = tab.getByTestId("import-workspace-row").filter({ hasText: filenamePart });
    await row.locator('input[type="checkbox"]').check();
  }

  // --- Permanent delete: empty + protected mixes ---
  await selectRow(`${token}-empty-delete`);
  await selectRow(`${token}-answers-protect`);
  await selectRow(`${token}-paper-protect`);
  await tab.getByRole("button", { name: /Delete upload permanently/i }).click({ force: true });
  await tab.getByText(/eligible for permanent deletion/i).waitFor({ timeout: 30000 });
  const previewItems = await tab.locator('[role="dialog"] ul li').allTextContents();
  const hasProtected = previewItems.some((t) => /Protected|answer data|linked to an exam paper/i.test(t));
  log("delete preview lists protected shells", hasProtected, previewItems.join(" | "));
  await tab.getByRole("button", { name: /^Delete permanently$/i }).last().click();
  await tab.getByTestId("import-bulk-result").waitFor({ timeout: 60000 });

  const bulkResults = tab.getByTestId("import-bulk-result");
  log("single bulk-result panel", (await bulkResults.count()) === 1);
  const deleteSummary = (await bulkResults.locator("summary").innerText()).trim();
  report.deleteSummary = deleteSummary;
  log(
    "delete summary aggregate line",
    /\d+ permanently deleted/.test(deleteSummary) && /\d+ protected/.test(deleteSummary),
    deleteSummary,
  );
  log(
    'delete summary has no per-file "Updated"',
    !/Updated/.test(deleteSummary),
    deleteSummary,
  );

  const deleteDetails = (await bulkResults.locator("ul li").allTextContents()).map((s) => s.trim());
  const deletedLines = deleteDetails.filter((line) => /Permanently deleted/i.test(line));
  const protectedLines = deleteDetails.filter((line) => /Still protected|answer data|linked to an exam paper/i.test(line));
  log(
    '"Permanently deleted" only on deleted rows',
    deletedLines.length === 1 && protectedLines.length >= 2,
    deleteDetails.join(" ;; "),
  );

  await tab.waitForTimeout(1500);
  await tab.goto(importArchived);
  await tab.getByTestId("import-workspace-row").first().waitFor({ timeout: 60000 });
  const remaining = await tab.getByTestId("import-workspace-row").count();
  const stillHasProtect = (await tab.getByTestId("import-workspace-row").filter({ hasText: "protect" }).count()) >= 2;
  report.rowsAfterDelete = { remaining, stillHasProtect };
  log("protected rows still listed after delete confirm", stillHasProtect && remaining >= 2, `remaining=${remaining}`);

  // --- Remove from history: one hidden + one skipped (status flipped before confirm) ---
  await enableSelection();
  await selectRow(`${token}-hide-ok`);
  await selectRow(`${token}-hide-flip`);
  await tab.getByRole("button", { name: /^Remove from history$/i }).first().click();
  await tab.getByRole("dialog").waitFor();
  await db.query(`update public.import_batches set status='in_review' where id=$1`, [hideFlip]);
  await tab.getByRole("button", { name: /^Remove from history$/i }).last().click();
  await tab.getByTestId("import-bulk-result").waitFor({ timeout: 60000 });

  const hideSummary = (await tab.getByTestId("import-bulk-result").locator("summary").innerText()).trim();
  report.hideSummary = hideSummary;
  log(
    "hide summary aggregate line",
    /1 removed from history/.test(hideSummary) && /1 unchanged/.test(hideSummary),
    hideSummary,
  );
  log('hide summary has no per-file "Updated"', !/Updated/.test(hideSummary), hideSummary);

  const hideDetails = (await tab.getByTestId("import-bulk-result").locator("ul li").allTextContents()).map((s) => s.trim());
  log(
    "hide details per-file outcomes",
    hideDetails.some((l) => /Removed from history/i.test(l)) &&
      hideDetails.some((l) => /Unchanged/i.test(l) && /Not eligible/i.test(l)),
    hideDetails.join(" ;; "),
  );

  const failedSteps = report.steps.filter((s) => !s.ok);
  report.pass = failedSteps.length === 0;
  console.log("\n=== RESULT ===");
  console.log(report.pass ? "PASS" : "FAIL");
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.pass ? 0 : 1);
} catch (error) {
  console.error(error);
  report.pass = false;
  console.log("\n=== RESULT ===");
  console.log("FAIL");
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
} finally {
  await browser.close();
  await db.end();
}