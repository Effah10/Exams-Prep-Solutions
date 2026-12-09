/**
 * Chrome walkthrough: draft paper delete / draft reset (3114 + local Supabase).
 *   npx supabase start + npm run dev:local (port 3114)
 *   node scripts/verify-draft-reset-159-chrome.mjs
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client: PgClient } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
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
const url = envMap.API_URL;
const serviceKey = envMap.SERVICE_ROLE_KEY;
const APP = process.env.EPS_LOCAL_APP || "http://127.0.0.1:3114";
const password = "Local!DraftReset-159";
const token = randomUUID().slice(0, 8);

const service = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pg = new PgClient({ connectionString: DB });
await pg.connect();

const results = [];
const record = (name, pass, detail = "") => {
  results.push(Boolean(pass));
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

async function seedUsers(teamId) {
  async function make(emailLabel, bootstrap) {
    const email = `draft159c-${emailLabel}-${token}@example.test`;
    const created = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Draft159 ${emailLabel}` },
    });
    if (created.error) throw created.error;
    const id = created.data.user.id;
    await service.from("profiles").update({ role: "admin", is_active: true }).eq("id", id);
    const boot = await service.rpc("admin_bootstrap_membership", {
      p_user_id: id,
      p_level: bootstrap.level,
      p_team_id: bootstrap.teamId ?? null,
      p_manager_id: bootstrap.managerId ?? null,
      p_permissions: bootstrap.permissions ?? [],
      p_delegable: bootstrap.delegable ?? [],
      p_note: `verify-draft-reset-159-chrome ${token}`,
    });
    if (boot.error) throw boot.error;
    return { id, email };
  }
  return {
    super: await make("super", { level: "super_admin", permissions: [], delegable: [] }),
    withDelete: await make("delete", {
      level: "client_admin",
      teamId,
      permissions: ["content.view", "content.edit", "content.delete", "team.manage"],
      delegable: ["content.view"],
    }),
    noDelete: await make("nodelete", {
      level: "client_admin",
      teamId,
      permissions: ["content.view", "content.edit"],
      delegable: ["content.view"],
    }),
  };
}

async function seedDraftPaper(creatorId, subjectId, suffix = "a") {
  const paperRes = await service
    .from("exam_papers")
    .insert({
      subject_id: subjectId,
      year: 2021,
      title: `Chrome draft reset ${token}`,
      paper_type: "objective",
      exam_body: "WAEC",
      examination: "WASSCE",
      session: "may_june",
      country_code: "GH",
      duration_minutes: 60,
      paper_number: `cr${suffix}${token}${randomUUID().slice(0, 4)}`,
      status: "draft",
    })
    .select("id")
    .single();
  if (paperRes.error) throw paperRes.error;
  const paperId = paperRes.data.id;
  const qRes = await service
    .from("questions")
    .insert({
      subject_id: subjectId,
      question_type: "objective",
      question_text: `Chrome Q ${token}`,
      status: "draft",
      version: 1,
    })
    .select("id")
    .single();
  if (qRes.error) throw qRes.error;
  const qid = qRes.data.id;
  const batchRes = await service
    .from("import_batches")
    .insert({
      created_by: creatorId,
      status: "in_review",
      source_filename: `${token}-chrome.docx`,
      source_bytes: 10,
      source_sha256: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
      exam_paper_id: paperId,
      extracted_at: new Date().toISOString(),
      document_role: "questions",
    })
    .select("id")
    .single();
  if (batchRes.error) throw batchRes.error;
  const batchId = batchRes.data.id;
  await pg.query(`select set_config('eps.import_item_internal', '1', false)`);
  await pg.query(
    `insert into public.import_batch_items (
       batch_id, sequence, source_number, extracted, working,
       answer_confirmed, warnings, resolved_warnings, review_state,
       duplicate_decision, saved_question_id
     ) values ($1,1,1,$2::jsonb,$2::jsonb,true,'[]'::jsonb,'[]'::jsonb,'saved','new',$3)`,
    [
      batchId,
      JSON.stringify({
        questionText: "Chrome",
        options: [
          { label: "A", text: "a" },
          { label: "B", text: "b" },
        ],
        correctOptionLabel: "A",
      }),
      qid,
    ],
  );
  await service.from("exam_paper_questions").insert({
    paper_id: paperId,
    question_id: qid,
    display_order: 1,
    source_number: 1,
    membership_kind: "objective",
  });
  return { paperId, batchId, title: `Chrome draft reset ${token}` };
}

async function login(page, email) {
  await page.goto(`${APP}/admin/login`);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((href) => href.pathname.startsWith("/admin/") && href.pathname !== "/admin/login", {
    timeout: 90000,
  });
}

async function walkDraftDelete(page, label, paperId, expectMenu) {
  await page.goto(`${APP}/admin/exam-papers/${paperId}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 60000 });
  const deleteInPage = page.getByRole("menuitem", { name: /Delete paper/i });
  if (!expectMenu) {
    const more = page.getByRole("button", { name: /More actions/i });
    if ((await more.count()) === 0) {
      record(`${label}_delete_menu_absent`, true, "no more actions");
      return;
    }
    await more.first().click();
    record(`${label}_delete_menu_absent`, (await deleteInPage.count()) === 0, "menu");
    await page.keyboard.press("Escape");
    return;
  }
  await page.getByRole("button", { name: /More actions/i }).first().click();
  await deleteInPage.first().click({ timeout: 30000 });
  const dialog = page.getByTestId("draft-reset-dialog");
  await dialog.waitFor({ timeout: 60000 });
  await page.getByTestId("draft-reset-confirm").waitFor({ timeout: 90000 });
  const paperSummary = await page.getByTestId("draft-reset-paper").count();
  const importLines = await dialog.locator("li").count();
  const countsVisible = paperSummary > 0 && importLines > 0;
  record(`${label}_preview_dialog_counts`, countsVisible, `paper=${paperSummary} lines=${importLines}`);
  await dialog.getByRole("button", { name: /Cancel/i }).click();
  await dialog.waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
}

try {
  let reachable = "down";
  try {
    const health = await fetch(`${APP}/admin/login`, { redirect: "manual" });
    reachable = String(health.status);
  } catch {
    reachable = "down";
  }
  record("chrome_next_reachable", reachable === "200" || reachable === "307", reachable);

  const teamInsert = await service.from("admin_teams").insert({ name: `Draft159 chrome ${token}` }).select("id").single();
  if (teamInsert.error) throw teamInsert.error;
  const users = await seedUsers(teamInsert.data.id);
  const subject =
    (await service.from("subjects").select("id").eq("slug", "integrated-science").maybeSingle()).data?.id ??
    (await service.from("subjects").select("id").limit(1).single()).data.id;

  const fixture = await seedDraftPaper(users.withDelete.id, subject, "b");
  const fixtureNodelete = await seedDraftPaper(users.noDelete.id, subject, "c");

  const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  try {
    const superPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await login(superPage, users.super.email);
    await walkDraftDelete(superPage, "super_admin", fixture.paperId, true);

    const delPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await login(delPage, users.withDelete.email);
    await walkDraftDelete(delPage, "client_with_delete", fixture.paperId, true);

    const noPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await login(noPage, users.noDelete.email);
    await walkDraftDelete(noPage, "client_without_delete", fixtureNodelete.paperId, false);
  } finally {
    await browser.close();
  }
} catch (err) {
  console.error(err);
  record("chrome_walkthrough", false, err instanceof Error ? err.message : String(err));
}

await pg.end();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} chrome checks passed`);
process.exit(failed ? 1 : 0);