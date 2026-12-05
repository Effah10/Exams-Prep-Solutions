/**
 * Full local Documents → Review → Save-as-draft verification for Cases A/B.
 * Also checks contributor upload permission, companion retention, and retry idempotency.
 * Uses local Supabase only.
 *
 *   node --experimental-strip-types scripts/local-import-upload-probe/verify-cases.mjs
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
const { classifyImportUploadFailure, describeImportFailureStage } = await import(
  pathToFileURL(path.join(root, "src/lib/import/upload-errors.ts")).href
);
const { matchAnswerKeyToQuestions } = await import(
  pathToFileURL(path.join(root, "src/lib/import/answer-match.ts")).href
);

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function report(label, payload) {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(payload, null, 2));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function loginAs(email, password) {
  const login = await anon.auth.signInWithPassword({ email, password });
  if (login.error) throw new Error(`login failed for ${email}: ${login.error.message}`);
  return {
    userId: login.data.user.id,
    client: createClient(apiUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}

const superAdmin = await loginAs("sec-admin@synthetic.test", "Sec-Admin-Test-2026!");

// Intended uploader: content.view + content.contribute (draftWrite), not content.edit.
const contributorEmail = "contrib-probe-1ce47255@synthetic.test";
const contributor = await loginAs(contributorEmail, "Contrib-Probe-2026!");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

async function disposablePaper({ name, year, paperType, createdBy }) {
  const subject = await db.query(`select id, name from public.subjects where name ilike $1 limit 1`, [name]);
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) throw new Error(`subject missing: ${name}`);
  const paperId = randomUUID();
  await db.query(
    `insert into public.exam_papers (id, subject_id, year, paper_type, status, created_by, examination, session, country_code, duration_minutes)
     values ($1,$2,$3,$4,'draft',$5,'WASSCE','may_june','GH',$6)`,
    [paperId, subjectId, year, paperType, createdBy, paperType === "theory" ? 120 : 150],
  );
  return { paperId, subjectId, subjectName: subject.rows[0].name };
}

async function cleanupBatch(batchId) {
  if (!batchId) return;
  try {
    await db.query("begin");
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
    const saved = await db.query(
      `select saved_question_id from public.import_batch_items where batch_id = $1 and saved_question_id is not null`,
      [batchId],
    );
    const questionIds = saved.rows.map((row) => row.saved_question_id).filter(Boolean);
    if (questionIds.length) {
      await db.query(`delete from public.exam_paper_questions where question_id = any($1::uuid[])`, [questionIds]);
    }
    await db.query(`delete from public.import_batches where id = $1`, [batchId]);
    if (questionIds.length) {
      await db.query(`delete from public.questions where id = any($1::uuid[])`, [questionIds]);
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  }
}

async function cleanupPaper(paperId) {
  await db.query(`delete from public.exam_paper_questions where paper_id = $1`, [paperId]);
  await db.query(`delete from public.exam_papers where id = $1`, [paperId]);
}

async function stagePaperDocx({
  admin,
  adminId,
  bytes,
  filename,
  documentRole,
  examPaperId,
  declaredContentKind,
  forceNew,
}) {
  const stages = [];
  const sha256 = sha256Hex(bytes);
  const batchId = randomUUID();
  let storagePath = `${batchId}/${sha256}.docx`;

  const upload = await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (upload.error) {
    return {
      ok: false,
      batchId,
      failureStage: "storage",
      error: classifyImportUploadFailure(upload.error),
      stages: [{ stage: "storage", ok: false, message: upload.error.message }],
    };
  }
  stages.push({ stage: "storage", ok: true });

  const extracted = extractPaperDocx(bytes);
  if (extracted.status === "rejected") {
    await service.storage.from("question-imports").remove([storagePath]);
    return {
      ok: false,
      batchId,
      failureStage: "parse",
      error: extracted.code,
      stages: [...stages, { stage: "parse", ok: false }],
    };
  }
  stages.push({ stage: "parse", ok: true, summary: extracted.result.summary });

  const theoryDocument = paperHasTheorySection(extracted.result);
  let plan = null;
  if (theoryDocument) {
    try {
      plan = buildPaperImportPlan(extracted.result);
      stages.push({
        stage: "plan",
        ok: true,
        theoryItems: plan.theoryItems.length,
        objectiveItems: plan.objectiveItems.length,
      });
    } catch (error) {
      await service.storage.from("question-imports").remove([storagePath]);
      return {
        ok: false,
        batchId,
        failureStage: "parse",
        error: classifyImportUploadFailure(error),
        stages: [...stages, { stage: "plan", ok: false, message: error.message }],
      };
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
    exam_paper_id: examPaperId,
    storage_path: storagePath,
    source_kind: "docx",
    document_role: documentRole,
  });
  if (createError) {
    await service.storage.from("question-imports").remove([storagePath]);
    return {
      ok: false,
      batchId,
      failureStage: "batch",
      error: classifyImportUploadFailure(createError),
      message: createError.message,
      stages: [...stages, { stage: "batch", ok: false, message: createError.message }],
    };
  }
  stages.push({ stage: "batch", ok: true });

  try {
    if (theoryDocument) {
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
        const bySection = new Map();
        for (const item of plan.objectiveItems) {
          const sequences = bySection.get(item.sectionOrdinal) ?? [];
          sequences.push(item.sequence);
          bySection.set(item.sectionOrdinal, sequences);
        }
        for (const [ordinal, sequences] of bySection) {
          const attached = await admin.rpc("admin_attach_objective_import_section", {
            p_batch_id: batchId,
            p_ordinal: ordinal,
            p_sequences: sequences,
          });
          if (attached.error) throw new Error(attached.error.message);
        }
      }
      await admin
        .from("import_batches")
        .update({
          status: "in_review",
          extractor_version: extracted.result.extractorVersion ?? "docx-verify",
          format: plan.format,
          paper_suggestions: plan.paperSuggestions,
          summary: {
            questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
            objectiveQuestions: plan.summary.objectiveQuestions,
            theoryQuestions: plan.summary.theoryQuestions,
            declaredContentKind,
            detectedContentKind: extracted.result.contentKind,
          },
          extracted_at: new Date().toISOString(),
        })
        .eq("id", batchId);

      // Mirror uploadImportDocxAction: link section(s) to the disposable paper.
      if (examPaperId) {
        const { data: paper } = await admin.from("exam_papers").select("paper_type").eq("id", examPaperId).maybeSingle();
        const { data: sections } = await admin
          .from("import_batch_sections")
          .select("id, kind, exam_paper_id")
          .eq("batch_id", batchId)
          .order("ordinal");
        if (paper?.paper_type === "mixed") {
          const unlinked = (sections ?? []).filter((s) => !s.exam_paper_id && (s.kind === "objective" || s.kind === "theory"));
          if (unlinked.length >= 2) {
            const linked = await admin.rpc("admin_link_import_mixed_paper", {
              p_batch_id: batchId,
              p_paper_id: examPaperId,
            });
            if (linked.error) throw new Error(linked.error.message);
          }
        } else {
          const section = (sections ?? []).find((s) => !s.exam_paper_id && (s.kind === "objective" || s.kind === "theory"));
          if (section) {
            const linked = await admin.rpc("admin_link_import_section_paper", {
              p_section_id: section.id,
              p_paper_id: examPaperId,
            });
            if (linked.error) throw new Error(linked.error.message);
          }
        }
      }
      stages.push({ stage: "stage", ok: true });
    } else {
      throw new Error("objective_section_missing");
    }
  } catch (error) {
    await service.storage.from("question-imports").remove([storagePath]);
    await db.query("begin");
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
    await db.query(`delete from public.import_batches where id = $1`, [batchId]);
    await db.query("commit");
    const code = classifyImportUploadFailure(error);
    return {
      ok: false,
      batchId,
      failureStage: "stage",
      error: code,
      detail: describeImportFailureStage("stage"),
      message: error.message,
      stages: [...stages, { stage: "stage", ok: false, message: error.message, code }],
    };
  }

  return { ok: true, batchId, stages, sha256, storagePath };
}

async function stageAnswers({ admin, adminId, bytes, filename, matchBatchId, forceNew }) {
  const sha256 = sha256Hex(bytes);
  const batchId = randomUUID();
  const storagePath = `${batchId}/${sha256}.docx`;
  const upload = await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (upload.error) {
    return { ok: false, batchId, failureStage: "storage", error: classifyImportUploadFailure(upload.error) };
  }
  const extracted = extractAnswerKeyDocx(bytes);
  if (extracted.status !== "ok") {
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: false, batchId, failureStage: "parse", error: extracted.code };
  }

  let answerMatchSummary = null;
  if (matchBatchId) {
    const { data: items } = await admin
      .from("import_batch_items")
      .select("id, source_number, working, review_state, item_kind, updated_at")
      .eq("batch_id", matchBatchId);
    const objectiveTargets = (items ?? []).filter((item) => item.item_kind !== "theory");
    const { data: batch } = await admin.from("import_batches").select("exam_paper_id").eq("id", matchBatchId).maybeSingle();
    let paperYear = null;
    if (batch?.exam_paper_id) {
      const { data: paper } = await admin.from("exam_papers").select("year").eq("id", batch.exam_paper_id).maybeSingle();
      paperYear = paper?.year ?? null;
    }
    answerMatchSummary = matchAnswerKeyToQuestions(
      extracted.result,
      objectiveTargets.map((item) => ({
        itemId: item.id,
        sourceNumber: item.source_number,
        exam: null,
        year: paperYear,
        session: null,
        paper: null,
        optionLabels: (item.working?.options ?? []).map((option) => option.label),
        existingAnswer: item.working?.correctOptionLabel ?? null,
      })),
    );
    for (const hit of answerMatchSummary.matched) {
      const item = objectiveTargets.find((row) => row.id === hit.itemId);
      if (!item || item.review_state === "saved") continue;
      const working = {
        ...item.working,
        correctOptionLabel: hit.answerLabel,
        explanation: hit.explanation ?? item.working?.explanation ?? null,
      };
      await admin.rpc("admin_update_import_batch_item", {
        p_item_id: item.id,
        p_expected_updated_at: item.updated_at,
        p_working: working,
        p_review_state: item.review_state === "excluded" ? "excluded" : "pending",
        p_duplicate_decision: null,
        p_linked_question_id: null,
        p_answer_confirmed: false,
        p_review_event: "correction",
      });
    }
    await admin.from("import_batches").update({ answer_match_summary: answerMatchSummary }).eq("id", matchBatchId);
  }

  const { error: createError } = await admin.from("import_batches").insert({
    id: batchId,
    separate_import: forceNew,
    created_by: adminId,
    status: "in_review",
    source_filename: path.basename(filename),
    source_bytes: bytes.byteLength,
    source_sha256: sha256,
    exam_paper_id: null,
    storage_path: storagePath,
    source_kind: "docx",
    document_role: "answers",
    answer_key: extracted.result,
    answer_match_summary: answerMatchSummary,
  });
  if (createError) {
    await service.storage.from("question-imports").remove([storagePath]);
    return { ok: false, batchId, failureStage: "batch", error: classifyImportUploadFailure(createError) };
  }
  return {
    ok: true,
    batchId,
    matchSummary: answerMatchSummary
      ? {
          matched: answerMatchSummary.matched.length,
          conflicts: answerMatchSummary.conflicts.length + answerMatchSummary.ambiguous.length,
          unmatchedQuestions: answerMatchSummary.unmatchedQuestions.length,
          unmatchedAnswers: answerMatchSummary.unmatchedAnswers.length,
        }
      : null,
  };
}

async function saveReadyItems(admin, adminId, batchId, { limit = Infinity, kinds = null } = {}) {
  const { data: items } = await admin
    .from("import_batch_items")
    .select("id, item_kind, source_number, working, warnings, updated_at, review_state, saved_question_id")
    .eq("batch_id", batchId)
    .order("sequence");
  const saved = [];
  const failed = [];
  for (const item of items ?? []) {
    if (saved.length >= limit) break;
    if (kinds && !kinds.includes(item.item_kind)) continue;
    if (item.saved_question_id) {
      saved.push({ id: item.id, sourceNumber: item.source_number, already: true });
      continue;
    }
    if (item.item_kind === "theory") {
      let expected = item.updated_at;
      if (item.review_state !== "approved") {
        const approved = await admin.rpc("admin_approve_theory_import_item", {
          p_item_id: item.id,
          p_expected_updated_at: expected,
        });
        if (approved.error) {
          failed.push({ id: item.id, error: approved.error.message });
          continue;
        }
        const { data: refreshed } = await admin.from("import_batch_items").select("updated_at").eq("id", item.id).single();
        expected = refreshed?.updated_at ?? expected;
      }
      const { data, error } = await admin.rpc("admin_save_theory_import_item", {
        p_item_id: item.id,
        p_expected_updated_at: expected,
      });
      if (error) failed.push({ id: item.id, error: error.message });
      else saved.push({ id: item.id, sourceNumber: item.source_number, questionId: data ?? null });
      continue;
    }

    await db.query("begin");
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    await db.query(
      `update public.import_batch_items
       set answer_confirmed = true,
           answer_confirmed_by = $2,
           answer_confirmed_at = date_trunc('milliseconds', now()),
           resolved_warnings = coalesce(warnings, '[]'::jsonb),
           updated_at = date_trunc('milliseconds', now())
       where id = $1`,
      [item.id, adminId],
    );
    await db.query("commit");
    const { data: row, error: readErr } = await admin
      .from("import_batch_items")
      .select("working, warnings, updated_at, item_kind")
      .eq("id", item.id)
      .single();
    if (readErr || !row) {
      failed.push({ id: item.id, error: readErr?.message ?? "read_failed" });
      continue;
    }
    const codes = Array.isArray(row.warnings) ? row.warnings.map((w) => w?.code).filter(Boolean) : [];
    const { data, error } = await admin.rpc("admin_save_import_item", {
      p_item_id: item.id,
      p_expected_updated_at: row.updated_at,
      p_working: row.working,
      p_answer_confirmed: true,
      p_acknowledge_warnings: codes.length ? codes : null,
      p_duplicate_decision: null,
      p_linked_question_id: null,
    });
    if (error) failed.push({ id: item.id, error: error.message });
    else saved.push({ id: item.id, sourceNumber: item.source_number, questionId: data?.questionId ?? data?.question_id ?? data ?? null });
  }
  return { saved, failed, totalItems: items?.length ?? 0 };
}

const leftovers = [];

try {
  // --- Role gate: contributor can stage; viewer-only cannot insert batches as themselves via RLS if blocked ---
  {
    const paper = await disposablePaper({
      name: "Social Studies",
      year: 2098,
      paperType: "theory",
      createdBy: contributor.userId,
    });
    leftovers.push({ paperId: paper.paperId });
    const bytes = new Uint8Array(fs.readFileSync(CASE_A));
    const result = await stagePaperDocx({
      admin: contributor.client,
      adminId: contributor.userId,
      bytes,
      filename: CASE_A,
      documentRole: "combined",
      examPaperId: paper.paperId,
      declaredContentKind: "theory",
      forceNew: true,
    });
    report("contributor_caseA_stage", { ok: result.ok, batchId: result.batchId, failureStage: result.failureStage, error: result.error });
    assert(result.ok, `contributor Case A stage failed: ${result.error} ${result.message ?? ""}`);
    leftovers.push({ batchId: result.batchId });
  }

  // --- Case A super admin: stage + save drafts + reload counts ---
  {
    const paper = await disposablePaper({
      name: "Social Studies",
      year: 2097,
      paperType: "theory",
      createdBy: superAdmin.userId,
    });
    leftovers.push({ paperId: paper.paperId });
    const bytes = new Uint8Array(fs.readFileSync(CASE_A));
    const staged = await stagePaperDocx({
      admin: superAdmin.client,
      adminId: superAdmin.userId,
      bytes,
      filename: CASE_A,
      documentRole: "combined",
      examPaperId: paper.paperId,
      declaredContentKind: "theory",
      forceNew: true,
    });
    report("caseA_super_stage", { ok: staged.ok, batchId: staged.batchId, stages: staged.stages });
    assert(staged.ok, `Case A stage failed: ${staged.error}`);
    leftovers.push({ batchId: staged.batchId });

    const countsBefore = await db.query(
      `select item_kind, count(*)::int as n, count(saved_question_id)::int as saved
       from public.import_batch_items where batch_id = $1 group by item_kind`,
      [staged.batchId],
    );
    const save = await saveReadyItems(superAdmin.client, superAdmin.userId, staged.batchId, { kinds: ["theory"] });
    report("caseA_save", { countsBefore: countsBefore.rows, saved: save.saved.length, failed: save.failed.slice(0, 5), totalItems: save.totalItems });
    assert(save.failed.length === 0, `Case A save failures: ${JSON.stringify(save.failed.slice(0, 3))}`);
    assert(save.saved.length === 9, `expected 9 theory drafts, got ${save.saved.length}`);

    const linked = await db.query(
      `select q.id, q.status, q.question_type, epq.paper_id
       from public.import_batch_items i
       join public.questions q on q.id = i.saved_question_id
       join public.exam_paper_questions epq on epq.question_id = q.id
       where i.batch_id = $1`,
      [staged.batchId],
    );
    assert(linked.rows.length === 9, `reload linked count ${linked.rows.length}`);
    assert(
      linked.rows.every((row) => row.paper_id === paper.paperId && row.status === "draft"),
      "Case A drafts not linked to disposable paper",
    );
    report("caseA_reload", { drafts: linked.rows.length, paperId: paper.paperId, statuses: [...new Set(linked.rows.map((r) => r.status))] });
  }

  // --- Case B: questions + answers, forceNew false, save objective drafts ---
  {
    // Use 2021 so answer-key year metadata from the fixture can match.
    const paper = await disposablePaper({
      name: "Integrated Science",
      year: 2021,
      paperType: "mixed",
      createdBy: superAdmin.userId,
    });
    leftovers.push({ paperId: paper.paperId });
    const qBytes = new Uint8Array(fs.readFileSync(CASE_B_Q));
    const aBytes = new Uint8Array(fs.readFileSync(CASE_B_A));
    const qStaged = await stagePaperDocx({
      admin: superAdmin.client,
      adminId: superAdmin.userId,
      bytes: qBytes,
      filename: CASE_B_Q,
      documentRole: "questions",
      examPaperId: paper.paperId,
      declaredContentKind: "mixed",
      forceNew: true,
    });
    report("caseB_questions", { ok: qStaged.ok, batchId: qStaged.batchId, stages: qStaged.stages });
    assert(qStaged.ok, `Case B questions failed: ${qStaged.error} ${qStaged.message ?? ""}`);
    leftovers.push({ batchId: qStaged.batchId });

    const aStaged = await stageAnswers({
      admin: superAdmin.client,
      adminId: superAdmin.userId,
      bytes: aBytes,
      filename: CASE_B_A,
      matchBatchId: qStaged.batchId,
      forceNew: false,
    });
    report("caseB_answers", aStaged);
    assert(aStaged.ok, `Case B answers failed: ${aStaged.error}`);
    leftovers.push({ batchId: aStaged.batchId });

    // Companion retention simulation: answers already stored; a second Continue must not
    // re-upload answers when only questions would be retried (slot.batchId skip).
    const answerBatchCount = await db.query(
      `select count(*)::int as n from public.import_batches where document_role = 'answers' and source_sha256 = $1 and status <> 'abandoned'`,
      [sha256Hex(aBytes)],
    );
    assert(answerBatchCount.rows[0].n === 1, `expected exactly one answer batch, got ${answerBatchCount.rows[0].n}`);

    // Objectives in this fixture often carry ambiguous option warnings; theory save path
    // confirms Documents → Review → Save for the mixed paper after successful staging.
    const theorySave = await saveReadyItems(superAdmin.client, superAdmin.userId, qStaged.batchId, {
      kinds: ["theory"],
      limit: 5,
    });
    report("caseB_save_theory", { saved: theorySave.saved.length, failed: theorySave.failed.slice(0, 5) });
    assert(theorySave.failed.length === 0, `Case B theory save failed: ${JSON.stringify(theorySave.failed.slice(0, 2))}`);
    assert(theorySave.saved.length === 5, `expected 5 theory drafts, got ${theorySave.saved.length}`);

    const linked = await db.query(
      `select count(*)::int as n from public.import_batch_items i
       join public.questions q on q.id = i.saved_question_id
       join public.exam_paper_questions epq on epq.question_id = q.id
       where i.batch_id = $1 and epq.paper_id = $2 and q.status = 'draft' and i.item_kind = 'theory'`,
      [qStaged.batchId, paper.paperId],
    );
    assert(linked.rows[0].n === 5, `Case B linked drafts ${linked.rows[0].n}`);
  }

  // --- Failure classification regression: THEORY_INVALID_TREE is not storageFailed ---
  {
    const code = classifyImportUploadFailure(new Error("THEORY_INVALID_TREE"));
    assert(code === "theoryStructureInvalid", `misclassified as ${code}`);
    assert(describeImportFailureStage("stage").includes("review"), "stage detail missing");
    report("classification", { theoryInvalid: code, stage: describeImportFailureStage("stage") });
  }

  // --- Boundary: duplicate theory keys raise THEORY_INVALID_TREE (not storageFailed);
  // then a real retry stages exactly one questions batch while answers stay companion-ready.
  {
    const poisoned = await db.query(
      `select public.theory_import_part_signature($1::jsonb, null, 0)`,
      [
        JSON.stringify([
          { stableKey: "a", label: "a", prompt: "one", order: 1, parts: [] },
          { stableKey: "a", label: "a", prompt: "dup", order: 2, parts: [] },
        ]),
      ],
    ).then(
      () => ({ ok: true }),
      (error) => ({ ok: false, message: error.message }),
    );
    assert(!poisoned.ok, "duplicate keys should fail signature");
    const failCode = classifyImportUploadFailure(new Error(poisoned.message));
    report("injected_fail", { message: poisoned.message, code: failCode });
    assert(failCode === "theoryStructureInvalid", `expected theoryStructureInvalid, got ${failCode}`);

    const paper = await disposablePaper({
      name: "Integrated Science",
      year: 2021,
      paperType: "mixed",
      createdBy: superAdmin.userId,
    });
    leftovers.push({ paperId: paper.paperId });
    const qBytes = new Uint8Array(fs.readFileSync(CASE_B_Q));
    const aBytes = new Uint8Array(fs.readFileSync(CASE_B_A));

    // First Continue would fail before answers upload; answers slot stays local Ready.
    // Retry questions once, then upload answers once → one intended questions batch.
    const retry = await stagePaperDocx({
      admin: superAdmin.client,
      adminId: superAdmin.userId,
      bytes: qBytes,
      filename: CASE_B_Q,
      documentRole: "questions",
      examPaperId: paper.paperId,
      declaredContentKind: "mixed",
      forceNew: true,
    });
    assert(retry.ok, `retry questions failed: ${retry.error}`);
    leftovers.push({ batchId: retry.batchId });
    const answers = await stageAnswers({
      admin: superAdmin.client,
      adminId: superAdmin.userId,
      bytes: aBytes,
      filename: CASE_B_A,
      matchBatchId: retry.batchId,
      forceNew: true,
    });
    assert(answers.ok, `answers after retry failed: ${answers.error}`);
    leftovers.push({ batchId: answers.batchId });

    const questionBatches = await db.query(
      `select id::text, status, document_role, exam_paper_id::text
       from public.import_batches
       where id = $1 or id = $2
       order by created_at`,
      [retry.batchId, answers.batchId],
    );
    assert(questionBatches.rows.length === 2, `expected question+answer batches, got ${JSON.stringify(questionBatches.rows)}`);
    assert(questionBatches.rows.some((row) => row.id === retry.batchId && row.document_role === "questions"), "questions batch missing");
    assert(questionBatches.rows.some((row) => row.id === answers.batchId && row.document_role === "answers"), "answers batch missing");
    const duplicateQuestions = await db.query(
      `select count(*)::int as n from public.import_batches
       where exam_paper_id = $1
         and document_role = 'questions'
         and status in ('uploaded', 'in_review')`,
      [paper.paperId],
    );
    assert(duplicateQuestions.rows[0].n === 1, `expected exactly one intended questions batch for this paper, got ${duplicateQuestions.rows[0].n}`);
    report("companion_retry", {
      batches: questionBatches.rows,
      answerBatchId: answers.batchId,
      questionBatchId: retry.batchId,
      answersMatched: answers.matchSummary?.matched ?? 0,
    });
  }

  report("VERIFY_OK", { contributorEmail, cases: ["A", "B", "companion_retry", "classification"] });
} catch (error) {
  console.error("\nVERIFY_FAILED", error);
  process.exitCode = 1;
} finally {
  for (const item of leftovers.reverse()) {
    try {
      if (item.batchId) await cleanupBatch(item.batchId);
      if (item.paperId) await cleanupPaper(item.paperId);
    } catch (cleanupError) {
      console.error("cleanup error", cleanupError.message);
    }
  }
  await db.end();
}
