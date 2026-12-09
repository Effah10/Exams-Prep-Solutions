/**
 * Authenticated browser regression for draft-reset confirm fingerprint + stale preview.
 * Disposable local only. Never reads .env.local.
 *
 *   npx supabase start
 *   EPS_LOCAL_APP=http://127.0.0.1:3114 npx next dev -H 127.0.0.1 -p 3114 (with local env)
 *   node scripts/verify-draft-reset-confirm-chrome.mjs
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { assertLocalUrl, requireLocalSupabaseEnv } from "./local-supabase-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client: PgClient } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const { chromium } = createRequire(path.join(root, "scripts/local-023-browser/package.json"))("playwright-core");

const local = requireLocalSupabaseEnv(root);
const APP = process.env.EPS_LOCAL_APP || "http://127.0.0.1:3114";
assertLocalUrl(APP, "EPS_LOCAL_APP");

const password = "Local!DraftResetConfirm";
const token = randomUUID().slice(0, 8);
const results = [];
const record = (name, pass, detail = "") => {
  results.push(Boolean(pass));
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const service = createClient(local.API_URL, local.SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pg = new PgClient({ connectionString: local.DB_URL });
await pg.connect();

async function makeUser(emailLabel, bootstrap) {
  const email = `draft-confirm-${emailLabel}-${token}@example.test`;
  const created = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `DraftConfirm ${emailLabel}` },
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
    p_note: `verify-draft-reset-confirm-chrome ${token}`,
  });
  if (boot.error) throw boot.error;
  return { id, email };
}

async function insertPaper(session, title) {
  const ins = await service
    .from("exam_papers")
    .insert({
      subject_id: subjectId,
      year: 2020,
      title: `${title} ${token}`,
      paper_type: "objective",
      exam_body: "WAEC",
      examination: "WASSCE",
      session,
      country_code: "GH",
      duration_minutes: 60,
      paper_number: randomUUID().replace(/-/g, "").slice(0, 10),
      status: "draft",
    })
    .select("id")
    .single();
  if (ins.error) throw ins.error;
  return ins.data.id;
}

async function insertQuestion(text) {
  const ins = await service
    .from("questions")
    .insert({
      subject_id: subjectId,
      question_type: "objective",
      question_text: text,
      status: "draft",
      version: 1,
    })
    .select("id")
    .single();
  if (ins.error) throw ins.error;
  return ins.data.id;
}

async function addMembership(paperId, questionId, sourceNumber) {
  const m = await service.from("exam_paper_questions").insert({
    paper_id: paperId,
    question_id: questionId,
    display_order: sourceNumber,
    source_number: sourceNumber,
    membership_kind: "objective",
  });
  if (m.error) throw m.error;
}

async function insertBatch(ownerId, paperId, filename) {
  const ins = await service
    .from("import_batches")
    .insert({
      created_by: ownerId,
      status: "abandoned",
      source_filename: filename,
      source_bytes: 12,
      source_sha256: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
      exam_paper_id: paperId,
      document_role: "questions",
      storage_path: null,
    })
    .select("id")
    .single();
  if (ins.error) throw ins.error;
  return ins.data.id;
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

let subjectId;

try {
  let reachable = "down";
  try {
    const health = await fetch(`${APP}/admin/login`, { redirect: "manual" });
    reachable = String(health.status);
  } catch {
    reachable = "down";
  }
  record("chrome_next_reachable", reachable === "200" || reachable === "307", reachable);
  if (reachable === "down") throw new Error(`Next app not reachable at ${APP}`);

  const team = await service.from("admin_teams").insert({ name: `Draft confirm ${token}` }).select("id").single();
  if (team.error) throw team.error;
  const admin = await makeUser("super", { level: "super_admin", permissions: [], delegable: [] });
  subjectId =
    (await service.from("subjects").select("id").eq("slug", "integrated-science").maybeSingle()).data?.id ??
    (await service.from("subjects").select("id").limit(1).single()).data.id;

  const sharedQ = await insertQuestion(`Shared bank draft ${token}`);
  const mayExclusive = await insertQuestion(`May exclusive draft ${token}`);
  const novExclusive = await insertQuestion(`Nov exclusive draft ${token}`);

  const mayPaper = await insertPaper("may_june", "May zero-items");
  const novPaper = await insertPaper("nov_dec", "Nov survivor");

  await addMembership(mayPaper, mayExclusive, 1);
  await addMembership(novPaper, sharedQ, 1);
  await addMembership(novPaper, novExclusive, 2);

  // May: zero extracted items; optional abandoned shell without items is fine.
  await insertBatch(admin.id, mayPaper, `may-empty-${token}.docx`);

  // Nov: one import with a saved item so the session looks real.
  const novBatch = await insertBatch(admin.id, novPaper, `nov-${token}.docx`);
  await service.from("import_batches").update({ status: "in_review", extracted_at: new Date().toISOString() }).eq("id", novBatch);
  await pg.query(`select set_config('eps.import_item_internal', '1', false)`);
  await pg.query(
    `insert into public.import_batch_items (
       batch_id, sequence, source_number, extracted, working,
       answer_confirmed, warnings, resolved_warnings, review_state,
       duplicate_decision, saved_question_id
     ) values ($1,1,1,$2::jsonb,$2::jsonb,true,'[]'::jsonb,'[]'::jsonb,'saved','new',$3)`,
    [
      novBatch,
      JSON.stringify({
        questionText: "Nov",
        options: [
          { label: "A", text: "a" },
          { label: "B", text: "b" },
        ],
        correctOptionLabel: "A",
      }),
      novExclusive,
    ],
  );

  const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await login(page, admin.email);

    // --- first confirm deletes May paper ---
    await page.goto(`${APP}/admin/exam-papers/${mayPaper}`, { waitUntil: "networkidle", timeout: 90000 });
    await page.getByRole("button", { name: /More actions/i }).first().click();
    await page.getByRole("menuitem", { name: /Delete and re-upload|Delete paper/i }).first().click({ timeout: 30000 });
    const dialog = page.getByTestId("draft-reset-dialog");
    await dialog.waitFor({ timeout: 60000 });
    await page.getByTestId("draft-reset-confirm").waitFor({ timeout: 90000 });
    await page.getByTestId("draft-reset-confirm").click();
    await page.getByTestId("draft-reset-result").waitFor({ timeout: 90000 });
    record("first_confirm_shows_result", true, "result panel");

    await page.getByTestId("draft-reset-dialog").getByRole("button", { name: "Close" }).click();
    await page.goto(`${APP}/admin/exam-papers/${mayPaper}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    const mayCount = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [mayPaper]);
    record(
      "may_paper_gone_after_refresh",
      mayCount.rows[0].n === 0,
      `db=${mayCount.rows[0].n} url=${page.url()}`,
    );

    const novStill = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [novPaper]);
    const sharedStill = await pg.query(`select count(*)::int as n from public.questions where id = $1`, [sharedQ]);
    record("nov_paper_survives", novStill.rows[0].n === 1, `n=${novStill.rows[0].n}`);
    record("shared_bank_survives", sharedStill.rows[0].n === 1, `n=${sharedStill.rows[0].n}`);

    // --- stale preview: open dialog, mutate membership, confirm once, require fresh click ---
    const stalePaper = await insertPaper("may_june", "May stale");
    const staleExclusive = await insertQuestion(`May stale exclusive ${token}`);
    await addMembership(stalePaper, staleExclusive, 1);
    await insertBatch(admin.id, stalePaper, `may-stale-${token}.docx`);

    await page.goto(`${APP}/admin/exam-papers/${stalePaper}`, { waitUntil: "networkidle", timeout: 90000 });
    await page.getByRole("button", { name: /More actions/i }).first().click();
    await page.getByRole("menuitem", { name: /Delete and re-upload|Delete paper/i }).first().click({ timeout: 30000 });
    const staleDialog = page.getByTestId("draft-reset-dialog");
    await staleDialog.waitFor({ timeout: 60000 });
    await page.getByTestId("draft-reset-confirm").waitFor({ timeout: 90000 });

    // Mutate after preview loaded: add a second membership so fingerprint changes.
    const extraQ = await insertQuestion(`May stale extra ${token}`);
    await addMembership(stalePaper, extraQ, 2);

    await page.getByTestId("draft-reset-confirm").click();
    const staleAlert = staleDialog.locator('[role="alert"]');
    await staleAlert.first().waitFor({ timeout: 60000 });
    const staleText = ((await staleAlert.first().textContent()) || "").toLowerCase();
    record(
      "stale_preview_explains_reason",
      staleText.includes("preview changed") || staleText.includes("try again") || staleText.includes("changed"),
      staleText.slice(0, 120),
    );

    // Paper must still exist — no auto-retry delete.
    const staleStill = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [stalePaper]);
    record("stale_no_auto_delete", staleStill.rows[0].n === 1, `n=${staleStill.rows[0].n}`);

    // Fresh confirmation after reload should succeed.
    await page.getByTestId("draft-reset-confirm").waitFor({ timeout: 90000 });
    await page.getByTestId("draft-reset-confirm").click();
    await page.getByTestId("draft-reset-result").waitFor({ timeout: 90000 });
    const staleAfter = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [stalePaper]);
    record("fresh_confirm_after_stale_deletes", staleAfter.rows[0].n === 0, `n=${staleAfter.rows[0].n}`);

    const novFinal = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [novPaper]);
    const sharedFinal = await pg.query(`select count(*)::int as n from public.questions where id = $1`, [sharedQ]);
    record("nov_still_intact_after_stale_path", novFinal.rows[0].n === 1, `n=${novFinal.rows[0].n}`);
    record("shared_still_intact_after_stale_path", sharedFinal.rows[0].n === 1, `n=${sharedFinal.rows[0].n}`);
  } finally {
    await browser.close();
  }
} catch (err) {
  console.error(err);
  record("chrome_confirm_walkthrough", false, err instanceof Error ? err.message : String(err));
}

await pg.end();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} chrome confirm checks passed`);
process.exit(failed ? 1 : 0);
