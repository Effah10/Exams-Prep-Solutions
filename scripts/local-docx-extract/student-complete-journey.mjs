/**
 * Complete local student journey for the imported WASSCE paper + Mock:
 * start → answer → submit → score/explanations; refresh/resume; no import leakage.
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const meta = JSON.parse(fs.readFileSync(path.join(root, "tmp/redesign-screenshots/wassce-2025-batch.json"), "utf8"));
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const report = { steps: [] };
function note(step, data) {
  report.steps.push({ step, ...data });
  console.error(JSON.stringify({ step, ...data }));
}

const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

// Mark paper as partial of original 50 with Q3/Q9 excluded (unsupported diagrams/equations).
const excluded = (
  await db.query(
    `select source_number::int as n,
            coalesce(working->>'questionText', extracted->>'questionText') as text
     from public.import_batch_items
     where batch_id = $1 and review_state = 'excluded'
     order by source_number`,
    [meta.batchId],
  )
).rows;
assert(excluded.length === 2 && excluded[0].n === 3 && excluded[1].n === 9, `expected excluded Q3+Q9, got ${JSON.stringify(excluded.map((r) => r.n))}`);

const partialSummary = {
  paperCompleteness: "partial",
  originalSourceTotal: 50,
  publishedQuestionCount: 48,
  excludedSourceNumbers: [3, 9],
  excludedReason: "unsupported_content",
  staffRestoreHint:
    "Before publishing the complete paper, restore Q3 and Q9 by replacing unsupported diagrams/equations with supported image/equation assets (or redraw as text-safe figures), clear the unsupported_content warning, re-confirm answers, save to the bank, link to the paper, then republish with expected_question_count=50.",
};

await db.query(
  `update public.import_batches
   set summary = coalesce(summary, '{}'::jsonb) || $2::jsonb,
       updated_at = now()
   where id = $1`,
  [meta.batchId, JSON.stringify(partialSummary)],
);
// Student access requires expected_question_count to match linked published questions (48).
// Original source total (50) and excluded Q3/Q9 live in import summary + title/instructions.
await db.query(
  `update public.exam_papers
   set expected_question_count = 48,
       title = 'WASSCE Integrated Science 2025 Objectives (partial — 48 of 50)',
       instructions = case
         when coalesce(instructions, '') ilike '%partial paper%' then instructions
         else coalesce(instructions, '') ||
           E'\n\nPARTIAL PAPER: 48 of 50 source questions published. Source Q3 and Q9 excluded for unsupported diagrams/equations. Restore those assets, re-save, link, set expected_question_count=50, then republish the complete paper.'
       end,
       updated_at = now()
   where id = $1`,
  [meta.paperId],
);
note("partial_paper_marked", {
  expected_question_count: 48,
  originalSourceTotal: 50,
  published: 48,
  excluded: excluded.map((r) => r.n),
});

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
});
assert(!login.error, login.error?.message);
const student = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
const subjectId = (await db.query(`select subject_id::text as id from public.exam_papers where id = $1`, [meta.paperId]))
  .rows[0].id;

// Leakage checks
const { data: leakItems, error: leakErr } = await student.from("import_batch_items").select("id").eq("batch_id", meta.batchId).limit(1);
const { data: draftQs } = await student.from("questions").select("id, status").eq("status", "draft").limit(3);
note("leakage", {
  importItems: leakItems?.length ?? 0,
  importError: leakErr?.code || leakErr?.message || null,
  draftRows: draftQs?.length ?? 0,
});
assert((leakItems?.length ?? 0) === 0, "student must not see import_batch_items");
assert((draftQs?.length ?? 0) === 0, "student must not see draft questions");

// --- Past paper journey
const startReq = randomUUID();
const { data: start, error: startErr } = await student.rpc("student_start_past_paper", {
  p_paper_id: meta.paperId,
  p_client_request_id: startReq,
});
assert(!startErr, `past paper start failed: ${startErr?.message}`);
const attemptId = start.attemptId || start.id;
const questions = start.questions;
assert(Array.isArray(questions) && questions.length === 48, `expected 48 questions, got ${questions?.length}`);
assert(!JSON.stringify(start).includes("import_batch"), "start must not leak import batch data");
note("past_paper_start", { attemptId, questionCount: questions.length });

// Answer all correctly using admin-side keys, then submit.
const keys = (
  await db.query(
    `select aq.id as attempt_question_id, qo.id as correct_option_id
     from public.attempt_questions aq
     join public.question_options qo on qo.question_id = aq.question_id and qo.is_correct = true
     where aq.attempt_id = $1
     order by aq.display_order`,
    [attemptId],
  )
).rows;
assert(keys.length === 48, `expected 48 answer keys, got ${keys.length}`);

let revision = 1;
for (const row of keys) {
  const { error } = await student.rpc("student_learning_save_answer", {
    p_attempt_id: attemptId,
    p_attempt_question_id: row.attempt_question_id,
    p_selected_option_id: row.correct_option_id,
    p_selection_revision: revision,
  });
  assert(!error, `save failed: ${error?.message}`);
  revision += 1;
}
note("past_paper_answered", { answered: keys.length });

// Resume before submit
const { data: resume, error: resumeErr } = await student.rpc("student_open_learning_attempt", {
  p_attempt_id: attemptId,
});
assert(!resumeErr, `resume failed: ${resumeErr?.message}`);
const resumeQs = resume.questions || resume.session?.questions || [];
const selected = resumeQs.filter((q) => q.selection?.optionId).length;
note("past_paper_resume", { selected, status: resume.status || resume.attemptStatus || resume.session?.status });
assert(selected === 48, `resume should keep 48 selections, got ${selected}`);

const { data: submitted, error: submitErr } = await student.rpc("student_learning_submit", {
  p_attempt_id: attemptId,
});
assert(!submitErr, `submit failed: ${submitErr?.message}`);
const score =
  submitted.objectiveScore ??
  submitted.score ??
  submitted.summary?.score ??
  submitted.marksAwarded ??
  submitted.totalMarksAwarded ??
  submitted.result?.score ??
  submitted.counts?.correct;
const max =
  submitted.maximumScore ??
  submitted.maxScore ??
  submitted.summary?.maxScore ??
  submitted.maxMarks ??
  submitted.totalMarks ??
  submitted.result?.maxScore ??
  submitted.counts?.total ??
  48;
const review = submitted.review || submitted.questions || [];
const withExpl = review.filter((q) => q.feedback?.explanation || q.explanation).length;
note("past_paper_submit", {
  score,
  max,
  reviewCount: Array.isArray(review) ? review.length : null,
  explanations: withExpl,
  submittedAt: submitted.submittedAt || submitted.completedAt || null,
  keys: submitted && typeof submitted === "object" ? Object.keys(submitted) : null,
});
assert(Number(score) === 48 || Number(score) === Number(max), `expected full score, got ${score}/${max}`);

// --- Mock with mixed difficulty (valid UI default; null was the probe bug)
const mockReq = randomUUID();
const { data: mockStart, error: mockErr } = await student.rpc("student_start_mock", {
  p_subject_id: subjectId,
  p_question_count: 5,
  p_difficulty: "mixed",
  p_feedback_mode: "end",
  p_untimed: true,
  p_duration_minutes: null,
  p_client_request_id: mockReq,
  p_question_type: "objective",
  p_timing_mode: "untimed",
});
assert(!mockErr, `mock start failed: ${mockErr?.message}`);
assert(mockStart?.ok !== false, `mock refused: ${JSON.stringify(mockStart)}`);
const mockSession = mockStart.session || mockStart;
const mockAttemptId = mockSession.attemptId;
const mockQs = mockSession.questions;
assert(Array.isArray(mockQs) && mockQs.length === 5, `mock expected 5 questions, got ${mockQs?.length}`);
note("mock_start", { attemptId: mockAttemptId, questionCount: mockQs.length, difficulty: "mixed" });

// Confirm imported subject questions can appear in mixed pool (eligibility)
const importedInMock = (
  await db.query(
    `select count(*)::int as n
     from public.attempt_questions aq
     join public.exam_paper_questions epq on epq.question_id = aq.question_id and epq.paper_id = $2
     where aq.attempt_id = $1`,
    [mockAttemptId, meta.paperId],
  )
).rows[0].n;
note("mock_includes_imported", { count: importedInMock });

let mockRev = 1;
for (const q of mockQs) {
  const opt = q.question?.options?.[0] || q.options?.[0];
  assert(opt?.id, "mock question missing options");
  const { error } = await student.rpc("student_mock_save_answer", {
    p_attempt_id: mockAttemptId,
    p_attempt_question_id: q.attemptQuestionId,
    p_selected_option_id: opt.id,
    p_selection_revision: mockRev,
  });
  assert(!error, `mock save failed: ${error?.message}`);
  mockRev += 1;
}

const { data: mockResume, error: mockResumeErr } = await student.rpc("student_open_learning_attempt", {
  p_attempt_id: mockAttemptId,
});
assert(!mockResumeErr, `mock resume failed: ${mockResumeErr?.message}`);
note("mock_resume", {
  selected: (mockResume.questions || []).filter((q) => q.selection?.optionId).length,
});

const { data: mockSubmit, error: mockSubmitErr } = await student.rpc("student_mock_submit", {
  p_attempt_id: mockAttemptId,
});
assert(!mockSubmitErr, `mock submit failed: ${mockSubmitErr?.message}`);
note("mock_submit", {
  reviewCount: (mockSubmit.review || mockSubmit.questions || []).length,
  score: mockSubmit.score ?? mockSubmit.summary?.score ?? null,
  submittedAt: mockSubmit.submittedAt || null,
});

// Null difficulty must still be rejected by the RPC (do not weaken validation)
const { error: nullDiffErr } = await student.rpc("student_start_mock", {
  p_subject_id: subjectId,
  p_question_count: 5,
  p_difficulty: null,
  p_feedback_mode: "end",
  p_untimed: true,
  p_duration_minutes: null,
  p_client_request_id: randomUUID(),
  p_question_type: "objective",
  p_timing_mode: "untimed",
});
note("mock_null_difficulty_rejected", {
  rejected: Boolean(nullDiffErr),
  message: nullDiffErr?.message ?? null,
});
assert(nullDiffErr, "null difficulty must remain invalid");

const outPath = path.join(root, "tmp/redesign-screenshots/student-complete-journey.json");
fs.writeFileSync(outPath, JSON.stringify({ ok: true, meta, partialSummary, report }, null, 2));
await db.end();
console.log(JSON.stringify({ ok: true, outPath, pastPaperAttemptId: attemptId, mockAttemptId }, null, 2));
