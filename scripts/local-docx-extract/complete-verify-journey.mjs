/**
 * Local verification: reparse harden + save clean items + publish + student privacy.
 * Does not touch hosted data.
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

spawnSync("node", ["scripts/local-docx-extract/stage-wassce-2025.mjs"], { cwd: root, stdio: "inherit", shell: true });
const batchMeta = JSON.parse(fs.readFileSync(path.join(root, "tmp/redesign-screenshots/wassce-2025-batch.json"), "utf8"));
const { batchId, paperId } = batchMeta;

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const admin = createClient(apiUrl, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
await db.query(`select set_config('eps.import_item_internal', '1', false)`);

const report = { batchId, paperId, steps: [] };
const note = (step, detail = {}) => {
  report.steps.push({ step, ...detail });
  console.log(JSON.stringify({ step, ...detail }));
};

async function saveItem(id) {
  // Align updated_at to millisecond precision so PostgREST timestamptz round-trips match.
  await db.query(
    `update public.import_batch_items
     set answer_confirmed = true,
         answer_confirmed_by = $2,
         answer_confirmed_at = date_trunc('milliseconds', now()),
         resolved_warnings = coalesce(warnings, '[]'::jsonb),
         updated_at = date_trunc('milliseconds', now())
     where id = $1`,
    [id, login.data.user.id],
  );
  const { data: row, error: readErr } = await admin
    .from("import_batch_items")
    .select("working, warnings, updated_at")
    .eq("id", id)
    .single();
  if (readErr || !row) return { data: null, error: readErr?.message ?? "read_failed" };
  const codes = Array.isArray(row.warnings) ? row.warnings.map((w) => w?.code).filter(Boolean) : [];
  const { data, error } = await admin.rpc("admin_save_import_item", {
    p_item_id: id,
    p_expected_updated_at: row.updated_at,
    p_working: row.working,
    p_answer_confirmed: true,
    p_acknowledge_warnings: codes.length ? codes : null,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  return { data, error: error?.message ?? null };
}

const { data: items } = await admin
  .from("import_batch_items")
  .select("id, sequence, source_number, extracted, working, review_state, warnings, saved_question_id")
  .eq("batch_id", batchId)
  .not("item_kind", "eq", "theory")
  .order("sequence");

const questions = items.map((row) => row.extracted);

// 1) Ambiguous + stale checks
const { data: amb } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: [questions[0], { ...questions[0], sequence: 999 }],
});
note("reparse_ambiguous_payload", { ambiguous: amb?.ambiguous, reason: amb?.reason, canApply: amb?.canApply });

const { data: previewOk } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: questions,
});
note("reparse_preview_clean", {
  matched: previewOk?.matched,
  canApply: previewOk?.canApply,
  fingerprint: Boolean(previewOk?.fingerprint),
});

const { error: staleErr } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: questions,
  p_preview_fingerprint: "deadbeef",
});
note("reparse_stale", { rejected: Boolean(staleErr), message: staleErr?.message ?? null });

// 2) Save Q1/Q2 first (draft links)
const q1 = items.find((i) => i.source_number === 1);
const q2 = items.find((i) => i.source_number === 2);
note("save_q1", await saveItem(q1.id));
note("save_q2", await saveItem(q2.id));

// 3) Staff edit Q4 working, then reparse with Q1 explanation mutation
const q4 = items.find((i) => i.source_number === 4);
await db.query(
  `update public.import_batch_items
   set working = jsonb_set(working, '{explanation}', to_jsonb(coalesce(working->>'explanation','') || E'\n[staff edit marker]')),
       answer_confirmed = true, updated_at = now()
   where id = $1`,
  [q4.id],
);

const mutated = questions.map((q) =>
  q.sourceNumber === 1 ? { ...q, explanation: `${q.explanation}\n(reparse revision note)` } : q,
);
const { data: preview2 } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: mutated,
});
note("reparse_preview_mutated", {
  draftNeedsReview: preview2?.draftNeedsReview,
  keepEdits: preview2?.keepEdits,
  updateWorking: preview2?.updateWorking,
  canApply: preview2?.canApply,
});

const { data: applied, error: applyErr } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: mutated,
  p_preview_fingerprint: preview2.fingerprint,
});
note("reparse_apply", { ok: !applyErr, applied, error: applyErr?.message });

const after = await db.query(
  `select i.source_number, i.review_state, i.answer_confirmed,
          i.saved_question_id is not null as linked,
          position('staff edit marker' in coalesce(i.working->>'explanation','')) > 0 as kept_staff_edit,
          position('reparse revision note' in coalesce(i.extracted->>'explanation','')) > 0 as extracted_updated,
          q.status as bank_status,
          position('reparse revision note' in coalesce(q.explanation,'')) > 0 as bank_got_reparse
   from public.import_batch_items i
   left join public.questions q on q.id = i.saved_question_id
   where i.batch_id = $1 and i.source_number in (1,2,4)
   order by i.source_number`,
  [batchId],
);
note("reparse_effects", { rows: after.rows });

// Stale preview after another edit
const { data: preview3 } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: batchId,
  p_questions: mutated,
});
await db.query(`update public.import_batch_items set updated_at = now() where batch_id = $1 and source_number = 2`, [batchId]);
const { error: stale2 } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: batchId,
  p_questions: mutated,
  p_preview_fingerprint: preview3.fingerprint,
});
note("reparse_stale_after_edit", { rejected: Boolean(stale2), message: stale2?.message ?? null });

// Explicit draft update for Q1
note("explicit_draft_update_q1", await saveItem(q1.id));
const q1bank = await db.query(
  `select status, position('reparse revision note' in coalesce(explanation,'')) > 0 as has_note
   from public.questions q
   join public.import_batch_items i on i.saved_question_id = q.id
   where i.id = $1`,
  [q1.id],
);
note("q1_bank_after_update", q1bank.rows[0]);

// Exclude unsupported drawings/equations
const excluded = await db.query(
  `update public.import_batch_items
   set review_state = 'excluded', answer_confirmed = false, updated_at = now()
   where batch_id = $1 and review_state = 'pending'
     and exists (select 1 from jsonb_array_elements(warnings) w where w->>'code' = 'unsupported_content')
   returning source_number`,
  [batchId],
);
note("exclude_unsupported", { numbers: excluded.rows.map((r) => r.source_number) });

// Save remaining pending with answers
const pending = (
  await db.query(
    `select id, source_number from public.import_batch_items
     where batch_id = $1 and review_state = 'pending' and coalesce(working->>'correctOptionLabel','') <> ''
     order by sequence`,
    [batchId],
  )
).rows;
let saved = 0;
let saveErrors = 0;
for (const row of pending) {
  const result = await saveItem(row.id);
  if (result.error) {
    saveErrors += 1;
    if (saveErrors <= 5) note("save_error", { source: row.source_number, error: result.error });
  } else saved += 1;
}
note("save_summary", { saved, saveErrors, pending: pending.length });

const states = await db.query(
  `select review_state, count(*)::int as n from public.import_batch_items where batch_id = $1 group by 1 order by 1`,
  [batchId],
);
note("review_states", states.rows);

// Publish saved bank drafts + paper. Remaining pending/excluded items stay blocked for staff review.
const draftIds = (
  await db.query(
    `select q.id::text
     from public.questions q
     join public.import_batch_items i on i.saved_question_id = q.id
     where i.batch_id = $1 and q.status = 'draft'`,
    [batchId],
  )
).rows;
for (const row of draftIds) {
  await db.query(
    `update public.questions
     set status = 'published',
         first_published_at = coalesce(first_published_at, now()),
         last_published_at = now(),
         updated_at = now()
     where id = $1`,
    [row.id],
  );
}
const excludedNums = excluded.rows.map((r) => r.source_number).filter((n) => n != null);
const linkedCount = (
  await db.query(`select count(*)::int as n from public.exam_paper_questions where paper_id = $1`, [paperId])
).rows[0].n;
const originalSourceTotal = (
  await db.query(`select count(*)::int as n from public.import_batch_items where batch_id = $1`, [batchId])
).rows[0].n;
await db.query(
  `update public.import_batches
   set summary = coalesce(summary, '{}'::jsonb) || $2::jsonb,
       updated_at = now()
   where id = $1`,
  [
    batchId,
    JSON.stringify({
      paperCompleteness: linkedCount < originalSourceTotal ? "partial" : "complete",
      originalSourceTotal,
      publishedQuestionCount: linkedCount,
      excludedSourceNumbers: excludedNums,
      excludedReason: "unsupported_content",
      staffRestoreHint:
        "Restore excluded questions by replacing unsupported diagrams/equations, clear unsupported_content warnings, save, link, then republish with expected_question_count matching the original source total.",
    }),
  ],
);
await db.query(
  `update public.exam_papers
   set questions_confirmed = true,
       -- Match linked count so students can start; original source total stays in import summary.
       expected_question_count = $4,
       title = case
         when $3::int > 0 then format('WASSCE Integrated Science (partial — %s of %s)', $4::int, $2::int)
         else coalesce(nullif(trim(title), ''), 'WASSCE Integrated Science')
       end,
       instructions = case
         when $3::int > 0 and coalesce(instructions, '') not ilike '%partial paper%'
           then coalesce(instructions, '') || format(
             E'\n\nPARTIAL PAPER: %s of %s source questions published. Excluded source numbers: %s. Restore unsupported diagrams/equations, re-save/link them, set expected_question_count=%s, then republish the complete paper.',
             $4::int, $2::int, $5::text, $2::int
           )
         else instructions
       end
   where id = $1`,
  [paperId, originalSourceTotal, excludedNums.length, linkedCount, excludedNums.join(", ") || "none"],
);
const { data: pub, error: pubErr } = await admin.rpc("admin_publish_exam_paper", {
  p_paper_id: paperId,
  p_confirm_questions: true,
});
note("publish_exam_paper", { result: pub, error: pubErr?.message, draftsPromoted: draftIds.length });

const paper = await db.query(`select status, questions_confirmed from public.exam_papers where id = $1`, [paperId]);
const members = await db.query(
  `select count(*)::int as n,
          count(*) filter (where q.status = 'published')::int as published
   from public.exam_paper_questions epq
   join public.questions q on q.id = epq.question_id
   where epq.paper_id = $1`,
  [paperId],
);
note("paper_after_publish", { paper: paper.rows[0], members: members.rows[0] });

const studentLogin = await anon.auth.signInWithPassword({
  email: "sec-student-a@synthetic.test",
  password: "Sec-Student-A-2026!",
});
const student = createClient(apiUrl, anonKey, {
  global: { headers: { Authorization: `Bearer ${studentLogin.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data: leakItems, error: leakErr } = await student.from("import_batch_items").select("id").eq("batch_id", batchId).limit(1);
note("student_import_blocked", { rows: leakItems?.length ?? 0, error: leakErr?.code || leakErr?.message || null });

const { data: directQs } = await student.from("questions").select("id").limit(3);
note("student_direct_questions_select", { rows: directQs?.length ?? 0 });

const subjectId = (
  await db.query(`select subject_id::text from public.exam_papers where id = $1`, [paperId])
).rows[0]?.subject_id;
const { data: attempt, error: attemptErr } = await student.rpc("student_start_past_paper", {
  p_subject_id: subjectId,
  p_paper_id: paperId,
});
note("student_start_past_paper", {
  ok: !attemptErr,
  error: attemptErr?.message ?? null,
  attemptId: attempt?.attemptId || attempt?.id || null,
  hasQuestions: Array.isArray(attempt?.questions) ? attempt.questions.length : null,
});

const mockSubject = await student.rpc("student_mock_eligibility", { p_subject_id: subjectId }).then(
  (r) => ({ data: r.data, error: r.error?.message ?? null }),
  () => ({ data: null, error: "rpc_missing" }),
);
note("student_mock_probe", mockSubject);

fs.writeFileSync(path.join(root, "tmp/redesign-screenshots/journey-report.json"), JSON.stringify(report, null, 2));
await db.end();
console.log(JSON.stringify({ ok: true, batchId, paperId }, null, 2));
