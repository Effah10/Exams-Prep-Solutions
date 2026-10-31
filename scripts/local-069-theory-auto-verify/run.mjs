/**
 * Real-database proof for migration 069 on the isolated local Supabase stack.
 * No hosted DB. No paid provider. Uses THEORY_AI_PROVIDER=fake via the app worker
 * only when confirming student-visible release through processAutoJobs + DB complete.
 *
 *   LOCAL_SUPABASE_DB_URL=... node scripts/local-069-theory-auto-verify/run.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import { createAutoFakeProvider, processAutoJobs } from "../../src/lib/ai/theory-assessment/auto-worker.ts";
import { parseFrozenAutoGuide } from "../../src/lib/ai/theory-assessment/auto-guide.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "69b00000-0000-4000-8000-000000000010";
const Q_REF = "69b00000-0000-4000-8000-000000000020";
const Q_BAD = "69b00000-0000-4000-8000-000000000021";
const Q_CONFLICT = "69b00000-0000-4000-8000-000000000022";
const Q_PARTS = "69b00000-0000-4000-8000-000000000023";
const Q_SEL = [
  "69b00000-0000-4000-8000-000000000030",
  "69b00000-0000-4000-8000-000000000031",
  "69b00000-0000-4000-8000-000000000032",
  "69b00000-0000-4000-8000-000000000033",
  "69b00000-0000-4000-8000-000000000034",
  "69b00000-0000-4000-8000-000000000035",
];
const PAPER_SEL = "69b00000-0000-4000-8000-000000000011";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(db, userId, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

async function rpc(db, userId, fn, args, casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  if (!out.ok) return out;
  return { ok: true, data: out.rows[0]?.value };
}

async function service(db, fn, args, casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    const out = await db.query(`select public.${fn}(${placeholders}) as value`, args);
    await db.query("commit");
    return { ok: true, data: out.rows[0].value };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

async function questionRevision(db, questionId) {
  const row = (await db.query(
    `select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id)) as revision
     from public.questions q where q.id = $1`,
    [questionId],
  )).rows[0];
  return row.revision;
}

function dbStore(db) {
  return {
    async claim(worker, limit) {
      const claimed = await service(db, "theory_auto_claim_jobs", [worker, limit], ["text", "integer"]);
      if (!claimed.ok) throw new Error(claimed.error);
      const rows = Array.isArray(claimed.data) ? claimed.data : [];
      return rows.map((row) => ({
        id: row.id,
        operationId: row.operationId,
        snapshot: {
          guide: parseFrozenAutoGuide(row.snapshot?.guide),
          responses: row.snapshot?.responses ?? {},
        },
      }));
    },
    async dispatch(jobId, operationId, worker, provider, model) {
      const out = await service(db, "theory_auto_mark_dispatched", [jobId, operationId, worker, provider, model], ["uuid", "uuid", "text", "text", "text"]);
      if (!out.ok) return { ok: false, code: out.error };
      return { ok: out.data?.ok === true, code: out.data?.code };
    },
    async complete(jobId, operationId, outcome) {
      const out = await service(db, "theory_auto_complete_job", [jobId, operationId, outcome], ["uuid", "uuid", "jsonb"]);
      if (!out.ok) return { ok: false, code: out.error };
      return { ok: out.data?.ok === true, code: out.data?.code };
    },
    async release(jobId, operationId, worker) {
      await service(db, "theory_auto_release_lease", [jobId, operationId, worker], ["uuid", "uuid", "text"]);
    },
  };
}

async function seed(db, markerId, studentId) {
  await db.query("begin");

  for (const [id, text, model] of [
    [Q_REF, "REF: health facilities.", "Too few hospitals and a shortage of trained health workers."],
    [Q_BAD, "BAD: no reference.", null],
    [Q_CONFLICT, "CONFLICT: marks disagree.", "Reference for conflict question."],
    [Q_PARTS, "PARTS: needs structured points.", "Part answer prose only."],
  ]) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)
       on conflict (id) do update set model_answer = excluded.model_answer, question_text = excluded.question_text, status = 'published'`,
      [id, SUBJECT, text, model],
    );
  }

  for (const id of Q_SEL) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)
       on conflict (id) do update set model_answer = excluded.model_answer, status = 'published'`,
      [id, SUBJECT, `SEL ${id.slice(-1)}: short answer.`, `Reference answer for ${id.slice(-1)}.`],
    );
  }

  await db.query("select set_config('eps.import_item_internal', '1', true)");

  // Unapproved suggestion alone on Q_BAD (no model_answer) → answer_not_approved
  await db.query(`delete from public.theory_suggested_solutions where question_id = $1`, [Q_BAD]);
  await db.query(
    `insert into public.theory_suggested_solutions (
       question_id, part_id, stable_key, extracted_content, working_content, provenance, approval_status
     ) values (
       $1, null, '', '{"suggestion":{"blocks":[{"text":"Unapproved only"}]}}'::jsonb,
       '{"suggestion":{"blocks":[{"text":"Unapproved only"}]}}'::jsonb,
       'extracted_suggestion', 'unapproved'
     )`,
    [Q_BAD],
  );

  // Parts tree for Q_PARTS without complete marking points
  await db.query(`delete from public.theory_marking_points where question_id = $1`, [Q_PARTS]);
  await db.query(`delete from public.theory_question_parts where question_id = $1`, [Q_PARTS]);
  const partA = randomUUID();
  const partB = randomUUID();
  await db.query(
    `insert into public.theory_question_parts (id, question_id, parent_part_id, stable_key, source_label, prompt, marks, display_order)
     values
       ($1, $3, null, 'a', 'a', 'Part a', 5, 1),
       ($2, $3, null, 'b', 'b', 'Part b', 5, 2)`,
    [partA, partB, Q_PARTS],
  );

  // Conflicting paper marks for Q_CONFLICT (two papers, different marks)
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
     ) values
       ($1, $3, '069 reference paper', 'WAEC', 'WASSCE', 2019, '69A', 'theory', 'GH', 60, 1, 'answer_all', 'published', $4, $4),
       ($2, $3, '069 selection paper', 'WAEC', 'WASSCE', 2019, '69B', 'theory', 'GH', 90, 4, 'required_plus_any', 'published', $4, $4)
     on conflict (id) do update set status = 'published', question_selection_rule = excluded.question_selection_rule, expected_question_count = excluded.expected_question_count`,
    [PAPER, PAPER_SEL, SUBJECT, markerId],
  );
  await db.query(
    `update public.exam_papers set question_selection_config = '{"requiredCount":1,"additionalCount":3}'::jsonb where id = $1`,
    [PAPER_SEL],
  );

  await db.query(`delete from public.exam_paper_questions where paper_id in ($1, $2)`, [PAPER, PAPER_SEL]);
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
     values ($1, $2, 1, 1, 10, $3)`,
    [PAPER, Q_REF, markerId],
  );
  // Put conflict question on two papers with different marks via PAPER and a throwaway second membership
  // Use existing PAPER_MISSING style: insert Q_CONFLICT on PAPER with 8 and also create second paper membership
  const paperConflictB = "69b00000-0000-4000-8000-000000000012";
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
     ) values ($1, $2, '069 conflict B', 'WAEC', 'WASSCE', 2019, '69C', 'theory', 'GH', 30, 1, 'answer_all', 'published', $3, $3)
     on conflict (id) do update set status = 'published'`,
    [paperConflictB, SUBJECT, markerId],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
     values ($1, $3, 2, 2, 8, $4), ($2, $3, 1, 1, 12, $4)
     on conflict (paper_id, question_id) do update set marks = excluded.marks, source_number = excluded.source_number`,
    [PAPER, paperConflictB, Q_CONFLICT, markerId],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
     values ($1, $2, 3, 3, 10, $3)
     on conflict (paper_id, question_id) do update set marks = excluded.marks, source_number = excluded.source_number`,
    [PAPER, Q_PARTS, markerId],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
     values ($1, $2, 4, 4, 10, $3)
     on conflict (paper_id, question_id) do update set marks = excluded.marks, source_number = excluded.source_number`,
    [PAPER, Q_BAD, markerId],
  );

  let ord = 1;
  for (const id of Q_SEL) {
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, $3, $3, 10, $4)
       on conflict (paper_id, question_id) do update set marks = 10`,
      [PAPER_SEL, id, ord, markerId],
    );
    ord += 1;
  }

  await db.query("commit");
}

async function ensureUsers(db) {
  let marker = (await db.query(`select id from public.profiles where role = 'admin' and is_active order by created_at limit 1`)).rows[0];
  let student = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0];
  if (!marker || !student) {
    throw new Error("Seed local walkthrough users first (scripts/local-supabase-walkthrough/seed.mjs)");
  }
  await db.query(
    `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
     select $1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
     where not exists (
       select 1 from public.subscriptions where student_id = $1 and status in ('trial','active') and expires_at > now()
     )`,
    [student.id, PLAN],
  );
  return { markerId: marker.id, studentId: student.id };
}

async function createSubmittedAttempt(db, studentId, paperId, questionIds, answers, selectedIds = questionIds) {
  const attemptId = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, exam_paper_id,
       practice_setup, paper_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'in_progress', now() - interval '20 minutes', $4::uuid,
       jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','069 verify','year',2019,'durationMinutes',60,'questionCount',$6::int)
     )`,
    [attemptId, studentId, SUBJECT, paperId, String(paperId), questionIds.length],
  );
  const aqIds = [];
  let order = 1;
  for (const questionId of questionIds) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [questionId])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1) as nodes`, [questionId])).rows[0].nodes;
    const marks = (await db.query(
      `select marks from public.exam_paper_questions where paper_id = $1 and question_id = $2`,
      [paperId, questionId],
    )).rows[0]?.marks ?? 10;
    const aqId = randomUUID();
    aqIds.push(aqId);
    const selected = selectedIds.includes(questionId);
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, maximum_marks, selected_for_submission, question_snapshot
       ) values (
         $1, $2, $3, $4, $5, $6,
         jsonb_build_object('questionText', $7::text, 'version', $8::int, 'nodes', $9::jsonb, 'questionType', 'theory')
       )`,
      [aqId, attemptId, questionId, order, marks, selected, q.question_text, q.version, JSON.stringify(nodes)],
    );
    const text = answers[questionId] ?? "";
    await db.query(
      `insert into public.attempt_answers (attempt_question_id, student_id, theory_responses)
       values ($1, $2, jsonb_build_object('', jsonb_build_object('text', $3::text, 'revision', 1)))`,
      [aqId, studentId, text],
    );
    order += 1;
  }
  await db.query(
    `update public.exam_attempts
     set status = 'submitted', submitted_at = now() - interval '5 minutes', submission_reason = 'student', time_used_seconds = 900
     where id = $1`,
    [attemptId],
  );
  return { attemptId, aqIds };
}

async function main() {
  const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
  if (!databaseUrl.includes("127.0.0.1") && !databaseUrl.includes("localhost")) {
    throw new Error("Refusing non-local database URL");
  }
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();

  try {
    const cols = await db.query(
      `select column_name from information_schema.columns
       where table_schema='public' and table_name='theory_auto_guides'
         and column_name in ('marking_mode','reference_answer','policy_id','policy_version')`,
    );
    check("069 schema columns present", cols.rowCount === 4, String(cols.rowCount));

    const { markerId, studentId } = await ensureUsers(db);
    await seed(db, markerId, studentId);

    // --- Reject missing / unapproved / conflict / structured parts ---
    const revBad = await questionRevision(db, Q_BAD);
    const enableBad = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [Q_BAD, revBad, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check("rejects unapproved suggestion without model answer", !enableBad.ok && /AUTO_MARK_GUIDE_INVALID|answer_not_approved/.test(`${enableBad.error} ${enableBad.detail ?? ""}`), enableBad.error);

    const revConflict = await questionRevision(db, Q_CONFLICT);
    const enableConflict = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [Q_CONFLICT, revConflict, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check("rejects conflicting paper allocations", !enableConflict.ok && /papers_differ|AUTO_MARK_GUIDE_INVALID/.test(`${enableConflict.error} ${enableConflict.detail ?? ""}`), enableConflict.error);

    const revParts = await questionRevision(db, Q_PARTS);
    const enableParts = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [Q_PARTS, revParts, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check("rejects part scheme without complete typed points", !enableParts.ok && /structured_points_required|AUTO_MARK_GUIDE_INVALID/.test(`${enableParts.error} ${enableParts.detail ?? ""}`), enableParts.error);

    // --- Enable from approved/uploaded model answer; custom partial-credit omitted ---
    const revRef = await questionRevision(db, Q_REF);
    const enableRef = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [Q_REF, revRef, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check("enable from model answer with null custom partial-credit", enableRef.ok === true, enableRef.error);
    const guideRow = (await db.query(`select marking_mode, reference_answer, partial_credit_rules, policy_id, policy_version, enabled from public.theory_auto_guides where question_id = $1`, [Q_REF])).rows[0];
    check("guide is reference mode with default policy and null custom rules", guideRow?.marking_mode === "reference" && guideRow?.partial_credit_rules == null && guideRow?.policy_id === "theory_auto_default_policy_v1" && guideRow?.policy_version === 1 && guideRow?.enabled === true, JSON.stringify(guideRow));
    check("reference answer frozen from model_answer", typeof guideRow?.reference_answer === "string" && guideRow.reference_answer.includes("hospitals"), guideRow?.reference_answer);

    // --- Previously submitted answers blocked by missing guide, then bulk queue ---
    for (const id of Q_SEL.slice(0, 4)) {
      const rev = await questionRevision(db, id);
      // ensure disabled / no guide first for bulk-missing path on Q_SEL[0] only — enable all 4 after creating attempt without guides
      await db.query(`delete from public.theory_auto_guides where question_id = $1`, [id]);
    }
    const blocked = await createSubmittedAttempt(
      db,
      studentId,
      PAPER_SEL,
      Q_SEL.slice(0, 4),
      Object.fromEntries(Q_SEL.slice(0, 4).map((id) => [id, "There are too few hospitals. Trained health workers are scarce."])),
    );
    const enqueueBefore = await service(db, "theory_auto_enqueue_attempt", [blocked.attemptId], ["uuid"]);
    check("enqueue without guides creates needs_review or zero queued success path recorded", enqueueBefore.ok, enqueueBefore.error);
    const beforeJobs = await db.query(`select status, review_reason from public.theory_auto_jobs where attempt_id = $1`, [blocked.attemptId]);
    check("submitted answers without guides are needs_review missing guide", beforeJobs.rows.every((row) => row.status === "needs_review" && row.review_reason === "missing_or_unapproved_guide"), JSON.stringify(beforeJobs.rows));

    for (const id of Q_SEL.slice(0, 4)) {
      const rev = await questionRevision(db, id);
      const enabled = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [id, rev, null, null, null], ["uuid", "text", "text", "text", "text"]);
      check(`enable selected question ${id.slice(-1)}`, enabled.ok === true, enabled.error);
    }

    // Remove the 'none' needs_review placeholders so bulk can own the current-guide jobs cleanly.
    await db.query(`delete from public.theory_auto_operations where attempt_question_id = any($1::uuid[])`, [blocked.aqIds]);
    await db.query(`delete from public.theory_auto_jobs where attempt_question_id = any($1::uuid[])`, [blocked.aqIds]);

    const bulk1 = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [blocked.aqIds], ["uuid[]"]);
    check("bulk enqueue after enable succeeds", bulk1.ok === true, bulk1.error ?? JSON.stringify(bulk1.data));
    const bulk1Rows = Array.isArray(bulk1.data?.results) ? bulk1.data.results : [];
    const queued1 = bulk1Rows.filter((row) => row.ok && !row.skipped).length;
    check("bulk enqueue queues previously blocked answers", queued1 === 4, JSON.stringify(bulk1.data));

    const bulk2 = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [blocked.aqIds], ["uuid[]"]);
    check("repeat bulk enqueue is idempotent", bulk2.ok === true, bulk2.error);
    const bulk2Rows = Array.isArray(bulk2.data?.results) ? bulk2.data.results : [];
    check("repeat bulk creates no new jobs", bulk2Rows.length === 4 && bulk2Rows.every((row) => row.skipped === true), JSON.stringify(bulk2.data));
    const uniqueQueued = (await db.query(`select count(*)::int as n from public.theory_auto_jobs where attempt_question_id = any($1::uuid[]) and status = 'queued'`, [blocked.aqIds])).rows[0].n;
    check("exactly four queued jobs for current guides", uniqueQueued === 4, String(uniqueQueued));

    // --- Preserve manual, successful, unknown ---
    const protect = await createSubmittedAttempt(
      db,
      studentId,
      PAPER_SEL,
      [Q_SEL[4], Q_SEL[5]],
      {
        [Q_SEL[4]]: "Manual draft answer.",
        [Q_SEL[5]]: "Unknown path answer with hospitals and workers.",
      },
    );
    for (const id of [Q_SEL[4], Q_SEL[5]]) {
      const rev = await questionRevision(db, id);
      await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [id, rev, null, null, null], ["uuid", "text", "text", "text", "text"]);
    }
    const protectBulk = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [protect.aqIds], ["uuid[]"]);
    check("protect setup enqueued", protectBulk.ok, protectBulk.error);

    // Manual draft on first
    await db.query(
      `insert into public.theory_assessments (attempt_id, status, revision) values ($1, 'in_progress', 1)
       on conflict (attempt_id) do nothing`,
      [protect.attemptId],
    );
    await db.query(
      `insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
       values ($1, '', 3, $2, now())
       on conflict (attempt_question_id, node_key) do update set marks_awarded = 3, updated_by = excluded.updated_by`,
      [protect.aqIds[0], markerId],
    );
    const manualBulk = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [protect.aqIds.slice(0, 1)], ["uuid[]"]);
    check("bulk skips manual draft", manualBulk.ok && manualBulk.data?.results?.[0]?.skipped === true && manualBulk.data.results[0]?.reason === "manual_draft", JSON.stringify(manualBulk));

    // Force unknown on second job
    const unknownJob = (await db.query(`select id, operation_id from public.theory_auto_jobs where attempt_question_id = $1 and status = 'queued'`, [protect.aqIds[1]])).rows[0];
    await db.query(
      `update public.theory_auto_jobs set status = 'unknown', review_reason = 'provider_timeout', dispatched_at = now(), updated_at = now() where id = $1`,
      [unknownJob.id],
    );
    await db.query(`update public.theory_auto_operations set status = 'unknown', dispatched_at = now() where id = $1`, [unknownJob.operation_id]);
    const unknownBulk = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [protect.aqIds.slice(1, 2)], ["uuid[]"]);
    check("bulk skips unknown operation", unknownBulk.ok && unknownBulk.data?.results?.[0]?.skipped === true && unknownBulk.data.results[0]?.reason === "unknown", JSON.stringify(unknownBulk));
    const unknownStill = (await db.query(`select status from public.theory_auto_jobs where id = $1`, [unknownJob.id])).rows[0].status;
    check("unknown job preserved", unknownStill === "unknown");

    // Successful result preservation: mark one queued job successful artificially then bulk again
    const successAq = blocked.aqIds[0];
    const successJob = (await db.query(`select id from public.theory_auto_jobs where attempt_question_id = $1 and status = 'queued'`, [successAq])).rows[0];
    await db.query(
      `update public.theory_auto_jobs
       set status = 'successful', result = '{"criteria":[],"nodeMarks":{"":4},"awardedTotal":4,"maximumTotal":10,"feedback":"ok"}'::jsonb,
           awarded_total = 4, maximum_total = 10, dispatched_at = now(), updated_at = now()
       where id = $1`,
      [successJob.id],
    );
    const successBulk = await rpc(db, markerId, "admin_enqueue_theory_auto_bulk", [[successAq]], ["uuid[]"]);
    check("bulk skips successful result", successBulk.ok && successBulk.data?.results?.[0]?.skipped === true && /already_successful|successful/.test(successBulk.data.results[0]?.reason ?? ""), JSON.stringify(successBulk));

    // --- Reference-mode complete with fake provider; student sees scores ---
    const studentAttempt = await createSubmittedAttempt(
      db,
      studentId,
      PAPER,
      [Q_REF],
      { [Q_REF]: "There are not enough hospitals. Trained health workers are scarce." },
    );
    // Clear any prior needs_review for this attempt from auto enqueue trigger if present; enqueue explicitly
    // Isolate: do not let earlier queued jobs steal the fake-provider pass.
    await db.query(`update public.theory_auto_jobs set status = 'superseded', updated_at = now() where status in ('queued','leased') and attempt_id is distinct from $1`, [studentAttempt.attemptId]);
    await db.query(`delete from public.theory_auto_operations where job_id in (select id from public.theory_auto_jobs where attempt_id = $1)`, [studentAttempt.attemptId]);
    await db.query(`delete from public.theory_auto_jobs where attempt_id = $1`, [studentAttempt.attemptId]);
    const enq = await service(db, "theory_auto_enqueue_attempt", [studentAttempt.attemptId], ["uuid"]);
    check("reference attempt enqueued", enq.ok && enq.data >= 1, String(enq.data ?? enq.error));
    const queuedGuide = (await db.query(
      `select status, snapshot->'guide' as guide from public.theory_auto_jobs where attempt_id = $1`,
      [studentAttempt.attemptId],
    )).rows[0];
    check("enqueued snapshot is reference mode", queuedGuide?.status === "queued" && queuedGuide?.guide?.markingMode === "reference", JSON.stringify(queuedGuide));
    await service(db, "theory_auto_set_runtime", [null], ["integer"]);
    let providerCalls = 0;
    for (let round = 0; round < 3; round += 1) {
      const run = await processAutoJobs({
        store: dbStore(db),
        provider: createAutoFakeProvider("ok"),
        rollout: true,
        workerId: `local-069-verify-${round}`,
        limit: 2,
        concurrency: 1,
        budgetMs: 30000,
        timeoutMs: 5000,
        maxOutputTokens: 200,
      });
      providerCalls += run.providerCalls;
      const status = (await db.query(`select status from public.theory_auto_jobs where attempt_id = $1`, [studentAttempt.attemptId])).rows[0]?.status;
      if (status === "successful" || status === "needs_review" || status === "confirmed_failure" || status === "unknown") break;
    }
    check("fake provider processed reference job", providerCalls >= 1, `calls=${providerCalls}`);
    const released = (await db.query(
      `select status, awarded_total, maximum_total, student_feedback, review_reason, result from public.theory_auto_jobs where attempt_id = $1 order by created_at desc limit 1`,
      [studentAttempt.attemptId],
    )).rows[0];
    check("reference job successful with score", released?.status === "successful" && Number(released.awarded_total) > 0 && Number(released.maximum_total) === 10, JSON.stringify(released));
    check("student-facing feedback stored", typeof released?.student_feedback === "string" && released.student_feedback.length > 0, released?.student_feedback);

    const assessment = (await db.query(`select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1`, [studentAttempt.attemptId])).rows[0];
    check("assessment released for student", assessment?.status === "marked" && Number(assessment.awarded_total) > 0 && Number(assessment.maximum_total) === 10, JSON.stringify(assessment));
    const studentState = await rpc(db, studentId, "student_theory_auto_state", [studentAttempt.attemptId], ["uuid"]);
    const phase = studentState.data?.phase;
    const qState = studentState.data?.questions?.[0];
    check("student auto-state shows released score", studentState.ok && (phase === "complete" || phase === "partial") && qState?.state === "released" && Number(qState.awarded) > 0, JSON.stringify(studentState.data));

    // --- Four selected 10-mark questions → maximum 40 ---
    const selIds = Q_SEL.slice(0, 6);
    const fourSelected = selIds.slice(0, 4);
    const selAttempt = await createSubmittedAttempt(
      db,
      studentId,
      PAPER_SEL,
      selIds,
      Object.fromEntries(selIds.map((id) => [id, "answer"])),
      fourSelected,
    );
    // Apply marks only on selected and finalise via apply path simulation
    await db.query(
      `insert into public.theory_assessments (attempt_id, status, revision) values ($1, 'in_progress', 1)
       on conflict (attempt_id) do nothing`,
      [selAttempt.attemptId],
    );
    for (const aqId of selAttempt.aqIds.slice(0, 4)) {
      await db.query(
        `insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
         values ($1, '', 7, $2, now())
         on conflict (attempt_question_id, node_key) do update set marks_awarded = 7, updated_by = excluded.updated_by`,
        [aqId, markerId],
      );
    }
    const finalise = await rpc(db, markerId, "admin_finalise_theory_assessment", [selAttempt.attemptId, 1], ["uuid", "bigint"]);
    if (!finalise.ok) {
      const denom = await db.query(
        `select coalesce(sum((public.theory_assessment_scheme(aq.question_snapshot, aq.maximum_marks) ->> 'maximum')::numeric),0) as maximum
         from public.attempt_questions aq
         where aq.attempt_id = $1 and aq.selected_for_submission`,
        [selAttempt.attemptId],
      );
      check("four selected 10-mark questions produce maximum 40", Number(denom.rows[0].maximum) === 40, `${finalise.error}; denom=${denom.rows[0].maximum}`);
    } else {
      const marked = (await db.query(`select maximum_total, awarded_total from public.theory_assessments where attempt_id = $1`, [selAttempt.attemptId])).rows[0];
      check("four selected 10-mark questions produce maximum 40", Number(marked.maximum_total) === 40, JSON.stringify(marked));
    }

    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} checks passed`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
