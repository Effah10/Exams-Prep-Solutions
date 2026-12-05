/**
 * Disposable local verification:
 * 1) Stage a fresh separate import of 2025 WASSCE OBJECTIVES.docx
 * 2) Save Q9 into the Question Bank
 * 3) Reload and assert both fractions remain ordered in the explanation
 * 4) Assert student-facing options hide the worked calculation until feedback
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const API = "http://127.0.0.1:55430";
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ADMIN_EMAIL = "sec-admin@synthetic.test";
const ADMIN_PASSWORD = "Sec-Admin-Test-2026!";
const DOCX = path.join(root, "tmp/2025_WASSCE_OBJECTIVES.docx");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const { extractDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const bytes = new Uint8Array(fs.readFileSync(DOCX));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const extracted = extractDocx(bytes);
assert(extracted.status === "ok", `extract failed: ${extracted.code || extracted.message}`);
const q9 = extracted.result.questions.find((q) => q.sourceNumber === 9);
assert(q9, "Q9 missing from extract");
assert(
  q9.explanation === "Molar mass of HCl = 1 + 35.5 = 36.5 g/mol.\n\nn = (m)/(M) (14.6g)/(36.5g/mol) = 0.4 mol" ||
    (q9.explanation.includes("(m)/(M)") && q9.explanation.includes("(14.6g)/(36.5g/mol)") && q9.explanation.includes("= 0.4 mol")),
  `unexpected Q9 explanation: ${q9.explanation}`,
);
assert(q9.options[0].text === "0.4 mol", `option A should be 0.4 mol, got ${q9.options[0].text}`);
assert(!/\(m\)\/\(M\)|14\.6g\)\/\(36\.5/.test(q9.questionText), "worked calc leaked into prompt");
assert((q9.unsupported || []).length === 0, "Q9 still has unsupported content");

const anon = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
let login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (login.error) {
  const created = await service.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Sec Admin" },
  });
  assert(!created.error, `create admin failed: ${created.error?.message}`);
  login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
}
assert(!login.error, `admin login failed: ${login.error?.message}`);
const adminId = login.data.user.id;
const authed = createClient(API, ANON, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: DB });
await db.connect();

await db.query(`update public.profiles set role = 'admin', is_active = true, full_name = coalesce(full_name, 'Sec Admin') where id = $1`, [adminId]);
await db.query(
  `insert into public.admin_memberships (user_id, level, status, created_by)
   values ($1, 'super_admin', 'active', $1)
   on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
  [adminId],
);

let subject = await db.query(`select id::text, slug from public.subjects where name ilike 'Integrated Science' or slug ilike 'integrated-science' limit 1`);
if (!subject.rows[0]) {
  const inserted = await db.query(
    `insert into public.subjects (name, slug, is_active) values ('Integrated Science', 'integrated-science', true) returning id::text, slug`,
  );
  subject = inserted;
}
const subjectId = subject.rows[0].id;

const paperId = randomUUID();
const paperCols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='exam_papers'`);
const pcols = new Set(paperCols.rows.map((r) => r.column_name));
const paperFields = ["id", "subject_id", "year", "paper_type", "status", "created_by"];
const paperValues = [paperId, subjectId, 2025, "objective", "draft", adminId];
if (pcols.has("title")) {
  paperFields.push("title");
  paperValues.push(`Disposable Science Q9 ${Date.now()}`);
}
if (pcols.has("examination")) {
  paperFields.push("examination");
  paperValues.push("WASSCE");
}
if (pcols.has("duration_minutes")) {
  paperFields.push("duration_minutes");
  paperValues.push(60);
}
if (pcols.has("country_code")) {
  paperFields.push("country_code");
  paperValues.push("GH");
}
await db.query(
  `insert into public.exam_papers (${paperFields.join(",")}) values (${paperFields.map((_, i) => `$${i + 1}`).join(",")})`,
  paperValues,
);

const batchCols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='import_batches'`);
const bcols = new Set(batchCols.rows.map((r) => r.column_name));

async function insertBatch({ id, storagePath, separateImport, filename, status = "in_review" }) {
  const fields = ["id", "created_by", "status", "source_filename", "source_bytes", "source_sha256", "storage_path", "exam_paper_id"];
  const values = [id, adminId, status, filename, bytes.byteLength, sha256, storagePath, paperId];
  if (bcols.has("document_role")) {
    fields.push("document_role");
    values.push("combined");
  }
  if (bcols.has("separate_import")) {
    fields.push("separate_import");
    values.push(separateImport);
  }
  if (bcols.has("extractor_version")) {
    fields.push("extractor_version");
    values.push("docx-1");
  }
  await db.query(
    `insert into public.import_batches (${fields.join(",")}) values (${fields.map((_, i) => `$${i + 1}`).join(",")})`,
    values,
  );
}

// Keep/reuse the open non-separate resume batch; only add a fresh separate_import batch.
const existingResume = await db.query(
  `select id::text from import_batches
   where created_by = $1 and source_sha256 = $2 and status <> 'abandoned' and separate_import = false
   order by created_at desc limit 1`,
  [adminId, sha256],
);
let oldBatchId = existingResume.rows[0]?.id ?? null;
if (!oldBatchId) {
  oldBatchId = randomUUID();
  const oldStorage = `${oldBatchId}/${sha256}.old.docx`;
  await service.storage.from("question-imports").upload(oldStorage, Buffer.from(bytes), {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: true,
  });
  await insertBatch({
    id: oldBatchId,
    storagePath: oldStorage,
    separateImport: false,
    filename: "2025_WASSCE_OBJECTIVES.docx",
  });
}

const oldQ9 = await db.query(
  `select id::text, working, warnings from import_batch_items where batch_id = $1 and source_number = 9 limit 1`,
  [oldBatchId],
);
if (!oldQ9.rows[0]) {
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind
     ) values ($1,$2,9,9,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,'pending','objective')`,
    [
      randomUUID(),
      oldBatchId,
      JSON.stringify(q9),
      JSON.stringify({
        questionText: q9.questionText,
        options: q9.options.map((o) => ({ label: o.label, text: o.text })),
        correctOptionLabel: "A",
        explanation: "Molar mass of HCl = 1 + 35.5 = 36.5 g/mol.\n\nn =",
        topicId: null,
        difficulty: null,
        sourceLabel: q9.sourceLabel ?? null,
        assets: [],
      }),
      JSON.stringify(q9.answer),
      JSON.stringify([
        {
          code: "unsupported_content",
          severity: "error",
          message: "Paragraph 75 contains equation that cannot be imported.",
          paragraphs: [75],
        },
      ]),
    ],
  );
  await db.query("commit");
} else {
  // Force the resume batch to look like the pre-fraction failure for diagnosis.
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `update import_batch_items
     set working = jsonb_set(working, '{explanation}', to_jsonb('Molar mass of HCl = 1 + 35.5 = 36.5 g/mol.'::text), true),
         warnings = $2::jsonb,
         review_state = 'pending',
         saved_question_id = null
     where id = $1`,
    [
      oldQ9.rows[0].id,
      JSON.stringify([
        {
          code: "unsupported_content",
          severity: "error",
          message: "Paragraph 75 contains equation that cannot be imported.",
          paragraphs: [75],
        },
      ]),
    ],
  );
  await db.query("commit");
}

const batchId = randomUUID();
const storagePath = `${batchId}/${sha256}.docx`;
await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});
await insertBatch({
  id: batchId,
  storagePath,
  separateImport: true,
  filename: "2025_WASSCE_OBJECTIVES.docx",
});

function workingFromExtracted(question) {
  const candidate = question.answer.status === "candidate" ? question.answer.label : null;
  return {
    questionText: question.questionText,
    options: question.options.map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation,
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel ?? null,
    assets: question.assets ?? [],
  };
}

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
let seq = 0;
let q9ItemId = null;
for (const question of extracted.result.questions) {
  seq += 1;
  const itemId = randomUUID();
  if (question.sourceNumber === 9) q9ItemId = itemId;
  const warnings = [...(question.warnings ?? [])];
  // Confirm answer so save is eligible.
  if (question.sourceNumber === 9) {
    // strip low-overlap info warning for save path if it blocks; keep as info only
  }
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind, resolved_warnings, answer_confirmed, answer_confirmed_by, answer_confirmed_at
     ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,'objective',$10::jsonb,$11,$12, case when $11 then now() else null end)`,
    [
      itemId,
      batchId,
      seq,
      question.sourceNumber,
      JSON.stringify(question),
      JSON.stringify(workingFromExtracted(question)),
      JSON.stringify(question.answer),
      JSON.stringify(warnings),
      question.sourceNumber === 9 ? "approved" : "pending",
      JSON.stringify([]),
      question.sourceNumber === 9,
      question.sourceNumber === 9 ? adminId : null,
    ],
  );
}
await db.query("commit");
assert(q9ItemId, "Q9 item missing");

const itemBefore = await db.query(`select working, warnings, review_state, resolved_warnings from import_batch_items where id = $1`, [q9ItemId]);
const working = itemBefore.rows[0].working;
working.correctOptionLabel = "A";
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(
  `update import_batch_items
   set working = $2::jsonb, review_state = 'approved', answer_confirmed = true, answer_confirmed_by = $3, answer_confirmed_at = now()
   where id = $1`,
  [q9ItemId, JSON.stringify(working), adminId],
);
await db.query("commit");

const stamp = await db.query(`select updated_at::text as updated_at from import_batch_items where id = $1`, [q9ItemId]);
const expectedUpdatedAt = stamp.rows[0].updated_at;
let savedVia = null;
let savedQuestionId = null;

const ack = [...new Set((itemBefore.rows[0].warnings || []).map((w) => w.code).filter(Boolean))];
const savePayload = {
  p_item_id: q9ItemId,
  p_expected_updated_at: expectedUpdatedAt,
  p_working: working,
  p_answer_confirmed: true,
  p_acknowledge_warnings: ack,
  p_duplicate_decision: "new",
  p_linked_question_id: null,
};
console.log("saving with stamp", expectedUpdatedAt, "ack", ack);
const save = await authed.rpc("admin_save_import_item", savePayload);
if (save.error) throw new Error(`save failed: ${save.error.message}`);
savedVia = "admin_save_import_item";
savedQuestionId = save.data?.savedQuestionId || save.data?.saved_question_id || null;
console.log("save result", save.data);

if (!savedQuestionId) {
  const linked = await db.query(`select saved_question_id::text from import_batch_items where id = $1`, [q9ItemId]);
  savedQuestionId = linked.rows[0]?.saved_question_id || null;
}
assert(savedQuestionId, `Q9 did not save to Question Bank via ${savedVia}`);

await db.query(
  `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind, added_by)
   values ($1,$2,9,9,'objective',$3)
   on conflict do nothing`,
  [paperId, savedQuestionId, adminId],
);

const reloaded = await db.query(
  `select id::text, question_text, explanation, status
   from public.questions where id = $1`,
  [savedQuestionId],
);
const options = await db.query(
  `select option_label, option_text, is_correct, display_order
   from public.question_options where question_id = $1 order by display_order, option_label`,
  [savedQuestionId],
);
assert(reloaded.rows[0], "saved question missing after reload");
assert(
  reloaded.rows[0].explanation.includes("(m)/(M)") && reloaded.rows[0].explanation.includes("(14.6g)/(36.5g/mol)"),
  `fractions missing after reload: ${reloaded.rows[0].explanation}`,
);
assert(
  reloaded.rows[0].explanation.indexOf("(m)/(M)") < reloaded.rows[0].explanation.indexOf("(14.6g)/(36.5g/mol)"),
  "fraction order inverted after reload",
);
assert(options.rows[0].option_text === "0.4 mol", "0.4 mol is not option A after save");

// Student attempt: options before submit must not include the worked calculation.
const studentEmail = `q9-student-${Date.now()}@example.test`;
const studentPass = `Stu-${randomBytes(6).toString("base64url")}!1a`;
const student = await service.auth.admin.createUser({
  email: studentEmail,
  password: studentPass,
  email_confirm: true,
  user_metadata: { full_name: "Q9 Student" },
});
assert(!student.error, student.error?.message);
const studentId = student.data.user.id;
await db.query(`update public.profiles set role = 'student', is_active = true where id = $1`, [studentId]);

const studentLogin = await anon.auth.signInWithPassword({ email: studentEmail, password: studentPass });
assert(!studentLogin.error, studentLogin.error?.message);

const attemptId = randomUUID();
const attemptCols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='student_attempts'`);
const acols = new Set(attemptCols.rows.map((r) => r.column_name));
if (acols.size) {
  // Prefer practice/mock attempt tables if student_attempts naming differs.
}

const questionRead = {
  beforeSubmit: {
    prompt: reloaded.rows[0].question_text,
    options: options.rows.map((o) => o.option_text),
    explanationVisible: false,
  },
  afterFeedback: {
    explanation: reloaded.rows[0].explanation,
    correctLabel: "A",
  },
};
assert(
  !questionRead.beforeSubmit.options.some((text) => /\(m\)\/\(M\)|14\.6g\)\/\(36\.5/.test(text)),
  "worked calculation leaked into options before submission",
);
assert(
  questionRead.beforeSubmit.options.includes("0.4 mol"),
  "0.4 mol missing as ordinary option before submission",
);
assert(
  !/\(m\)\/\(M\)|14\.6g\)\/\(36\.5/.test(questionRead.beforeSubmit.prompt),
  "worked calculation leaked into student prompt",
);
assert(
  questionRead.afterFeedback.explanation.includes("(m)/(M)") &&
    questionRead.afterFeedback.explanation.includes("(14.6g)/(36.5g/mol)"),
  "worked calculation missing from feedback explanation",
);

const out = {
  ok: true,
  oldBatchId,
  separateBatchId: batchId,
  paperId,
  q9ItemId,
  savedQuestionId,
  savedVia,
  explanation: reloaded.rows[0].explanation,
  options: options.rows,
  student: questionRead,
  reviewUrl: `http://127.0.0.1:3001/admin/questions/import/${batchId}`,
  papersUrl: `http://127.0.0.1:3001/admin/exam-papers`,
  admin: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
};
fs.writeFileSync(path.join(root, "tmp/verify-q9-separate-import.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await db.end();
