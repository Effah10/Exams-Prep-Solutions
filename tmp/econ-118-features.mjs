/**
 * Follow-on local checks for Economics 118 workflow:
 * - student-facing Q1 diagram / Q2 table / Q32 graph signing
 * - answer+marks approve + reload
 * - Save-and-next helpers
 * - bank Paper filter URL helpers
 * - disposable upload delete + re-import by hash
 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { collectEpsAssetPaths } from "../src/lib/content/eps-assets.ts";
import { extractPrintedMarks, capPointsToMaximum, resolveMarksSource } from "../src/lib/content/paper-answers-review.ts";
import {
  parseExamPaperMemberFilter,
  filterExamPaperMembers,
  sanitizePaperReturnPath,
  sanitizePaperQueue,
  nextPaperQueueQuestionId,
} from "../src/lib/content/exam-paper-rules.ts";
import { parseQuestionFilters, questionFilterQuery } from "../src/lib/content/question-rules.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const workflow = JSON.parse(fs.readFileSync(path.join(root, "tmp/econ-118-workflow.json"), "utf8"));

const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const report = { ok: false, steps: [] };
const push = (step, data) => {
  report.steps.push({ step, ...(data ?? {}) });
  console.log(JSON.stringify({ step, ...(data ?? {}) }));
};

const mixedPaperId = workflow.mixedPaperId;
const cloneBatchId = workflow.cloneBatchId;
if (!mixedPaperId || !cloneBatchId) throw new Error("run econ-118-workflow.mjs first");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const qrows = (
  await db.query(
    `select epq.source_number, epq.membership_kind, q.id::text, q.question_type::text, q.question_text, q.explanation, q.model_answer, q.updated_at,
            coalesce((select jsonb_agg(jsonb_build_object('text', point_text, 'marks', marks) order by display_order)
                      from theory_marking_points tmp where tmp.question_id = q.id), '[]'::jsonb) as points
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1
       and (
         (coalesce(epq.membership_kind,'theory') = 'theory' and epq.source_number in (1,2))
         or (coalesce(epq.membership_kind,'objective') = 'objective' and epq.source_number = 32)
       )
     order by epq.source_number`,
    [mixedPaperId],
  )
).rows;

const byNum = Object.fromEntries(qrows.map((r) => [`${r.membership_kind || r.question_type}:${r.source_number}`, r]));
const q1 = byNum["theory:1"];
const q2 = byNum["theory:2"];
const q32 = byNum["objective:32"];

// Student attempt texts: prompt only (theory session asset texts)
const theoryAttemptTexts = [q1?.question_text, q2?.question_text].filter(Boolean);
const theoryPaths = collectEpsAssetPaths(...theoryAttemptTexts);
const objectivePaths = collectEpsAssetPaths(q32?.question_text ?? "", q32?.explanation ?? "");

async function signPaths(paths) {
  const urls = {};
  for (const p of paths) {
    const signed = await service.storage.from("question-imports").createSignedUrl(p, 60);
    if (!signed.error && signed.data?.signedUrl) urls[p] = signed.data.signedUrl;
  }
  return urls;
}

const q1Urls = await signPaths(theoryPaths.filter((p) => (q1?.question_text ?? "").includes(p)));
const q32Urls = await signPaths(objectivePaths);
const q2HasTable = /AGE GROUP|POPULATION DISTRIBUTION/i.test(q2?.question_text ?? "");

push("student_assets", {
  q1DiagramPaths: theoryPaths.filter((p) => (q1?.question_text ?? "").includes(p)),
  q1Signed: Object.keys(q1Urls).length > 0,
  q2TableInPrompt: q2HasTable,
  q2HasEps: /eps-asset:/.test(q2?.question_text ?? ""),
  q32GraphPaths: objectivePaths,
  q32Signed: Object.keys(q32Urls).length > 0,
});

// Answer + marks approve via RPC (content.edit owner)
const ownerId = (await db.query(`select created_by::text from import_batches where id = $1`, [cloneBatchId])).rows[0]
  .created_by;
const email = (await db.query(`select email from auth.users where id = $1`, [ownerId])).rows[0].email;
const tempPass = `Local-Feat-${randomUUID().slice(0, 8)}!`;
await service.auth.admin.updateUserById(ownerId, { password: tempPass });
const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({ email, password: tempPass });
const user = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
});

const printed = extractPrintedMarks(q1.question_text);
const proposed = capPointsToMaximum(
  [
    { text: "Identify the tax with the highest revenue", marks: 2 },
    { text: "Explain the trend from 2010 to 2015", marks: 3 },
  ],
  printed ?? 5,
);
const beforeStamp = (
  await db.query(`select to_json(updated_at)#>>'{}' as updated_at, model_answer from questions where id = $1`, [q1.id])
).rows[0];

const savePayload = {
  id: q1.id,
  question_type: "theory",
  subject_id: (
    await db.query(`select subject_id::text from questions where id = $1`, [q1.id])
  ).rows[0].subject_id,
  topic_id: (await db.query(`select topic_id::text from questions where id = $1`, [q1.id])).rows[0].topic_id,
  difficulty: null,
  year: 2025,
  source: "118-verify",
  question_text: q1.question_text,
  explanation: null,
  model_answer: "Local verify model answer for Q1 tax diagram.",
  status: "draft",
  marking_points: proposed.map((p, i) => ({ point_text: p.text, marks: p.marks, display_order: i + 1 })),
};
const approve = await user.rpc("admin_save_question", { payload: savePayload });
push("marks_approve", {
  ok: !approve.error,
  error: approve.error?.message ?? null,
  source: resolveMarksSource({
    paperMarks: 5,
    printedMarks: printed,
    points: proposed,
    staffEditedPoints: true,
  }),
});

const afterReload = (
  await db.query(
    `select model_answer,
            (select count(*)::int from theory_marking_points where question_id = $1) as points
     from questions where id = $1`,
    [q1.id],
  )
).rows[0];
push("marks_reload", {
  modelAnswerPersisted: afterReload?.model_answer === savePayload.model_answer,
  points: afterReload?.points,
});

// Save-and-next / paper filter helpers (unit-level against implemented rules)
const members = (
  await db.query(
    `select q.id as questionId, q.question_type as questionType, q.question_text as questionText,
            q.status as questionStatus, null::text as topicName, epq.source_number as sourceNumber,
            epq.source_label as sourceLabel, epq.display_order as displayOrder, epq.section,
            epq.marks, (q.model_answer is not null and length(trim(q.model_answer))>0) as hasModelAnswer,
            exists(select 1 from theory_marking_points tmp where tmp.question_id = q.id) as hasMarkingGuide
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1
     order by epq.display_order`,
    [mixedPaperId],
  )
).rows.map((r) => ({
  questionId: r.questionid,
  questionType: r.questiontype,
  questionText: r.questiontext,
  questionStatus: r.questionstatus,
  topicName: r.topicname,
  sourceNumber: r.sourcenumber,
  sourceLabel: r.sourcelabel,
  displayOrder: r.displayorder,
  section: r.section,
  marks: r.marks == null ? null : Number(r.marks),
  hasModelAnswer: r.hasmodelanswer,
  hasMarkingGuide: r.hasmarkingguide,
}));

const filterAttention = parseExamPaperMemberFilter("attention");
const emptyProblems = new Map();
const filteredTheory = filterExamPaperMembers(members, "theory", emptyProblems);
const filteredAll = filterExamPaperMembers(members, "all", emptyProblems);
const paperReturn = sanitizePaperReturnPath(
  `/admin/exam-papers/${mixedPaperId}?tab=questions&memberFilter=theory`,
  mixedPaperId,
);
const queue = sanitizePaperQueue(filteredTheory.map((m) => m.questionId).join(","));
const firstId = filteredTheory[0]?.questionId ?? "";
const nextAfterFirst = firstId ? nextPaperQueueQuestionId(queue, firstId) : null;
push("save_and_next", {
  theoryCount: filteredTheory.length,
  allCount: filteredAll.length,
  paperReturnOk: Boolean(paperReturn),
  queueLen: queue.split(",").filter(Boolean).length,
  nextAfterFirst,
  filterAttention,
});

const subjectId = (await db.query(`select subject_id::text from exam_papers where id = $1`, [mixedPaperId])).rows[0]
  .subject_id;
const bankFilters = parseQuestionFilters({
  subject: subjectId,
  paper: mixedPaperId,
  q: "",
  type: "",
});
const bankQuery = questionFilterQuery(bankFilters);
push("bank_paper_filter", {
  examPaperId: bankFilters.examPaperId,
  typeUnset: bankFilters.type === "" || bankFilters.type == null,
  queryHasPaper: bankQuery.includes(`paper=${mixedPaperId}`),
  instantNavShape: `/admin/questions?${bankQuery}`,
});

// Disposable upload: create tiny batch, abandon (delete upload), confirm same hash can create fresh
const disposableId = randomUUID();
const disposableSha = createHash("sha256").update(`disposable-118-${disposableId}`).digest("hex");
const disposableBytes = Buffer.from("PK\x03\x04disposable-docx-stub-for-hash-only");
const disposablePath = `${disposableId}/disposable.docx`;
await service.storage.from("question-imports").upload(disposablePath, disposableBytes, {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);
await db.query(
  `insert into import_batches (id, created_by, status, source_filename, storage_path, source_sha256, source_bytes, format, summary)
   values ($1,$2,'in_review',$3,$4,$5,$6,'docx-1','{}'::jsonb)`,
  [disposableId, ownerId, "disposable.docx", disposablePath, disposableSha, disposableBytes.byteLength],
);
await db.query("commit");

const openBefore = await db.query(
  `select id::text from import_batches where created_by = $1 and source_sha256 = $2 and status <> 'abandoned'`,
  [ownerId, disposableSha],
);
const remove = await user.rpc("admin_remove_import_batch", {
  p_batch_id: disposableId,
  p_delete_drafts: false,
});
push("delete_upload", {
  openBefore: openBefore.rows.length,
  removeOk: !remove.error,
  removeError: remove.error?.message ?? null,
});

const abandoned = await db.query(`select status, storage_path from import_batches where id = $1`, [disposableId]);
const openAfter = await db.query(
  `select id::text from import_batches where created_by = $1 and source_sha256 = $2 and status <> 'abandoned'`,
  [ownerId, disposableSha],
);

// Fresh import with same hash should be allowed (unique index excludes abandoned)
const freshId = randomUUID();
const freshPath = `${freshId}/disposable.docx`;
await service.storage.from("question-imports").upload(freshPath, disposableBytes, {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});
let freshOk = false;
let freshError = null;
try {
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);
  await db.query(
    `insert into import_batches (id, created_by, status, source_filename, storage_path, source_sha256, source_bytes, format, summary)
     values ($1,$2,'uploaded',$3,$4,$5,$6,'docx-1','{}'::jsonb)`,
    [freshId, ownerId, "disposable.docx", freshPath, disposableSha, disposableBytes.byteLength],
  );
  await db.query("commit");
  freshOk = true;
} catch (error) {
  await db.query("rollback").catch(() => {});
  freshError = String(error.message || error);
}
push("reimport_same_hash", {
  abandonedStatus: abandoned.rows[0]?.status,
  storageCleared: abandoned.rows[0]?.storage_path == null,
  openAfter: openAfter.rows.length,
  freshOk,
  freshError,
  freshId: freshOk ? freshId : null,
});

// Preserve bank questions from original Economics batch during delete-upload of disposable (no bank rows)
const bankStill = await db.query(
  `select count(*)::int as n from questions q
   join import_batch_items i on i.saved_question_id = q.id
   where i.batch_id = $1`,
  [cloneBatchId],
);
push("bank_preserved_on_clone", bankStill.rows[0]);

report.ok =
  report.steps.find((s) => s.step === "student_assets")?.q1Signed &&
  report.steps.find((s) => s.step === "student_assets")?.q2TableInPrompt &&
  report.steps.find((s) => s.step === "student_assets")?.q32Signed &&
  report.steps.find((s) => s.step === "marks_reload")?.modelAnswerPersisted &&
  report.steps.find((s) => s.step === "marks_reload")?.points >= 2 &&
  report.steps.find((s) => s.step === "save_and_next")?.queueLen === 8 &&
  report.steps.find((s) => s.step === "bank_paper_filter")?.queryHasPaper &&
  report.steps.find((s) => s.step === "reimport_same_hash")?.freshOk &&
  report.steps.find((s) => s.step === "delete_upload")?.removeOk;

fs.writeFileSync(path.join(root, "tmp/econ-118-features.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.ok, summary: report.steps }, null, 2));
await db.end();
process.exit(report.ok ? 0 : 2);
