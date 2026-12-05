/**
 * Disposable local probe for the guided-import "storageFailed" symptom.
 * Uses local Supabase only. Does not touch hosted data.
 *
 *   node --experimental-strip-types scripts/local-import-upload-probe/probe.mjs
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const CASE_A =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/SOCIAL STUDIES/2023 WASSCE Theory-EDITED.docx";
const CASE_B_Q =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2021/2021 june Questions.docx";
const CASE_B_A =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2021/2021 June.docx";

const {
  extractPaperDocx,
  extractAnswerKeyDocx,
} = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { buildPaperImportPlan, paperHasTheorySection } = await import(
  pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href
);
const { classifyImportUploadFailure } = await import(
  pathToFileURL(path.join(root, "src/lib/import/upload-errors.ts")).href
);

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function report(label, payload) {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(payload, null, 2));
}

async function stageLikeUploadImportDocx({
  admin,
  service,
  adminId,
  bytes,
  filename,
  documentRole,
  examPaperId,
  declaredContentKind,
  forceNew,
  matchBatchId,
}) {
  const stages = [];
  const kind = "docx";
  const sha256 = sha256Hex(bytes);
  const batchId = randomUUID();
  let storagePath = "";

  try {
    // Mirrors uploadImportSource: service-role private storage, not the browser session.
    storagePath = `${batchId}/${sha256}.docx`;
    const upload = await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      upsert: false,
    });
    if (upload.error) throw new Error(upload.error.message);
    stages.push({ stage: "storage", ok: true, storagePath });
  } catch (error) {
    const code = classifyImportUploadFailure(error);
    stages.push({ stage: "storage", ok: false, message: error.message, code });
    return { ok: false, stages, batchId, error: code };
  }

  if (documentRole === "answers") {
    stages.push({ stage: "answers", note: "skipped full answer staging in this probe; parse only" });
    const extracted = extractAnswerKeyDocx(bytes);
    stages.push({
      stage: "parse_answers",
      ok: extracted.status === "ok",
      status: extracted.status,
      code: extracted.status === "rejected" ? extracted.code : null,
      summary: extracted.status === "ok" ? extracted.result.summary : null,
    });
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: extracted.status === "ok", stages, batchId };
  }

  const extracted = extractPaperDocx(bytes);
  if (extracted.status === "rejected") {
    const code = classifyImportUploadFailure(new Error(extracted.code));
    stages.push({ stage: "parse", ok: false, code: extracted.code, classified: code });
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: false, stages, batchId, error: code };
  }
  stages.push({
    stage: "parse",
    ok: true,
    contentKind: extracted.result.contentKind,
    summary: extracted.result.summary,
    sections: extracted.result.sections.map((s) => s.kind),
  });

  const theoryDocument = paperHasTheorySection(extracted.result);
  if (theoryDocument) {
    try {
      const plan = buildPaperImportPlan(extracted.result);
      stages.push({
        stage: "plan",
        ok: true,
        format: plan.format,
        objectiveItems: plan.objectiveItems.length,
        theoryItems: plan.theoryItems.length,
        sections: plan.sections.length,
      });
    } catch (error) {
      const code = classifyImportUploadFailure(error);
      stages.push({ stage: "plan", ok: false, message: error.message, code });
      await service.storage.from("question-imports").remove([storagePath]);
      return { ok: false, stages, batchId, error: code };
    }
  }

  const { error: createError } = await admin.from("import_batches").insert({
    id: batchId,
    created_by: adminId,
    status: "uploaded",
    source_filename: path.basename(filename),
    source_bytes: bytes.byteLength,
    source_sha256: sha256,
    separate_import: forceNew,
    exam_paper_id: documentRole === "answers" ? null : examPaperId,
    storage_path: storagePath,
    source_kind: "docx",
    document_role: documentRole,
  });
  if (createError) {
    const code = classifyImportUploadFailure(createError);
    stages.push({ stage: "batch", ok: false, message: createError.message, code });
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: false, stages, batchId, error: code };
  }
  stages.push({ stage: "batch", ok: true });

  try {
    if (theoryDocument) {
      const plan = buildPaperImportPlan(extracted.result);
      const staged = await admin.rpc("admin_stage_theory_import", {
        p_batch_id: batchId,
        p_sections: plan.sections,
        p_items: plan.theoryItems,
      });
      if (staged.error) throw new Error(staged.error.message);
      if (plan.objectiveItems.length) {
        const { error: itemsError } = await admin.rpc("admin_insert_import_batch_items", {
          p_batch_id: batchId,
          p_items: plan.objectiveItems,
        });
        if (itemsError) throw new Error("import_items_create_failed");
      }
      stages.push({ stage: "stage_theory", ok: true, declaredContentKind });
    } else {
      const objective = extracted.result.sections.find((section) => section.kind === "objective");
      if (!objective || objective.kind !== "objective") throw new Error("objective_section_missing");
      const { error: itemsError } = await admin.rpc("admin_insert_import_batch_items", {
        p_batch_id: batchId,
        p_items: objective.extraction.questions.map((q, index) => ({
          // Minimal — if this path is hit we only care that objective staging is reachable.
          sequence: index + 1,
          source_label: q.sourceLabel,
          question_text: q.questionText,
        })),
      });
      if (itemsError) throw new Error(itemsError.message || "import_items_create_failed");
      stages.push({ stage: "stage_objective", ok: true });
    }
  } catch (error) {
    const code = classifyImportUploadFailure(error);
    stages.push({ stage: "stage", ok: false, message: error.message, code });
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: false, stages, batchId, error: code, classifiedAsSecureUploadLie: code === "storageFailed" };
  }

  return { ok: true, stages, batchId, matchBatchId };
}

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) {
  console.error("login failed", login.error);
  process.exit(1);
}
const adminId = login.data.user.id;
const admin = createClient(apiUrl, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

async function disposablePaper({ name, year, paperType }) {
  const subject = await db.query(`select id, name from public.subjects where name ilike $1 limit 1`, [name]);
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) throw new Error(`subject missing: ${name}`);
  const paperId = randomUUID();
  await db.query(
    `insert into public.exam_papers (id, subject_id, year, paper_type, status, created_by, examination, session, country_code, duration_minutes)
     values ($1,$2,$3,$4,'draft',$5,'WASSCE','may_june','GH',$6)`,
    [paperId, subjectId, year, paperType, adminId, paperType === "theory" ? 120 : 60],
  );
  return { paperId, subjectId, subjectName: subject.rows[0].name };
}

// Case A
{
  const paper = await disposablePaper({ name: "Social Studies", year: 2023, paperType: "theory" });
  const bytes = new Uint8Array(fs.readFileSync(CASE_A));
  report("caseA_file", { path: CASE_A, bytes: bytes.byteLength, paper });
  const result = await stageLikeUploadImportDocx({
    admin,
    service,
    adminId,
    bytes,
    filename: CASE_A,
    documentRole: "combined",
    examPaperId: paper.paperId,
    declaredContentKind: "theory",
    forceNew: true,
    matchBatchId: null,
  });
  report("caseA_result", result);
  // cleanup disposable paper + batch leftovers
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
  if (result.batchId) await db.query(`delete from public.import_batches where id = $1`, [result.batchId]);
  await db.query(`delete from public.exam_papers where id = $1`, [paper.paperId]);
  await db.query("commit");
}

// Case B questions then answers
{
  const paper = await disposablePaper({ name: "Integrated Science", year: 2021, paperType: "mixed" });
  const qBytes = new Uint8Array(fs.readFileSync(CASE_B_Q));
  const aBytes = new Uint8Array(fs.readFileSync(CASE_B_A));
  report("caseB_files", {
    questions: { path: CASE_B_Q, bytes: qBytes.byteLength },
    answers: { path: CASE_B_A, bytes: aBytes.byteLength },
    paper,
  });
  const qResult = await stageLikeUploadImportDocx({
    admin,
    service,
    adminId,
    bytes: qBytes,
    filename: CASE_B_Q,
    documentRole: "questions",
    examPaperId: paper.paperId,
    declaredContentKind: "mixed",
    forceNew: false,
    matchBatchId: null,
  });
  report("caseB_questions_result", qResult);
  const aResult = await stageLikeUploadImportDocx({
    admin,
    service,
    adminId,
    bytes: aBytes,
    filename: CASE_B_A,
    documentRole: "answers",
    examPaperId: null,
    declaredContentKind: null,
    forceNew: false,
    matchBatchId: qResult.batchId,
  });
  report("caseB_answers_result", aResult);
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
  for (const id of [qResult.batchId, aResult.batchId].filter(Boolean)) {
    await db.query(`delete from public.import_batches where id = $1`, [id]);
  }
  await db.query(`delete from public.exam_papers where id = $1`, [paper.paperId]);
  await db.query("commit");
}

// Also verify service-role storage upload (what createSupabaseAdminClient uses in app)
{
  const bytes = new Uint8Array(fs.readFileSync(CASE_B_Q));
  const sha = sha256Hex(bytes);
  const objectPath = `probe-${randomUUID()}/${sha}.docx`;
  const asService = await service.storage.from("question-imports").upload(objectPath, Buffer.from(bytes), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  report("service_role_storage", {
    ok: !asService.error,
    error: asService.error?.message ?? null,
    objectPath,
  });
  if (!asService.error) await service.storage.from("question-imports").remove([objectPath]);
}

await db.end();
console.log("\nProbe complete.");
