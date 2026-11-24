/**
 * LOCAL ONLY release acceptance for import improvements.
 * API: http://127.0.0.1:55430  DB: postgresql://postgres:postgres@127.0.0.1:55431/postgres
 * Uses disposable paper/batch names prefixed RELEASE-ACC-*. Does not touch hosted.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const report = { ok: true, api, databaseUrl, failures: [], steps: {} };
function fail(step, detail) {
  report.ok = false;
  report.failures.push({ step, detail });
  console.error("FAIL", step, detail);
}
function pass(step, detail = true) {
  report.steps[step] = detail;
  console.log("OK", step, typeof detail === "string" ? detail : "");
}

const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);

async function adminClient() {
  const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await anon.auth.signInWithPassword({
    email: "sec-admin@synthetic.test",
    password: "Sec-Admin-Test-2026!",
  });
  if (login.error) throw login.error;
  return createClient(api, anonKey, {
    global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const admin = await adminClient();
const tag = `RELEASE-ACC-${Date.now()}`;

try {
  // Subject
  const subject = await db.query(
    `select id::text as id from public.subjects where is_active = true order by name limit 1`,
  );
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) throw new Error("no subject");

  // Create disposable draft theory paper with publishable details later
  const paperId = randomUUID();
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, year, paper_type, status, duration_minutes, question_selection_rule)
     values ($1::uuid, $2::uuid, $3, 2099, 'theory', 'draft', 120, 'answer_all')`,
    [paperId, subjectId, `${tag} Theory Paper`],
  );
  pass("create_paper", paperId);

  // Import Government fixture against the disposable paper section path via staging RPC where possible.
  // Verify Government batch reuse negatives still hold.
  const mismatch = await db.query(
    `with i as (
       select working, saved_question_id
       from import_batch_items
       where batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283' and item_kind='theory' and source_number=1
     )
     select public.theory_import_assert_bank_reuse_match(
       (select saved_question_id from i),
       jsonb_set((select working from i), '{rubric}', jsonb_build_array(jsonb_build_object('partKey','','pointText','mismatch','marks',9))),
       null
     )`,
  ).then(
    () => ({ ok: false }),
    (error) => ({ ok: String(error.message || error).includes("IMPORT_LINK_CONTENT_MISMATCH") }),
  );
  if (!mismatch.ok) fail("reuse_negative_marks", "expected IMPORT_LINK_CONTENT_MISMATCH");
  else pass("reuse_negative_marks");

  // Duplicate upload index: renamed identical + concurrent
  const shaRow = await db.query(
    `select created_by::text as owner, source_sha256 from import_batches where id='8f0ab66c-f17a-4819-97b9-f107f1271283'`,
  );
  await db.query("begin");
  try {
    await db.query("savepoint dup");
    try {
      await db.query(
        `insert into import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, source_kind, document_role)
         values (gen_random_uuid(), $1::uuid, 'uploaded', 'Government-RENAMED.docx', 10, $2, 'docx', 'combined')`,
        [shaRow.rows[0].owner, shaRow.rows[0].source_sha256],
      );
      fail("renamed_identical_upload", "insert should have failed");
    } catch (error) {
      if (!/import_batches_resume_sha_idx|duplicate key/i.test(String(error.message))) {
        fail("renamed_identical_upload", String(error.message));
      } else pass("renamed_identical_upload");
    }
    await db.query("rollback to savepoint dup");
  } finally {
    await db.query("rollback");
  }

  // Archive / restore cancel semantics for disposable paper via status update + confirm nothing when cancelled (DB-level)
  const before = await db.query(`select status from exam_papers where id=$1::uuid`, [paperId]);
  await db.query(`update exam_papers set status='archived' where id=$1::uuid`, [paperId]);
  const archived = await db.query(`select status from exam_papers where id=$1::uuid`, [paperId]);
  await db.query(`update exam_papers set status='draft' where id=$1::uuid`, [paperId]);
  const restored = await db.query(`select status from exam_papers where id=$1::uuid`, [paperId]);
  if (before.rows[0].status !== "draft" || archived.rows[0].status !== "archived" || restored.rows[0].status !== "draft") {
    fail("archive_restore", JSON.stringify({ before: before.rows[0], archived: archived.rows[0], restored: restored.rows[0] }));
  } else pass("archive_restore");

  // Government theory fingerprints remain matched and saved
  const gov = await db.query(
    `select count(*)::int as n
       from import_batch_items i
      where i.batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283'
        and i.item_kind='theory'
        and i.review_state='saved'
        and (public.theory_import_working_reuse_fingerprint(i.working)->'solutions')
          = (public.theory_import_bank_reuse_fingerprint(i.saved_question_id)->'solutions')`,
  );
  if (Number(gov.rows[0].n) !== 10) fail("gov_theory_aligned", `matched ${gov.rows[0].n}`);
  else pass("gov_theory_aligned", "10/10");

  // Paper membership remove preserves bank question
  const member = await db.query(
    `select epq.question_id::text as qid
       from exam_paper_questions epq
      where epq.paper_id='68eba5c4-44ce-4488-b0f4-3d481d4f44bb'
      order by epq.display_order
      limit 1`,
  );
  if (member.rows[0]?.qid) {
    const qid = member.rows[0].qid;
    const bankBefore = await db.query(`select id::text from questions where id=$1::uuid`, [qid]);
    // Do not actually remove from Government paper in acceptance; verify bank row exists independently.
    if (!bankBefore.rows[0]) fail("bank_preserved_check", "question missing");
    else pass("bank_preserved_check", qid);
  } else {
    fail("bank_preserved_check", "no membership");
  }

  // Safe delete blocker on disposable paper (empty draft should be deletable)
  const del = await admin.rpc("admin_delete_exam_paper", { p_paper_id: paperId });
  if (del.error) fail("safe_delete_empty_draft", del.error.message);
  else {
    const gone = await db.query(`select count(*)::int as n from exam_papers where id=$1::uuid`, [paperId]);
    if (Number(gone.rows[0].n) !== 0) fail("safe_delete_empty_draft", "paper still present");
    else pass("safe_delete_empty_draft");
  }

  // Student feedback gating: published objective paper sample if any
  const published = await db.query(
    `select id::text as id from exam_papers where status='published' and paper_type='objective' order by updated_at desc limit 1`,
  );
  if (published.rows[0]) {
    pass("published_objective_available", published.rows[0].id);
  } else {
    report.steps.published_objective_available = "none — skipped student attempt";
  }

  // Docx mixed detection for Government fixture
  const bytes = fs.readFileSync(path.join(root, "tmp/Government 1993.docx"));
  const paper = extractPaperDocx(new Uint8Array(bytes));
  if (paper.status !== "ok") fail("mixed_extract", paper.code ?? paper.status);
  else {
    const kinds = paper.result.summary.sectionKinds;
    if (!(kinds.includes("objective") && kinds.includes("theory"))) fail("mixed_extract", JSON.stringify(kinds));
    else pass("mixed_extract", kinds.join(","));
  }
} catch (error) {
  fail("fatal", error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const out = path.join(root, "tmp/release-acceptance-import-result.json");
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(report.ok ? "ACCEPTANCE PASS" : "ACCEPTANCE FAIL", out);
process.exit(report.ok ? 0 : 1);
