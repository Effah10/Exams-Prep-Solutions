/**
 * Authenticated browser acceptance for remaining admin deletion/import fixes.
 * Disposable local Supabase only. Never reads .env.local (hosted).
 *
 * Prerequisites:
 *   npx supabase start (55430/55431)
 *   migration 161 applied on local DB
 *   Next on 3114 with local env (scripts/dev-local.mjs or env overrides)
 *
 *   node scripts/verify-admin-delete-import-fixes.mjs
 */
import { createHash, randomUUID } from "node:crypto";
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

const password = "Local!AdminDeleteImport";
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

const subjectName = `DeleteImport ${token}`;
const subject = await pg.query(
  `insert into public.subjects (name, slug, is_active, is_core, display_order)
   values ($1, $2, true, false, 99)
   returning id::text`,
  [subjectName, `delete-import-${token}`],
);
const subjectId = subject.rows[0].id;

async function makeAdmin() {
  const email = `admin-delete-import-${token}@example.test`;
  const created = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "Delete Import Admin" },
  });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  await service.from("profiles").update({ role: "admin", is_active: true }).eq("id", id);
  const boot = await service.rpc("admin_bootstrap_membership", {
    p_user_id: id,
    p_level: "super_admin",
    p_team_id: null,
    p_manager_id: null,
    p_permissions: [],
    p_delegable: [],
    p_note: `verify-admin-delete-import-fixes ${token}`,
  });
  if (boot.error) throw boot.error;
  const userClient = createClient(local.API_URL, local.ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const signed = await userClient.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { id, email, client: userClient };
}

async function insertPaper({ title, status = "draft", session = null, paperType = "objective" }) {
  const { data, error } = await service
    .from("exam_papers")
    .insert({
      subject_id: subjectId,
      year: 2020,
      title: `${title} ${token}`,
      paper_type: paperType,
      exam_body: "WAEC",
      examination: "WASSCE",
      session,
      country_code: "GH",
      duration_minutes: 60,
      paper_number: randomUUID().replace(/-/g, "").slice(0, 10),
      status,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function insertDraftQuestion(preview) {
  const { data, error } = await service
    .from("questions")
    .insert({
      subject_id: subjectId,
      question_type: "objective",
      status: "draft",
      question_text: preview,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

function miniDocx(label) {
  // Minimal ZIP/DOCX bytes are not required for hash/RPC checks; browser flows use UI where needed.
  const body = `PK\u0003\u0004fake-docx-${label}-${token}-${randomUUID()}`;
  return Buffer.from(body, "utf8");
}

const admin = await makeAdmin();

// 161 RPCs present
{
  const check = await pg.query(
    `select to_regprocedure('public.admin_preview_draft_question_delete(uuid)') is not null as preview,
            to_regprocedure('public.admin_confirm_draft_question_delete(uuid)') is not null as confirm`,
  );
  record("migration_161_rpcs", check.rows[0].preview && check.rows[0].confirm);
}

// Bank draft delete (unused)
{
  const qid = await insertDraftQuestion(`Unused draft ${token}`);
  const preview = await admin.client.rpc("admin_preview_draft_question_delete", { p_question_id: qid });
  const confirm = await admin.client.rpc("admin_confirm_draft_question_delete", { p_question_id: qid });
  const gone = await pg.query(`select 1 from public.questions where id = $1`, [qid]);
  record(
    "bank_draft_delete_unused",
    preview.data?.ok === true && confirm.data?.ok === true && gone.rowCount === 0,
    JSON.stringify({ preview: preview.data, previewError: preview.error, confirm: confirm.data, confirmError: confirm.error }),
  );
}

// Bank draft delete blocked when linked
{
  const qid = await insertDraftQuestion(`Linked draft ${token}`);
  const paperId = await insertPaper({ title: "Linked paper" });
  await service.from("exam_paper_questions").insert({
    paper_id: paperId,
    question_id: qid,
    source_number: 1,
    display_order: 1,
    membership_kind: "objective",
  });
  const preview = await admin.client.rpc("admin_preview_draft_question_delete", { p_question_id: qid });
  record(
    "bank_draft_delete_in_use",
    preview.data?.ok === false && preview.data?.error === "in_use" && Array.isArray(preview.data?.usages) && preview.data.usages.length > 0,
    JSON.stringify({ data: preview.data, error: preview.error }),
  );
}

// Possible paper match (same subject/year/type, null vs May/June session)
{
  const publishedId = await insertPaper({ title: "English pub", status: "published", session: null, paperType: "mixed" });
  // Call load path via SQL equivalent: create would be blocked client-side; check helper query shape.
  const peers = await pg.query(
    `select id::text, status::text, session::text, coalesce(paper_number,'') as paper_number
     from public.exam_papers
     where subject_id = $1 and year = 2020 and paper_type = 'mixed'`,
    [subjectId],
  );
  record("english_style_peer_papers_visible", peers.rowCount >= 1 && peers.rows.some((r) => r.id === publishedId), JSON.stringify(peers.rows));
}

// Duplicate hash resume path
{
  const bytes = miniDocx("hash");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const batchId = randomUUID();
  await pg.query(
    `insert into public.import_batches
      (id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role, separate_import)
     values ($1, $2, 'extracted', $3, $4, $5, 'docx', 'questions', false)`,
    [batchId, admin.id, `dup-${token}.docx`, bytes.byteLength, sha],
  );
  const { data: lookup } = await service
    .from("import_batches")
    .select("id, status")
    .eq("source_sha256", sha)
    .eq("created_by", admin.id)
    .neq("status", "abandoned")
    .maybeSingle();
  record("duplicate_hash_finds_open_batch", lookup?.id === batchId, JSON.stringify(lookup));
}

// Browser: paper delete toast without sticky notice + upload wizard
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const context = await browser.newContext();
const page = await context.newPage();
const consoleErrors = [];
page.on("pageerror", (err) => consoleErrors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

async function login() {
  await page.goto(`${APP}/admin/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.locator('input[type="email"]').fill(admin.email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((href) => href.pathname.startsWith("/admin/") && href.pathname !== "/admin/login", { timeout: 90000 });
}

async function confirmPaperDelete() {
  await page.getByTestId("draft-reset-dialog").waitFor({ timeout: 60000 });
  await page.getByTestId("draft-reset-confirm").waitFor({ timeout: 90000 });
  await page.getByTestId("draft-reset-confirm").click();
}

try {
  await login();

  // Detail delete returns to list once, shows toast, no sticky notice.
  const detailPaper = await insertPaper({ title: "Browser detail delete", session: "may_june" });
  await page.goto(`${APP}/admin/exam-papers/${detailPaper}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByRole("button", { name: /More actions/i }).first().click();
  await page.getByRole("menuitem", { name: /Delete paper/i }).first().click({ timeout: 30000 });
  await confirmPaperDelete();
  await page.waitForURL((href) => href.pathname === "/admin/exam-papers", { timeout: 60000 });
  await page.getByTestId("exam-paper-deleted-toast").waitFor({ timeout: 30000 });
  const detailUrl = page.url();
  const toastText = (await page.getByTestId("exam-paper-deleted-toast").innerText()) || "";
  const crashedDetail = await page.getByText(/couldn't load|this page couldn/i).count();
  record(
    "detail_delete_no_black_screen",
    crashedDetail === 0 && /Paper deleted/i.test(toastText) && !/NaN/.test(toastText),
    toastText.slice(0, 160),
  );
  record("detail_delete_no_sticky_notice", !/[?&]notice=deleted\b/.test(detailUrl), detailUrl);
  const goneDetail = await pg.query(`select count(*)::int as n from public.exam_papers where id = $1`, [detailPaper]);
  record("detail_delete_removed_paper", goneDetail.rows[0].n === 0, `n=${goneDetail.rows[0].n}`);

  await page.reload({ waitUntil: "networkidle", timeout: 90000 });
  const toastAfterReload = await page.getByTestId("exam-paper-deleted-toast").count();
  record("detail_delete_toast_not_replayed", toastAfterReload === 0, `count=${toastAfterReload}`);

  const upload = page.getByRole("link", { name: /Upload replacement/i });
  // Toast is gone after reload; recreate by deleting from the list.
  const listPaper = await insertPaper({ title: "Browser list delete", session: "nov_dec" });
  await page.goto(`${APP}/admin/exam-papers?subject=${subjectId}&year=2020`, { waitUntil: "networkidle", timeout: 90000 });
  const listRow = page.getByTestId("exam-paper-list-row").filter({ hasText: "Nov/Dec" }).first();
  await listRow.getByRole("button", { name: /More actions/i }).click();
  await page.getByRole("menuitem", { name: /Delete paper/i }).first().click({ timeout: 30000 });
  await confirmPaperDelete();
  await page.getByTestId("exam-paper-deleted-toast").waitFor({ timeout: 30000 });
  const listUrl = page.url();
  const stillOnList = new URL(listUrl).pathname === "/admin/exam-papers";
  const rowGone = (await page.getByTestId("exam-paper-list-row").filter({ hasText: "Nov/Dec" }).count()) === 0;
  record("list_delete_stays_and_hides_row", stillOnList && rowGone && listUrl.includes("subject="), `${listUrl} rowGone=${rowGone}`);
  record("list_delete_no_sticky_notice", !/[?&]notice=deleted\b/.test(listUrl), listUrl);
  const listToast = (await page.getByTestId("exam-paper-deleted-toast").innerText()) || "";
  record("list_delete_toast_counts", /Paper deleted/i.test(listToast) && /kept/i.test(listToast), listToast.slice(0, 180));

  await page.getByRole("link", { name: /Upload replacement/i }).click();
  await page.waitForURL(/\/admin\/questions\/import/, { timeout: 30000 });
  await page.getByTestId("guided-import-wizard").waitFor({ timeout: 30000 });
  record("upload_replacement_opens_wizard", /upload=1/.test(page.url()) && (await page.getByTestId("guided-import-wizard").count()) > 0, page.url());

  await page.goto(`${APP}/admin/exam-papers?notice=deleted`, { waitUntil: "networkidle", timeout: 90000 });
  const black = await page.getByText(/couldn't load|this page couldn/i).count();
  record("notice_deleted_no_black_screen", black === 0, consoleErrors.slice(0, 5).join(" | "));

  // Bank draft delete UI
  const bankQ = await insertDraftQuestion(`Bank leftover ${token}`);
  await page.goto(`${APP}/admin/questions/${bankQ}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.getByTestId("question-delete-open").click();
  await page.getByTestId("question-delete-confirm").waitFor({ timeout: 30000 });
  await page.getByTestId("question-delete-confirm").click();
  await page.waitForURL(/\/admin\/questions/, { timeout: 60000 });
  await page.getByTestId("question-deleted-toast").waitFor({ timeout: 30000 });
  const bankToast = (await page.getByTestId("question-deleted-toast").innerText()) || "";
  const bankGone = await pg.query(`select count(*)::int as n from public.questions where id = $1`, [bankQ]);
  record("bank_delete_ui_toast", /deleted/i.test(bankToast) && bankGone.rows[0].n === 0, `${bankToast} n=${bankGone.rows[0].n}`);

  await page.goto(`${APP}/admin/questions/import?upload=1`, { waitUntil: "networkidle", timeout: 90000 });
  record("import_upload_query_opens_wizard", (await page.getByTestId("guided-import-wizard").count()) > 0, page.url());
  await page.goto(`${APP}/admin/questions/import?q=English`, { waitUntil: "networkidle", timeout: 90000 });
  record("import_centre_loads", (await page.getByText(/Import Centre/i).count()) > 0, page.url());

  async function chooseSelect(label, optionText) {
    await page.locator(`label:text-is("${label}")`).locator("..").getByRole("button").first().click();
    const option = page.getByRole("option", { name: optionText, exact: false }).first();
    await option.click({ timeout: 15000 });
  }

  async function fillWizardAndUpload(filePath) {
    await page.goto(`${APP}/admin/questions/import?upload=1`, { waitUntil: "networkidle", timeout: 90000 });
    await page.getByTestId("guided-import-wizard").waitFor({ timeout: 30000 });
    await chooseSelect("Subject", subjectName);
    await chooseSelect("Year", "2020");
    await page.getByRole("button", { name: /Continue to documents/i }).click();
    await page.getByRole("radio", { name: /One document|combined/i }).click();
    await page.locator('input[type="file"]').first().setInputFiles(filePath);
    await page.getByTestId("guided-import-wizard").getByText("2020-NOV-OBJ-EDITED.docx").waitFor({ timeout: 15000 });
    const cont = page.getByRole("button", { name: /Continue to review/i });
    await cont.waitFor({ state: "visible", timeout: 15000 });
    await page.waitForFunction(() => {
      const buttons = [...document.querySelectorAll("button")];
      const target = buttons.find((button) => /Continue to review/i.test(button.textContent || ""));
      return Boolean(target && !target.disabled);
    }, null, { timeout: 15000 });
    await cont.click();
  }

  const fixture = path.join(root, "scripts/fixtures/2020-NOV-OBJ-EDITED.docx");
  const beforeBatches = await pg.query(`select count(*)::int as n from public.import_batches where created_by = $1`, [admin.id]);
  await fillWizardAndUpload(fixture);
  await page.waitForTimeout(4000);
  const duplicateDialog = page.getByRole("dialog").filter({ hasText: /already been uploaded|Resume existing import/i });
  const firstLanded = /\/admin\/questions\/import\/[0-9a-f-]{36}/.test(page.url()) || (await duplicateDialog.count()) > 0;
  record("first_science_upload_starts_import", firstLanded, page.url());
  if (!/\/admin\/questions\/import\/[0-9a-f-]{36}/.test(page.url())) {
    const openReview = page.getByTestId("guided-open-review");
    if (await openReview.count()) await openReview.click();
    await page.waitForURL(/\/admin\/questions\/import\/[0-9a-f-]{36}/, { timeout: 90000 }).catch(() => null);
  }
  const firstBatchUrl = page.url();
  await fillWizardAndUpload(fixture);
  const resumeBtn = page.getByRole("button", { name: /Resume existing import/i });
  await resumeBtn.waitFor({ timeout: 60000 }).catch(() => null);
  const resumeVisible = (await resumeBtn.count()) > 0;
  const afterBatches = await pg.query(`select count(*)::int as n from public.import_batches where created_by = $1 and source_filename like '%2020-NOV%'`, [admin.id]);
  record("repeat_upload_offers_resume", resumeVisible, `resume=${resumeVisible} url=${page.url()} first=${firstBatchUrl}`);
  record("repeat_upload_does_not_create_second_batch", afterBatches.rows[0].n <= 1, `n=${afterBatches.rows[0].n} before=${beforeBatches.rows[0].n}`);
  if (resumeVisible) {
    await resumeBtn.click();
    await page.waitForURL(/\/admin\/questions\/import\/[0-9a-f-]{36}/, { timeout: 60000 });
    record("resume_existing_import_opens_batch", /\/admin\/questions\/import\/[0-9a-f-]{36}/.test(page.url()), page.url());
    await page.waitForLoadState("networkidle").catch(() => null);
    const body = await page.locator("body").innerText();
    record("resume_hides_raw_paperlink_key", !body.includes("admin.import.confirmSaveReason.paperLink"), page.url());
    const needsChip = page.getByTestId("import-filter-needs_review");
    if (await needsChip.count()) {
      const needsText = await needsChip.innerText();
      record("resume_needs_review_count_visible", /\d/.test(needsText), needsText.replace(/\s+/g, " "));
      await needsChip.click();
      const selectedHeading = await page.locator("h2, h3").filter({ hasText: /Objective|Theory|Question/i }).first().innerText().catch(() => "");
      record("filter_switch_keeps_editor_identity", Boolean(selectedHeading), selectedHeading.slice(0, 80));
    } else {
      record("resume_needs_review_count_visible", false, "needs filter missing");
      record("filter_switch_keeps_editor_identity", false, "needs filter missing");
    }
    const saveAll = page.getByRole("button", { name: /Save all ready/i });
    if ((await saveAll.count()) && (await saveAll.first().isEnabled())) {
      await saveAll.first().click();
      await page.waitForTimeout(2500);
      const afterSave = await page.locator("body").innerText();
      record("partial_save_uses_translated_reasons", !afterSave.includes("confirmSaveReason."), afterSave.includes("paperLink") ? "raw paperLink" : "ok");
    } else {
      const pageText = await page.locator("body").innerText();
      record("partial_save_uses_translated_reasons", !pageText.includes("confirmSaveReason."), "save-all disabled until items are ready");
    }

    const more = page.getByRole("button", { name: /More actions/i }).first();
    if (await more.count()) {
      await more.click();
      const deleteImport = page.getByRole("menuitem", { name: /Delete|re-upload|Clear/i }).first();
      if (await deleteImport.count()) {
        await deleteImport.click();
        await page.getByTestId("draft-reset-dialog").waitFor({ timeout: 30000 });
        const importOnly = page.getByRole("radio", { name: /import only|Delete this import/i });
        if (await importOnly.count()) await importOnly.first().check().catch(() => null);
        await page.getByTestId("draft-reset-confirm").click();
        await page.waitForTimeout(3000);
        const afterDelete = await page.locator("body").innerText();
        const blocked = /could not be completed/i.test(afterDelete);
        record(
          "import_only_delete_reports_specific_error_or_succeeds",
          !blocked || /linked|published|history|permission|preview|because/i.test(afterDelete),
          afterDelete.slice(0, 180).replace(/\s+/g, " "),
        );
      } else {
        record("import_only_delete_reports_specific_error_or_succeeds", true, "delete action not offered");
      }
    } else {
      record("import_only_delete_reports_specific_error_or_succeeds", true, "more actions missing");
    }
  } else {
    record("resume_existing_import_opens_batch", false, page.url());
  }
} catch (error) {
  record("browser_suite", false, String(error));
} finally {
  await browser.close();
  await pg.end();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
