/**
 * Pre-push local acceptance for Stage 1/2 (Science reparse, COMPLETE mixed,
 * bulk confirm/save, mig 100 RPC compatibility). Does not touch hosted.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = path.join(root, "tmp/redesign-screenshots");
fs.mkdirSync(outDir, { recursive: true });
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const api = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const sciencePath =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2025/2025 WASSCE OBJECTIVES.docx";
const completePath =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/ECONOMICS/COMPLETE 2025.docx";

const report = { ok: true, failures: [], science: {}, complete: {}, bulk: {}, mig100: {} };

function fail(step, detail) {
  report.ok = false;
  report.failures.push({ step, detail });
  console.error("FAIL", step, detail);
}

function assert(cond, step, detail) {
  if (!cond) fail(step, detail);
  return Boolean(cond);
}

const { extractDocx, extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { importPaperTypeConflict, importDocumentKind } = await import(
  pathToFileURL(path.join(root, "src/lib/import/batch-rules.ts")).href
);
const { buildPaperImportPlan } = await import(
  pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href
);

function workingFromExtracted(question) {
  const candidate = question.answer?.status === "candidate" ? question.answer.label : null;
  return {
    questionText: question.questionText,
    options: (question.options ?? []).map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation ?? "",
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel ?? null,
  };
}

function stripAnswers(question) {
  return {
    ...question,
    answer: { status: "missing" },
    explanation: question.explanation ?? "",
  };
}

async function adminClient() {
  const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await anon.auth.signInWithPassword({
    email: "sec-admin@synthetic.test",
    password: "Sec-Admin-Test-2026!",
  });
  if (login.error) throw login.error;
  const admin = createClient(api, anonKey, {
    global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { admin, adminId: login.data.user.id, service: createClient(api, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) };
}

async function ensurePaper(db, { subjectName, year, paperType, adminId, titleHint }) {
  const subject = await db.query(`select id from public.subjects where name ilike $1 limit 1`, [subjectName]);
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) throw new Error(`subject missing: ${subjectName}`);
  const paperId = randomUUID();
  const cols = new Set(
    (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='exam_papers'`)).rows.map(
      (r) => r.column_name,
    ),
  );
  const fields = ["id", "subject_id", "year", "paper_type", "status", "created_by"];
  const values = [paperId, subjectId, year, paperType, "draft", adminId];
  if (cols.has("examination")) {
    fields.push("examination");
    values.push("WASSCE");
  }
  if (cols.has("duration_minutes")) {
    fields.push("duration_minutes");
    values.push(60);
  }
  if (cols.has("country_code")) {
    fields.push("country_code");
    values.push("GH");
  }
  if (cols.has("title") && titleHint) {
    fields.push("title");
    values.push(titleHint);
  }
  await db.query(
    `insert into public.exam_papers (${fields.join(",")}) values (${fields.map((_, i) => `$${i + 1}`).join(",")})`,
    values,
  );
  return { paperId, subjectId };
}

async function stageBatch({ db, adminId, service, docxPath, paperId, questions, itemKind = "objective", contentKind = null }) {
  const bytes = new Uint8Array(fs.readFileSync(docxPath));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`delete from public.import_batches where created_by = $1 and source_sha256 = $2`, [adminId, sha256]);
  await db.query("commit");

  const batchId = randomUUID();
  const storagePath = `${batchId}/${sha256}.docx`;
  await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: true,
  });

  const bcols = new Set(
    (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='import_batches'`)).rows.map(
      (r) => r.column_name,
    ),
  );
  const batchFields = ["id", "created_by", "status", "source_filename", "source_bytes", "source_sha256", "storage_path", "exam_paper_id"];
  const batchValues = [batchId, adminId, "in_review", path.basename(docxPath), bytes.byteLength, sha256, storagePath, paperId];
  if (bcols.has("document_role")) {
    batchFields.push("document_role");
    batchValues.push("combined");
  }
  if (bcols.has("summary") && contentKind) {
    batchFields.push("summary");
    batchValues.push(JSON.stringify({ contentKind, questionCount: questions.length }));
  }
  await db.query(
    `insert into public.import_batches (${batchFields.join(",")}) values (${batchFields.map((_, i) => `$${i + 1}`).join(",")})`,
    batchValues,
  );

  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  let seq = 0;
  try {
    for (const question of questions) {
      seq += 1;
      const kind = question.itemKind ?? itemKind;
      const working = workingFromExtracted(question);
      await db.query(
        `insert into public.import_batch_items (
           id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind
         ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,'pending',$9)`,
        [
          randomUUID(),
          batchId,
          seq,
          question.sourceNumber ?? seq,
          JSON.stringify(question),
          JSON.stringify(working),
          JSON.stringify(question.answer ?? { status: "missing" }),
          JSON.stringify(question.warnings ?? []),
          kind,
        ],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  return { batchId, paperId, sha256, storagePath };
}

const { admin, adminId, service } = await adminClient();
const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

// --- mig 100 RPC compatibility ---
{
  const sigs = (
    await db.query(
      `select p.oid::regprocedure::text as sig
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname='public' and p.proname='admin_bulk_confirm_import_answers'`,
    )
  ).rows.map((r) => r.sig);
  report.mig100.signatures = sigs;
  assert(
    sigs.length === 1 && sigs[0] === "admin_bulk_confirm_import_answers(uuid,uuid[])",
    "mig100.signatures",
    sigs,
  );

  // One-arg PostgREST style (p_batch_id only) must work after migration via default null.
  const probeBatch = randomUUID();
  const probeSha = createHash("sha256").update(`mig100-probe-${probeBatch}`).digest("hex");
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path)
     values ($1,$2,'in_review','mig100-probe.docx',1,$3,$4)`,
    [probeBatch, adminId, probeSha, `${probeBatch}/x.docx`],
  );
  const oneArg = await admin.rpc("admin_bulk_confirm_import_answers", { p_batch_id: probeBatch });
  report.mig100.oneArgCall = { error: oneArg.error?.message ?? null, data: oneArg.data };
  assert(!oneArg.error, "mig100.oneArgCall", oneArg.error?.message);

  const twoArgNull = await admin.rpc("admin_bulk_confirm_import_answers", {
    p_batch_id: probeBatch,
    p_item_ids: null,
  });
  report.mig100.twoArgNull = { error: twoArgNull.error?.message ?? null, data: twoArgNull.data };
  assert(!twoArgNull.error, "mig100.twoArgNull", twoArgNull.error?.message);

  const twoArgEmpty = await admin.rpc("admin_bulk_confirm_import_answers", {
    p_batch_id: probeBatch,
    p_item_ids: [],
  });
  report.mig100.twoArgEmpty = { error: twoArgEmpty.error?.message ?? null, data: twoArgEmpty.data };
  assert(!twoArgEmpty.error, "mig100.twoArgEmpty", twoArgEmpty.error?.message);

  await db.query(`delete from public.import_batches where id=$1`, [probeBatch]);
  report.mig100.rollout =
    "Apply migration 100 before activating app code that sends p_item_ids. Confirm-all omits p_item_ids and remains compatible with the pre-100 one-arg RPC.";
}

// --- Science: stale → reparse → confirm/save ---
{
  assert(fs.existsSync(sciencePath), "science.path", sciencePath);
  const bytes = new Uint8Array(fs.readFileSync(sciencePath));
  const fresh = extractDocx(bytes);
  assert(fresh.status === "ok", "science.extract", fresh);
  const freshQs = fresh.result.questions;
  const q1f = freshQs.find((q) => q.sourceNumber === 1);
  const q2f = freshQs.find((q) => q.sourceNumber === 2);
  report.science.fresh = {
    total: freshQs.length,
    q1: { answer: q1f?.answer, options: q1f?.options?.length, explanationChars: (q1f?.explanation ?? "").length },
    q2: { answer: q2f?.answer, options: q2f?.options?.length, explanationChars: (q2f?.explanation ?? "").length },
  };
  assert(q1f?.answer?.label === "B" && q1f?.options?.length === 4, "science.fresh.q1", q1f?.answer);
  assert(q2f?.answer?.label === "C" && q2f?.options?.length === 4, "science.fresh.q2", q2f?.answer);

  const { paperId } = await ensurePaper(db, {
    subjectName: "Integrated Science",
    year: 2025,
    paperType: "objective",
    adminId,
    titleHint: "Accept Science WASSCE 2025 Objective",
  });

  // Stage as STALE (missing answers) to reproduce hosted 09b2c21f symptom.
  const staleQuestions = freshQs.map(stripAnswers);
  const staged = await stageBatch({
    db,
    adminId,
    service,
    docxPath: sciencePath,
    paperId,
    questions: staleQuestions,
    contentKind: "objective",
  });
  report.science.staleBatchId = staged.batchId;

  const staleRows = (
    await db.query(
      `select source_number,
              extracted->'answer'->>'status' as extracted_status,
              working->>'correctOptionLabel' as working_label
       from import_batch_items where batch_id=$1 and source_number in (1,2) order by source_number`,
      [staged.batchId],
    )
  ).rows;
  report.science.staleQ1Q2 = staleRows;
  assert(
    staleRows.every((r) => r.extracted_status === "missing" && !r.working_label),
    "science.stale.missing",
    staleRows,
  );

  // Staff edit on Q5 before reparse — must be preserved.
  const staffMarker = "[staff-edit-preserve-accept]";
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `update import_batch_items
     set working = jsonb_set(working, '{questionText}', to_jsonb(coalesce(working->>'questionText','') || $2)),
         updated_at = now()
     where batch_id=$1 and source_number=5`,
    [staged.batchId, staffMarker],
  );

  // Inject blocking warning on Q9 so it stays excluded from bulk confirm.
  await db.query(
    `update import_batch_items
     set warnings = coalesce(warnings,'[]'::jsonb) || '[{"code":"diagram_required","severity":"error","message":"diagram"}]'::jsonb,
         updated_at = now()
     where batch_id=$1 and source_number=9`,
    [staged.batchId],
  );
  await db.query("commit");

  // Manual wrong answer on Q4 (staff corrected away from extract) — bulk confirm must not overwrite.
  // After reparse, working will get C from extract for untouched; so apply staff override AFTER reparse for that check.
  const paperExtract = extractPaperDocx(bytes);
  let reparseQuestions = freshQs;
  if (paperExtract.status === "ok") {
    const objective = paperExtract.result.sections.find((s) => s.kind === "objective");
    if (objective?.extraction?.questions?.length) reparseQuestions = objective.extraction.questions;
  }

  const preview = await admin.rpc("admin_preview_import_reparse", {
    p_batch_id: staged.batchId,
    p_questions: reparseQuestions,
  });
  assert(!preview.error && preview.data?.canApply, "science.reparse.preview", preview.error?.message ?? preview.data);
  report.science.reparsePreview = {
    canApply: preview.data?.canApply,
    updateWorking: preview.data?.updateWorking,
    keepEdits: preview.data?.keepEdits ?? preview.data?.keptEdits,
    fingerprint: Boolean(preview.data?.fingerprint),
  };

  const apply = await admin.rpc("admin_apply_import_reparse", {
    p_batch_id: staged.batchId,
    p_questions: reparseQuestions,
    p_preview_fingerprint: preview.data.fingerprint,
  });
  assert(!apply.error, "science.reparse.apply", apply.error?.message);
  report.science.reparseApply = apply.data;

  const after = (
    await db.query(
      `select source_number,
              extracted->'answer'->>'label' as extracted_label,
              extracted->'answer'->>'status' as extracted_status,
              working->>'correctOptionLabel' as working_label,
              answer_candidate->>'label' as candidate_label,
              jsonb_array_length(coalesce(extracted->'options','[]'::jsonb)) as opts,
              length(coalesce(working->>'explanation','')) as explanation_chars,
              position($2 in coalesce(working->>'questionText','')) > 0 as staff_edit_kept,
              answer_confirmed,
              review_state,
              warnings
       from import_batch_items where batch_id=$1 and source_number in (1,2,4,5,9)
       order by source_number`,
      [staged.batchId, staffMarker],
    )
  ).rows;
  report.science.afterReparse = after;
  const q1 = after.find((r) => Number(r.source_number) === 1);
  const q2 = after.find((r) => Number(r.source_number) === 2);
  const q5 = after.find((r) => Number(r.source_number) === 5);
  assert(q1?.extracted_label === "B" && q1?.working_label === "B" && Number(q1?.opts) === 4, "science.after.q1", q1);
  assert(q2?.extracted_label === "C" && q2?.working_label === "C" && Number(q2?.opts) === 4, "science.after.q2", q2);
  assert(q1?.explanation_chars > 20 && q2?.explanation_chars > 20, "science.after.explanations", {
    q1: q1?.explanation_chars,
    q2: q2?.explanation_chars,
  });
  assert(q5?.staff_edit_kept === true, "science.after.staffEdit", q5);

  // Staff manually sets Q4 to a different answer than extract (assume extract is B/C/etc — force A).
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `update import_batch_items
     set working = jsonb_set(working, '{correctOptionLabel}', '"A"'),
         answer_confirmed = true,
         answer_confirmed_at = now(),
         answer_confirmed_by = $2,
         review_state = 'approved',
         updated_at = now()
     where batch_id=$1 and source_number=4`,
    [staged.batchId, adminId],
  );
  await db.query("commit");

  // Bulk confirm: one-arg style (all eligible matching extract) — must skip Q4 (staff edit mismatch) and Q9 (blocking).
  const confirmAll = await admin.rpc("admin_bulk_confirm_import_answers", { p_batch_id: staged.batchId });
  assert(!confirmAll.error, "science.bulkConfirmAll", confirmAll.error?.message);
  const confirmCount = Number(confirmAll.data?.count ?? 0);
  report.bulk.confirmAll = { count: confirmCount, data: confirmAll.data };
  assert(confirmCount >= 40, "science.bulkConfirmAll.count", confirmCount);

  const q4afterConfirm = (
    await db.query(
      `select working->>'correctOptionLabel' as working_label, answer_confirmed,
              extracted->'answer'->>'label' as extracted_label
       from import_batch_items where batch_id=$1 and source_number=4`,
      [staged.batchId],
    )
  ).rows[0];
  assert(
    q4afterConfirm.working_label === "A" && q4afterConfirm.answer_confirmed === true,
    "science.manualCorrectionPreserved",
    q4afterConfirm,
  );

  const q9 = (
    await db.query(
      `select answer_confirmed, review_state from import_batch_items where batch_id=$1 and source_number=9`,
      [staged.batchId],
    )
  ).rows[0];
  assert(q9?.answer_confirmed === false, "science.blockedExcluded", q9);

  // Filtered selection: confirm only Q1+Q2 via p_item_ids (should be already confirmed → 0 or noop).
  const ids12 = (
    await db.query(`select id::text from import_batch_items where batch_id=$1 and source_number in (1,2)`, [staged.batchId])
  ).rows.map((r) => r.id);
  const confirmSelected = await admin.rpc("admin_bulk_confirm_import_answers", {
    p_batch_id: staged.batchId,
    p_item_ids: ids12,
  });
  report.bulk.confirmSelectedAlready = { count: confirmSelected.data?.count ?? null, error: confirmSelected.error?.message ?? null };
  assert(!confirmSelected.error, "science.confirmSelected", confirmSelected.error?.message);

  // Save eligible confirmed items (chunk of first 8 ready).
  const ready = (
    await db.query(
      `select id::text, updated_at::text, source_number, saved_question_id::text
       from import_batch_items
       where batch_id=$1 and answer_confirmed = true and review_state <> 'saved'
         and source_number not in (4,9)
       order by sequence
       limit 8`,
      [staged.batchId],
    )
  ).rows;
  assert(ready.length === 8, "science.readyChunk", ready.length);

  const saveResults = [];
  for (const row of ready) {
    const { data, error } = await admin.rpc("admin_save_import_item", {
      p_item_id: row.id,
      p_expected_updated_at: row.updated_at,
      p_working: (
        await db.query(`select working from import_batch_items where id=$1`, [row.id])
      ).rows[0].working,
      p_answer_confirmed: true,
      p_acknowledge_warnings: null,
      p_duplicate_decision: null,
      p_linked_question_id: null,
    });
    saveResults.push({
      source_number: row.source_number,
      error: error?.message ?? null,
      reviewState: data?.reviewState ?? null,
      savedQuestionId: data?.savedQuestionId ?? null,
    });
  }
  const savedOk = saveResults.filter((r) => r.reviewState === "saved" && r.savedQuestionId);
  report.bulk.firstSave = { attempted: ready.length, saved: savedOk.length, results: saveResults };
  assert(savedOk.length === ready.length, "science.firstSave", saveResults);

  // Retry same items — must not duplicate bank questions.
  const retryResults = [];
  for (const row of ready) {
    const current = (
      await db.query(`select id::text, updated_at::text, saved_question_id::text, review_state, working from import_batch_items where id=$1`, [
        row.id,
      ])
    ).rows[0];
    const { data, error } = await admin.rpc("admin_save_import_item", {
      p_item_id: current.id,
      p_expected_updated_at: current.updated_at,
      p_working: current.working,
      p_answer_confirmed: true,
      p_acknowledge_warnings: null,
      p_duplicate_decision: null,
      p_linked_question_id: current.saved_question_id,
    });
    retryResults.push({
      source_number: row.source_number,
      error: error?.message ?? null,
      reviewState: data?.reviewState ?? current.review_state,
      savedQuestionId: data?.savedQuestionId ?? current.saved_question_id,
      sameId: (data?.savedQuestionId ?? current.saved_question_id) === current.saved_question_id,
    });
  }
  const bankCount = (
    await db.query(
      `select count(*)::int as n from questions q
       where q.id in (select saved_question_id from import_batch_items where batch_id=$1 and source_number = any($2::int[]))`,
      [staged.batchId, ready.map((r) => Number(r.source_number))],
    )
  ).rows[0].n;
  report.bulk.retry = { results: retryResults, bankCount };
  assert(bankCount === ready.length, "science.noDuplicateBank", { bankCount, expected: ready.length });
  assert(
    retryResults.every((r) => r.sameId && !r.error),
    "science.retrySameIds",
    retryResults,
  );

  // Counts: blocked vs saved vs failed
  const counts = (
    await db.query(
      `select
         count(*) filter (where review_state = 'saved')::int as saved,
         count(*) filter (where source_number = 9)::int as blocked_flagged,
         count(*) filter (where answer_confirmed and review_state = 'approved')::int as confirmed_unsaved,
         count(*) filter (where source_number = 4 and working->>'correctOptionLabel' = 'A')::int as manual_kept
       from import_batch_items where batch_id=$1`,
      [staged.batchId],
    )
  ).rows[0];
  report.bulk.counts = counts;
  assert(counts.saved >= 8 && counts.manual_kept === 1, "science.counts", counts);

  fs.writeFileSync(
    path.join(outDir, "accept-science-batch.json"),
    JSON.stringify({ batchId: staged.batchId, paperId, reviewUrl: `http://127.0.0.1:3000/admin/questions/import/${staged.batchId}` }, null, 2),
  );
}

// --- COMPLETE 2025 mixed classification + paper conflict ---
{
  assert(fs.existsSync(completePath), "complete.path", completePath);
  const bytes = new Uint8Array(fs.readFileSync(completePath));
  const paper = extractPaperDocx(bytes);
  assert(paper.status === "ok", "complete.extractPaper", paper);
  const sections = paper.result.sections.map((s) => ({
    kind: s.kind,
    count: s.extraction?.questions?.length ?? s.extraction?.summary?.questions ?? 0,
  }));
  report.complete.sections = sections;
  report.complete.contentKind = paper.result.contentKind;
  const obj = sections.find((s) => s.kind === "objective");
  const thy = sections.find((s) => s.kind === "theory");
  assert(obj?.count === 50, "complete.objectiveCount", obj);
  assert(thy?.count === 3, "complete.theoryCount", thy);
  assert(paper.result.contentKind === "mixed", "complete.contentKind", paper.result.contentKind);

  const conflictObj = importPaperTypeConflict("mixed", "objective");
  const conflictOk = importPaperTypeConflict("mixed", "mixed");
  report.complete.paperConflict = { objectivePaper: conflictObj, mixedPaper: conflictOk };
  assert(conflictObj === "objective_vs_mixed", "complete.conflict.objective", conflictObj);
  assert(conflictOk === "none", "complete.conflict.mixed", conflictOk);

  // Stage with wrong paper type (objective) to exercise correction path at save.
  const { paperId: wrongPaperId } = await ensurePaper(db, {
    subjectName: "Economics",
    year: 2025,
    paperType: "objective",
    adminId,
    titleHint: "Accept COMPLETE wrong-type Objective",
  });
  const { paperId: mixedPaperId } = await ensurePaper(db, {
    subjectName: "Economics",
    year: 2025,
    paperType: "mixed",
    adminId,
    titleHint: "Accept COMPLETE Mixed 2025",
  });

  // Stage through the real paper finalize RPC path (sections + theory + objective).
  const bytesForStage = new Uint8Array(fs.readFileSync(completePath));
  const sha256 = createHash("sha256").update(bytesForStage).digest("hex");
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`delete from public.import_batches where created_by = $1 and source_sha256 = $2`, [adminId, sha256]);
  await db.query("commit");

  const completeBatchId = randomUUID();
  const storagePath = `${completeBatchId}/${sha256}.docx`;
  await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytesForStage), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: true,
  });
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, exam_paper_id, document_role)
     values ($1,$2,'uploaded',$3,$4,$5,$6,$7,'combined')`,
    [completeBatchId, adminId, path.basename(completePath), bytesForStage.byteLength, sha256, storagePath, wrongPaperId],
  );

  const plan = buildPaperImportPlan(paper.result);
  const stagedTheory = await admin.rpc("admin_stage_theory_import", {
    p_batch_id: completeBatchId,
    p_sections: plan.sections,
    p_items: plan.theoryItems,
  });
  assert(!stagedTheory.error, "complete.stageTheory", stagedTheory.error?.message);
  if (plan.objectiveItems.length) {
    const { error: itemsError } = await admin.rpc("admin_insert_import_batch_items", {
      p_batch_id: completeBatchId,
      p_items: plan.objectiveItems,
    });
    assert(!itemsError, "complete.insertObjective", itemsError?.message);
    const bySection = new Map();
    for (const item of plan.objectiveItems) {
      const sequences = bySection.get(item.sectionOrdinal) ?? [];
      sequences.push(item.sequence);
      bySection.set(item.sectionOrdinal, sequences);
    }
    for (const [ordinal, sequences] of bySection) {
      const attached = await admin.rpc("admin_attach_objective_import_section", {
        p_batch_id: completeBatchId,
        p_ordinal: ordinal,
        p_sequences: sequences,
      });
      assert(!attached.error, "complete.attachObjective", attached.error?.message);
    }
  }
  await admin
    .from("import_batches")
    .update({
      status: "in_review",
      storage_path: storagePath,
      summary: {
        questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
        objectiveQuestions: plan.summary.objectiveQuestions,
        theoryQuestions: plan.summary.theoryQuestions,
        contentKind: paper.result.contentKind,
      },
      extracted_at: new Date().toISOString(),
    })
    .eq("id", completeBatchId);
  report.complete.wrongTypeBatchId = completeBatchId;
  report.complete.planSummary = plan.summary;

  const stagedCounts = (
    await db.query(
      `select item_kind, count(*)::int as n
       from import_batch_items where batch_id=$1
       group by item_kind order by item_kind`,
      [completeBatchId],
    )
  ).rows;
  const sectionCounts = (
    await db.query(
      `select kind, count(*)::int as n from import_batch_sections where batch_id=$1 group by kind`,
      [completeBatchId],
    )
  ).rows;
  report.complete.stagedCounts = stagedCounts;
  report.complete.sectionCounts = sectionCounts;
  assert(
    stagedCounts.some((r) => r.item_kind === "objective" && r.n === 50),
    "complete.stagedObjective",
    stagedCounts,
  );
  assert(
    stagedCounts.some((r) => r.item_kind === "theory" && r.n === 3),
    "complete.stagedTheory",
    stagedCounts,
  );

  const kinds = [
    ...Array.from({ length: 50 }, () => "objective"),
    ...Array.from({ length: 3 }, () => "theory"),
  ];
  const docKind = importDocumentKind(kinds, "mixed");
  assert(docKind === "mixed", "complete.documentKind", docKind);
  assert(importPaperTypeConflict(docKind, "objective") !== "none", "complete.wrongPaperBlocks", docKind);

  // Correction path: change linked paper from objective → mixed.
  await db.query(`update import_batches set exam_paper_id=$2 where id=$1`, [completeBatchId, mixedPaperId]);
  report.complete.correctionPath = {
    from: "objective",
    to: "mixed",
    conflictAfter: importPaperTypeConflict(docKind, "mixed"),
    mixedPaperId,
  };
  assert(importPaperTypeConflict(docKind, "mixed") === "none", "complete.corrected", null);

  const theoryRows = (
    await db.query(
      `select source_number, item_kind, section_id is not null as has_section,
              jsonb_typeof(working) as working_type,
              coalesce(jsonb_array_length(working->'options'), 0) as opts
       from import_batch_items where batch_id=$1 and item_kind='theory' order by sequence`,
      [completeBatchId],
    )
  ).rows;
  report.complete.theoryItems = theoryRows;
  assert(theoryRows.length === 3 && theoryRows.every((r) => r.has_section), "complete.theoryRows", theoryRows);

  const badOptions = (
    await db.query(
      `select source_number, opt->>'text' as text
       from import_batch_items i,
            lateral jsonb_array_elements(coalesce(i.working->'options','[]'::jsonb)) opt
       where i.batch_id=$1 and i.item_kind='objective'
         and opt->>'text' ~* 'explain three|discuss|outline'`,
      [completeBatchId],
    )
  ).rows;
  report.complete.theoryAsOptions = badOptions;
  assert(badOptions.length === 0, "complete.noTheoryAsOptions", badOptions);

  fs.writeFileSync(
    path.join(outDir, "accept-complete-batch.json"),
    JSON.stringify(
      {
        batchId: completeBatchId,
        paperId: mixedPaperId,
        wrongPaperId,
        reviewUrl: `http://127.0.0.1:3000/admin/questions/import/${completeBatchId}`,
      },
      null,
      2,
    ),
  );
}

await db.end();
const outPath = path.join(outDir, "accept-pre-push.json");
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.ok, failures: report.failures, outPath }, null, 2));
if (!report.ok) process.exit(1);
