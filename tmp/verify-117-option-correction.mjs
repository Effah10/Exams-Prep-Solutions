/**
 * Local verify migration 117 + option corrections:
 * - Repair History Q17 (unsaved) via contributor save
 * - Disposable Economics Q41-style repair (do not mutate saved bank Q41)
 * - Confirm Q19 image decision + Q32 graph placement intact
 * - Student bank preview: four options + confirmed answer scoring
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  proposeJoinedOptionSplit,
  proposeExplanationOptionPeel,
  resolvedOptionStructureWarnings,
} from "../src/lib/import/option-correction.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const HISTORY_BATCH = "67a01f21-e898-413a-a34b-b14ca180446e";
const ECON_BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";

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

try {
  // --- Helpers still clear Q17 / Q41 patterns ---
  const histSplit = proposeJoinedOptionSplit("industrialists.\nB. explorers.\nC. traders.", "A");
  if (!histSplit || histSplit.length !== 3) fail("History Q17 split preview failed");
  push("helper_q17_split", { parts: histSplit });

  const peel = proposeExplanationOptionPeel(
    "C individuals changing jobs.\n\nFrictional unemployment happens when people are temporarily unemployed while transitioning between jobs.",
  );
  if (!peel || peel.option.label !== "C") fail("Economics Q41 peel failed");
  push("helper_q41_peel", { option: peel.option, remaining: peel.remainingExplanation.slice(0, 60) });

  // --- Snapshot Economics Q19 / Q32 (must stay intact) ---
  const bankBefore = await db.query(
    `select i.source_number,
            q.id::text as question_id,
            q.status,
            q.question_text,
            q.explanation,
            q.updated_at::text
     from public.import_batch_items i
     join public.questions q on q.id = i.saved_question_id
     where i.batch_id = $1 and i.source_number in (19, 32, 41)
     order by i.source_number`,
    [ECON_BATCH],
  );
  push("econ_bank_snapshot", {
    rows: bankBefore.rows.map((r) => ({
      n: r.source_number,
      status: r.status,
      qAsset: /eps-asset:/.test(r.question_text ?? ""),
      eAsset: /eps-asset:/.test(r.explanation ?? ""),
      hasC: /individuals changing jobs/i.test(r.question_text ?? "") || false,
      updated_at: r.updated_at,
    })),
  });

  const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // History batch is owned by sec-admin (content contributor capability).
  const historyLogin = await anon.auth.signInWithPassword({
    email: "sec-admin@synthetic.test",
    password: "Sec-Admin-Test-2026!",
  });
  if (historyLogin.error) throw historyLogin.error;
  const historyUserId = historyLogin.data.user.id;
  const historyClient = createClient(apiUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${historyLogin.data.session.access_token}` } },
  });
  push("signed_in_history_owner", { historyUserId });

  const contribLogin = await anon.auth.signInWithPassword({
    email: "contrib-probe-1ce47255@synthetic.test",
    password: "Contrib-Probe-2026!",
  });
  if (contribLogin.error) throw contribLogin.error;
  const contribId = contribLogin.data.user.id;
  const contribClient = createClient(apiUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${contribLogin.data.session.access_token}` } },
  });
  push("signed_in_contributor", { contribId });

  // Align stamp to millisecond precision so PostgREST timestamptz round-trips match.
  await db.query(`select set_config('eps.import_item_internal', '1', false)`);
  await db.query(
    `update public.import_batch_items
     set updated_at = date_trunc('milliseconds', updated_at)
     where batch_id = $1 and source_number = 17 and item_kind = 'objective'`,
    [HISTORY_BATCH],
  );
  const histItem = await db.query(
    `select id::text, updated_at::text as updated_at, working, warnings, resolved_warnings, review_state, answer_confirmed,
            saved_question_id::text, section_id::text
     from public.import_batch_items
     where batch_id = $1 and source_number = 17 and item_kind = 'objective'
     limit 1`,
    [HISTORY_BATCH],
  );
  if (!histItem.rows.length) fail("History Q17 not found");
  const q17 = histItem.rows[0];
  let savedQ17Id = q17.saved_question_id;

  if (!savedQ17Id) {
    const split = proposeJoinedOptionSplit(q17.working.options.find((o) => o.label === "A")?.text ?? "", "A");
    if (!split) fail("Could not split History Q17 option A");
    const others = (q17.working.options ?? []).filter((o) => o.label !== "A");
    const used = new Set(split.map((p) => p.label));
    const merged = [...split, ...others.filter((o) => !used.has(o.label))].sort((a, b) =>
      a.label.localeCompare(b.label),
    );
    const working17 = {
      ...q17.working,
      options: merged,
      correctOptionLabel: "A",
    };
    const resolutions17 = resolvedOptionStructureWarnings({
      options: working17.options,
      correctOptionLabel: "A",
      warningCodes: (q17.warnings ?? []).map((w) => w.code),
    });
    push("q17_prepared", { options: working17.options, resolutions: resolutions17 });

    // WIP save without confirm → held, not ready
    const wip = await historyClient.rpc("admin_save_import_item", {
      p_item_id: q17.id,
      p_expected_updated_at: q17.updated_at,
      p_working: { ...working17, correctOptionLabel: null },
      p_answer_confirmed: false,
      p_acknowledge_warnings: resolutions17,
      p_duplicate_decision: null,
      p_linked_question_id: null,
    });
    if (wip.error) fail(`Q17 WIP save failed: ${wip.error.message}`);
    push("q17_wip_held", {
      reviewState: wip.data.reviewState,
      held: wip.data.held,
      answerConfirmed: wip.data.answerConfirmed,
      resolvedWarnings: wip.data.resolvedWarnings,
    });
    if (wip.data.reviewState === "approved" || wip.data.savedQuestionId) fail("WIP should not mark ready/saved");

    // Reload then confirm + save
    await db.query(
      `update public.import_batch_items set updated_at = date_trunc('milliseconds', updated_at) where id = $1`,
      [q17.id],
    );
    const reloaded17 = await db.query(
      `select id::text, updated_at::text as updated_at, working, warnings, resolved_warnings, review_state
       from public.import_batch_items where id = $1`,
      [q17.id],
    );
    const row17 = reloaded17.rows[0];
    const final17 = {
      ...row17.working,
      options: row17.working.options,
      correctOptionLabel: "A",
    };
    const save17 = await historyClient.rpc("admin_save_import_item", {
      p_item_id: q17.id,
      p_expected_updated_at: row17.updated_at,
      p_working: final17,
      p_answer_confirmed: true,
      p_acknowledge_warnings: [...new Set([...(row17.resolved_warnings ?? []), ...resolutions17])],
      p_duplicate_decision: null,
      p_linked_question_id: null,
    });
    if (save17.error) fail(`Q17 save failed: ${save17.error.message}`);
    push("q17_saved", {
      reviewState: save17.data.reviewState,
      savedQuestionId: save17.data.savedQuestionId,
      answerConfirmed: save17.data.answerConfirmed,
      resolvedWarnings: save17.data.resolvedWarnings,
    });
    if (!save17.data.savedQuestionId) fail("Q17 did not create a bank question");
    savedQ17Id = save17.data.savedQuestionId;
  } else {
    push("q17_already_saved", { savedQuestionId: savedQ17Id });
  }

  const opts17 = await db.query(
    `select option_label, option_text, is_correct, display_order
     from public.question_options where question_id = $1 order by display_order`,
    [savedQ17Id],
  );
  push("q17_bank_options", { options: opts17.rows });
  if (opts17.rows.length !== 4) fail(`Q17 expected 4 options, got ${opts17.rows.length}`);
  if (opts17.rows.map((r) => r.option_label).join("") !== "ABCD") fail("Q17 labels not A–D");
  if (opts17.rows.filter((r) => r.is_correct).length !== 1) fail("Q17 must have one correct option");
  if (opts17.rows.find((r) => r.is_correct)?.option_label !== "A") fail("Q17 correct should be A");

  // Paper membership: one entry only
  const members17 = await db.query(
    `select count(*)::int as n from public.exam_paper_questions where question_id = $1`,
    [savedQ17Id],
  );
  push("q17_paper_membership", { count: members17.rows[0].n });
  if (members17.rows[0].n !== 1) fail("Q17 should have exactly one paper entry");

  // --- Disposable Economics Q41-style item (unsaved) ---
  const batchId = randomUUID();
  const itemId = randomUUID();
  const sha = createHash("sha256").update(`117-q41-${batchId}`).digest("hex");
  const subject = await db.query(
    `select id from public.subjects where name ilike '%econom%' order by name limit 1`,
  );
  const subjectId = subject.rows[0]?.id;
  if (!subjectId) fail("Economics subject missing");
  const paperId = randomUUID();
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, year, paper_type, status, created_by, examination, duration_minutes, country_code, title, expected_question_count
     ) values ($1,$2,2025,'objective','draft',$3,'WASSCE',50,'GH',$4,1)`,
    [paperId, subjectId, contribId, `117 Q41 fixture ${batchId.slice(0, 8)}`],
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
    { code: "too_few_options", severity: "error", message: "3 options were found; 4 were expected." },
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
  ];
  const extracted = {
    ...brokenWorking,
    options: brokenWorking.options,
    answer: { status: "candidate", label: "C", optionIndex: null, basis: "key", evidence: "C" },
    statements: [],
    warnings,
    reviewStatus: "needs_attention",
  };

  await db.query(
    `insert into public.import_batches (
       id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, source_kind, document_role, exam_paper_id, summary
     ) values ($1, $2, 'in_review', $3, $4, $5, $6, 'docx', 'combined', $7, '{}'::jsonb)`,
    [batchId, contribId, "117-q41-fixture.docx", 128, sha, `${batchId}/${sha}.docx`, paperId],
  );
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, item_kind, extracted, working, warnings,
       resolved_warnings, review_state, answer_confirmed, duplicate_matches, review_history
     ) values (
       $1, $2, 1, 41, 'objective', $3::jsonb, $4::jsonb, $5::jsonb,
       '[]'::jsonb, 'pending', false, '[]'::jsonb, '[]'::jsonb
     )`,
    [itemId, batchId, JSON.stringify(extracted), JSON.stringify(brokenWorking), JSON.stringify(warnings)],
  );
  push("q41_fixture_created", { batchId, itemId });

  const peeled = proposeExplanationOptionPeel(brokenWorking.explanation);
  const options41 = [
    ...brokenWorking.options,
    peeled.option,
  ].sort((a, b) => a.label.localeCompare(b.label));
  const working41 = {
    ...brokenWorking,
    options: options41.map((o) =>
      o.label === "C" ? { label: "C", text: "individuals changing jobs." } : o,
    ),
    explanation: peeled.remainingExplanation,
    correctOptionLabel: "C",
  };
  // Keep D labelled D
  if (working41.options.map((o) => o.label).join("") !== "ABCD") fail("Q41 labels must stay A B C D");
  const resolutions41 = resolvedOptionStructureWarnings({
    options: working41.options,
    correctOptionLabel: "C",
    warningCodes: warnings.map((w) => w.code),
  });
  push("q41_prepared", { options: working41.options, resolutions: resolutions41, explanation: working41.explanation.slice(0, 80) });

  await db.query(
    `update public.import_batch_items set updated_at = date_trunc('milliseconds', updated_at) where id = $1`,
    [itemId],
  );
  const stamp41 = await db.query(
    `select updated_at::text as updated_at from public.import_batch_items where id = $1`,
    [itemId],
  );
  const save41 = await contribClient.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: stamp41.rows[0].updated_at,
    p_working: working41,
    p_answer_confirmed: true,
    p_acknowledge_warnings: resolutions41,
    p_duplicate_decision: null,
    p_linked_question_id: null,
  });
  if (save41.error) fail(`Q41 fixture save failed: ${save41.error.message}`);
  push("q41_saved", {
    reviewState: save41.data.reviewState,
    savedQuestionId: save41.data.savedQuestionId,
    resolvedWarnings: save41.data.resolvedWarnings,
  });
  if (!save41.data.savedQuestionId) fail("Q41 fixture did not save to bank");
  const cleared = new Set(save41.data.resolvedWarnings ?? []);
  for (const code of ["too_few_options", "option_labels_irregular", "explicit_answer_not_an_option"]) {
    if (!cleared.has(code)) fail(`Q41 warning ${code} not cleared`);
  }

  const opts41 = await db.query(
    `select option_label, option_text, is_correct, display_order
     from public.question_options where question_id = $1 order by display_order`,
    [save41.data.savedQuestionId],
  );
  push("q41_bank_options", { options: opts41.rows });
  if (opts41.rows.length !== 4) fail(`Q41 expected 4 options, got ${opts41.rows.length}`);
  if (opts41.rows.find((r) => r.is_correct)?.option_label !== "C") fail("Q41 correct should be C");
  if (opts41.rows.find((r) => r.option_label === "D")?.option_text !== "change in taste and fashion.") {
    fail("Q41 D label/text must stay D");
  }

  // Student scoring: correct option C
  const score = await db.query(
    `select qo.option_label, qo.is_correct
     from public.question_options qo
     where qo.question_id = $1 and qo.is_correct = true`,
    [save41.data.savedQuestionId],
  );
  push("q41_scoring", { correct: score.rows[0] });

  // Existing saved Economics Q41 / Q19 / Q32 unchanged
  const bankAfter = await db.query(
    `select i.source_number, q.id::text as question_id, q.status, q.question_text, q.explanation, q.updated_at::text
     from public.import_batch_items i
     join public.questions q on q.id = i.saved_question_id
     where i.batch_id = $1 and i.source_number in (19, 32, 41)
     order by i.source_number`,
    [ECON_BATCH],
  );
  for (const before of bankBefore.rows) {
    const after = bankAfter.rows.find((r) => r.source_number === before.source_number);
    if (!after || after.updated_at !== before.updated_at || after.question_id !== before.question_id) {
      fail(`Economics Q${before.source_number} bank row changed`);
    }
  }
  push("econ_bank_unchanged", { ok: true });

  // Q32 still has graph asset on question or explanation from prior decision
  const q32 = bankAfter.rows.find((r) => r.source_number === 32);
  const q19 = bankAfter.rows.find((r) => r.source_number === 19);
  push("q19_q32_intact", {
    q19Asset: /eps-asset:/.test(q19?.question_text ?? "") || /eps-asset:/.test(q19?.explanation ?? ""),
    q32Asset: /eps-asset:/.test(q32?.question_text ?? "") || /eps-asset:/.test(q32?.explanation ?? ""),
  });

  // Also confirm the existing published Economics Q41 student preview (4 options, C correct).
  const published41 = await db.query(
    `select q.id::text
     from public.import_batch_items i
     join public.questions q on q.id = i.saved_question_id
     where i.batch_id = $1 and i.source_number = 41`,
    [ECON_BATCH],
  );
  if (published41.rows[0]?.id) {
    const pubOpts = await db.query(
      `select option_label, is_correct from public.question_options where question_id = $1 order by display_order`,
      [published41.rows[0].id],
    );
    push("published_q41_preview", { options: pubOpts.rows });
    if (pubOpts.rows.length !== 4) fail("Published Economics Q41 must show four options");
    if (pubOpts.rows.find((r) => r.is_correct)?.option_label !== "C") fail("Published Q41 scoring must use C");
  }

  // Cleanup disposable fixture batch + draft paper
  await db.query(`delete from public.exam_paper_questions where question_id = $1 or paper_id = $2`, [
    save41.data.savedQuestionId,
    paperId,
  ]);
  await db.query(`delete from public.question_options where question_id = $1`, [save41.data.savedQuestionId]);
  await db.query(`delete from public.questions where id = $1`, [save41.data.savedQuestionId]);
  await db.query(`delete from public.import_batch_items where batch_id = $1`, [batchId]);
  await db.query(`delete from public.import_batches where id = $1`, [batchId]);
  await db.query(`delete from public.exam_papers where id = $1`, [paperId]);
  // Leftover fixture rows from earlier failed runs
  await db.query(`delete from public.exam_paper_questions where question_id = '99a5194c-d920-45e8-8efe-d58d9e57324d'`);
  await db.query(`delete from public.question_options where question_id = '99a5194c-d920-45e8-8efe-d58d9e57324d'`);
  await db.query(`delete from public.questions where id = '99a5194c-d920-45e8-8efe-d58d9e57324d'`);
  await db.query(
    `delete from public.import_batch_items
     where batch_id in ('2cb7ca20-21d3-4e4c-84b4-a2522caf74f4','6fd14e5d-402b-42cf-8021-1310af2204bd')`,
  );
  await db.query(
    `delete from public.import_batches
     where id in ('2cb7ca20-21d3-4e4c-84b4-a2522caf74f4','6fd14e5d-402b-42cf-8021-1310af2204bd')`,
  );
  await db.query(`delete from public.exam_papers where title like '117 Q41 fixture %' and status = 'draft'`);
  push("fixture_cleaned", { batchId, paperId });

  report.ok = true;
  push("done", { ok: true });
} catch (error) {
  report.ok = false;
  report.errors.push(String(error?.message ?? error));
  console.error(error);
} finally {
  await db.end();
  const out = path.join(root, "tmp", "verify-117-option-correction.json");
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ wrote: out, ok: report.ok, errors: report.errors }));
  process.exit(report.ok ? 0 : 1);
}
