/**
 * Migration 117 confirm semantics:
 * - Selecting C without ticking confirm must hold (no bank / paper), including bulk save.
 * - Removing C restores structure warnings.
 * - Explicit confirm then creates exactly one question + one paper membership.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  mergeOptionStructureAcknowledgements,
  proposeExplanationOptionPeel,
} from "../src/lib/import/option-correction.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const report = { ok: false, steps: [], errors: [] };
const push = (step, data) => {
  report.steps.push({ step, ...(data ?? {}) });
  console.log(JSON.stringify({ step, ...(data ?? {}) }));
};
const fail = (msg) => {
  report.errors.push(msg);
  throw new Error(msg);
};

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
await db.query(`select set_config('eps.import_item_internal', '1', false)`);

const stamp = async (id) => {
  await db.query(
    `update public.import_batch_items set updated_at = date_trunc('milliseconds', updated_at) where id = $1`,
    [id],
  );
  const row = await db.query(
    `select updated_at::text as updated_at from public.import_batch_items where id = $1`,
    [id],
  );
  return row.rows[0].updated_at;
};

try {
  const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await anon.auth.signInWithPassword({
    email: "contrib-probe-1ce47255@synthetic.test",
    password: "Contrib-Probe-2026!",
  });
  if (login.error) throw login.error;
  const contribId = login.data.user.id;
  const client = createClient(apiUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  });
  push("signed_in", { contribId });

  const subject = await db.query(
    `select id from public.subjects where name ilike '%econom%' order by name limit 1`,
  );
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) fail("Economics subject missing");

  const batchId = randomUUID();
  const itemId = randomUUID();
  const paperId = randomUUID();
  const sha = createHash("sha256").update(`117-confirm-${batchId}`).digest("hex");

  await db.query(
    `insert into public.exam_papers (
       id, subject_id, year, paper_type, status, created_by, examination, duration_minutes, country_code, title, expected_question_count
     ) values ($1,$2,2025,'objective','draft',$3,'WASSCE',50,'GH',$4,1)`,
    [paperId, subjectId, contribId, `117 confirm hold ${batchId.slice(0, 8)}`],
  );
  await db.query(
    `insert into public.import_batches (
       id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, source_kind, document_role, exam_paper_id, summary
     ) values ($1,$2,'in_review',$3,64,$4,$5,'docx','combined',$6,'{}'::jsonb)`,
    [batchId, contribId, "117-confirm-hold.docx", sha, `${batchId}/${sha}.docx`, paperId],
  );

  const brokenWorking = {
    questionText: "Frictional unemployment occurs as a result of",
    options: [
      { label: "A", text: "physical disability." },
      { label: "B", text: "economic depression." },
      { label: "D", text: "change in taste and fashion." },
    ],
    correctOptionLabel: null,
    explanation:
      "C individuals changing jobs.\n\nFrictional unemployment happens when people are temporarily unemployed while transitioning between jobs.",
    topicId: null,
    difficulty: null,
    sourceLabel: null,
    assets: [],
  };
  const warnings = [
    {
      code: "unexpected_option_count",
      severity: "warning",
      message: "3 options were found; 4 were expected.",
    },
    {
      code: "option_labels_irregular",
      severity: "warning",
      message: "Option labels read A, B, D instead of A, B, C.",
    },
    {
      code: "explicit_answer_not_an_option",
      severity: "error",
      message: "The answer line names C, which is not one of the options.",
    },
    {
      code: "manual_numbering",
      severity: "info",
      message: "The question number is typed text rather than Word numbering.",
    },
    {
      code: "explanation_style_differs",
      severity: "warning",
      message: "The explanation is formatted differently from most others in this document.",
    },
  ];
  const extracted = {
    ...brokenWorking,
    answer: { status: "candidate", label: "C", optionIndex: null, basis: "key", evidence: "C" },
    statements: [],
    warnings,
    reviewStatus: "needs_attention",
  };

  // Pre-acknowledge non-structure review warnings so only option structure remains open.
  const otherAck = ["manual_numbering", "explanation_style_differs"];
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, item_kind, extracted, working, warnings,
       resolved_warnings, review_state, answer_confirmed, duplicate_matches, review_history
     ) values (
       $1,$2,1,41,'objective',$3::jsonb,$4::jsonb,$5::jsonb,
       $6::jsonb,'pending',false,'[]'::jsonb,'[]'::jsonb
     )`,
    [
      itemId,
      batchId,
      JSON.stringify(extracted),
      JSON.stringify(brokenWorking),
      JSON.stringify(warnings),
      JSON.stringify(otherAck),
    ],
  );
  push("fixture_created", { batchId, itemId, paperId });

  const peel = proposeExplanationOptionPeel(brokenWorking.explanation);
  if (!peel) fail("peel failed");
  const withC = {
    ...brokenWorking,
    options: [
      ...brokenWorking.options,
      { label: "C", text: "individuals changing jobs." },
    ].sort((a, b) => a.label.localeCompare(b.label)),
    explanation: peel.remainingExplanation,
    correctOptionLabel: "C",
  };
  const ackWithC = mergeOptionStructureAcknowledgements(otherAck, {
    options: withC.options,
    correctOptionLabel: "C",
    warningCodes: warnings.map((w) => w.code),
  });
  push("prepared_with_c", { options: withC.options.map((o) => o.label), ack: ackWithC });

  // Save without confirmation
  let ts = await stamp(itemId);
  const hold = await client.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: ts,
    p_working: withC,
    p_answer_confirmed: false,
    p_acknowledge_warnings: ackWithC,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (hold.error) fail(`hold save failed: ${hold.error.message}`);
  push("hold_save", hold.data);
  if (hold.data.answerConfirmed) fail("unticked save must not confirm");
  if (hold.data.savedQuestionId) fail("unticked save must not create bank question");
  if (hold.data.reviewState !== "pending" || !hold.data.held) fail("must remain held for review");

  // Reload
  const reloaded = await db.query(
    `select review_state, answer_confirmed, saved_question_id::text as qid,
            working->'correctOptionLabel' as ans,
            jsonb_array_length(working->'options') as opts,
            resolved_warnings
     from public.import_batch_items where id = $1`,
    [itemId],
  );
  const row = reloaded.rows[0];
  push("reload_after_hold", row);
  if (row.review_state !== "pending" || row.answer_confirmed || row.qid) fail("reload state wrong");
  if (String(row.ans).replace(/"/g, "") !== "C" || Number(row.opts) !== 4) fail("edit did not persist");
  const membersHold = await db.query(
    `select count(*)::int as n from public.exam_paper_questions where paper_id = $1`,
    [paperId],
  );
  if (membersHold.rows[0].n !== 0) fail("paper entry created on hold");

  // Bulk save path: admin_save_import_item with stored answer_confirmed=false must stay held
  ts = await stamp(itemId);
  const bulk = await client.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: ts,
    p_working: withC,
    p_answer_confirmed: false,
    p_acknowledge_warnings: ackWithC,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (bulk.error) fail(`bulk-like save failed: ${bulk.error.message}`);
  push("bulk_like_hold", bulk.data);
  if (bulk.data.savedQuestionId || bulk.data.answerConfirmed) fail("bulk-like must not bank/confirm");

  // Remove C → structure warnings return
  const withoutC = {
    ...withC,
    options: withC.options.filter((o) => o.label !== "C"),
    correctOptionLabel: null,
  };
  const ackWithout = mergeOptionStructureAcknowledgements(ackWithC, {
    options: withoutC.options,
    correctOptionLabel: null,
    warningCodes: warnings.map((w) => w.code),
  });
  push("ack_without_c", { ack: ackWithout });
  if (ackWithout.includes("unexpected_option_count")) fail("unexpected_option_count should return");
  if (ackWithout.includes("option_labels_irregular")) fail("option_labels_irregular should return");
  if (ackWithout.includes("explicit_answer_not_an_option")) fail("explicit_answer_not_an_option should return");

  ts = await stamp(itemId);
  const removed = await client.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: ts,
    p_working: withoutC,
    p_answer_confirmed: false,
    p_acknowledge_warnings: ackWithout,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (removed.error) fail(`remove-C save failed: ${removed.error.message}`);
  const resolvedAfterRemove = removed.data.resolvedWarnings ?? [];
  push("after_remove_c", {
    resolvedWarnings: resolvedAfterRemove,
    held: removed.data.held,
    savedQuestionId: removed.data.savedQuestionId,
  });
  for (const code of ["unexpected_option_count", "option_labels_irregular", "explicit_answer_not_an_option"]) {
    if (resolvedAfterRemove.includes(code)) fail(`${code} still resolved after removing C`);
  }
  if (!resolvedAfterRemove.includes("manual_numbering")) fail("manual_numbering ack should remain");

  // Also: selecting a different answer / no extraction must not auto-confirm
  const noExtractedItem = randomUUID();
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, item_kind, extracted, working, warnings,
       resolved_warnings, review_state, answer_confirmed, duplicate_matches, review_history
     ) values (
       $1,$2,2,42,'objective',$3::jsonb,$4::jsonb,'[]'::jsonb,
       '[]'::jsonb,'pending',false,'[]'::jsonb,'[]'::jsonb
     )`,
    [
      noExtractedItem,
      batchId,
      JSON.stringify({
        questionText: "Probe",
        options: [
          { label: "A", text: "one" },
          { label: "B", text: "two" },
          { label: "C", text: "three" },
          { label: "D", text: "four" },
        ],
        answer: { status: "missing", label: null },
        statements: [],
        warnings: [],
        reviewStatus: "needs_confirmation",
      }),
      JSON.stringify({
        questionText: "Probe",
        options: [
          { label: "A", text: "one" },
          { label: "B", text: "two" },
          { label: "C", text: "three" },
          { label: "D", text: "four" },
        ],
        correctOptionLabel: "B",
        explanation: null,
        topicId: null,
        difficulty: null,
        sourceLabel: null,
        assets: [],
      }),
    ],
  );
  ts = await stamp(noExtractedItem);
  const selectOnly = await client.rpc("admin_save_import_item", {
    p_item_id: noExtractedItem,
    p_expected_updated_at: ts,
    p_working: {
      questionText: "Probe",
      options: [
        { label: "A", text: "one" },
        { label: "B", text: "two" },
        { label: "C", text: "three" },
        { label: "D", text: "four" },
      ],
      correctOptionLabel: "B",
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
      assets: [],
    },
    p_answer_confirmed: false,
    p_acknowledge_warnings: [],
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (selectOnly.error) fail(`select-only save failed: ${selectOnly.error.message}`);
  push("select_without_extract_confirm", selectOnly.data);
  if (selectOnly.data.answerConfirmed || selectOnly.data.savedQuestionId) {
    fail("selecting when none extracted must not auto-confirm");
  }

  // Re-add C and explicitly confirm
  const ackFinal = mergeOptionStructureAcknowledgements(otherAck, {
    options: withC.options,
    correctOptionLabel: "C",
    warningCodes: warnings.map((w) => w.code),
  });
  ts = await stamp(itemId);
  const confirmed = await client.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: ts,
    p_working: withC,
    p_answer_confirmed: true,
    p_acknowledge_warnings: ackFinal,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (confirmed.error) fail(`confirm save failed: ${confirmed.error.message}`);
  push("confirm_save", confirmed.data);
  if (!confirmed.data.savedQuestionId || !confirmed.data.answerConfirmed) fail("confirm must bank");

  const opts = await db.query(
    `select option_label, is_correct from public.question_options where question_id = $1 order by display_order`,
    [confirmed.data.savedQuestionId],
  );
  push("bank_options", { options: opts.rows });
  if (opts.rows.length !== 4) fail("expected 4 bank options");
  if (opts.rows.find((r) => r.is_correct)?.option_label !== "C") fail("scoring must use C");

  const qCount = await db.query(
    `select count(*)::int as n from public.questions where id = $1`,
    [confirmed.data.savedQuestionId],
  );
  const pCount = await db.query(
    `select count(*)::int as n from public.exam_paper_questions where question_id = $1`,
    [confirmed.data.savedQuestionId],
  );
  push("membership", { questions: qCount.rows[0].n, paperEntries: pCount.rows[0].n });
  if (qCount.rows[0].n !== 1 || pCount.rows[0].n !== 1) fail("exactly one question and one paper entry required");

  // Cleanup
  await db.query(`delete from public.exam_paper_questions where paper_id = $1 or question_id = $2`, [
    paperId,
    confirmed.data.savedQuestionId,
  ]);
  await db.query(`delete from public.question_options where question_id = $1`, [confirmed.data.savedQuestionId]);
  await db.query(`delete from public.questions where id = $1`, [confirmed.data.savedQuestionId]);
  await db.query(`delete from public.import_batch_items where batch_id = $1`, [batchId]);
  await db.query(`delete from public.import_batches where id = $1`, [batchId]);
  await db.query(`delete from public.exam_papers where id = $1`, [paperId]);
  push("cleaned", { batchId });

  report.ok = true;
  push("done", { ok: true });
} catch (error) {
  report.ok = false;
  report.errors.push(String(error?.message ?? error));
  console.error(error);
} finally {
  await db.end();
  const out = path.join(root, "tmp", "verify-117-confirm-hold.json");
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ wrote: out, ok: report.ok, errors: report.errors }));
  process.exit(report.ok ? 0 : 1);
}
