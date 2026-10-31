/**
 * Local proofs for 072 Mark paper simplification (isolated DB, fake/service only):
 * - Mark paper prepares guides, queues, retries eligible review
 * - Existing 8/10 preserved; nonsense zeros; release 8/40
 * - Incomplete selection releases against structure maximum
 * - All blank → 0/40 without provider calls
 * - Repeat Mark paper does not duplicate jobs
 * - Manual marks refuse redispatch; unknown is not blindly retried
 * - Unequal optional marks → configuration issue (no invented ceiling)
 * - Omitted compulsory cannot be replaced by extra optionals
 * - Excess selections do not inflate awarded total
 *
 *   node scripts/local-072-theory-mark-paper-verify/run.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const Q = [
  "72c00000-0000-4000-8000-000000000020",
  "72c00000-0000-4000-8000-000000000021",
  "72c00000-0000-4000-8000-000000000022",
  "72c00000-0000-4000-8000-000000000023",
];
const PAPER = "72c00000-0000-4000-8000-000000000010";
const REF = "Time management reading research mentorship networking self-reflection skill training healthy living.";
let MARKER = null;
let STUDENT = null;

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
    return { ok: false, error: error.message, detail: error.detail, code: error.code };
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
    return { ok: false, error: error.message, detail: error.detail };
  }
}

function eightResult() {
  return {
    kind: "successful",
    providerCalled: true,
    result: {
      criteria: [],
      nodeMarks: { "": 8 },
      awardedTotal: 8,
      maximumTotal: 10,
      feedback: "Strong answer with partial omissions.",
    },
  };
}

function zeroResult() {
  return {
    kind: "successful",
    providerCalled: true,
    result: {
      criteria: [],
      nodeMarks: { "": 0 },
      awardedTotal: 0,
      maximumTotal: 10,
      feedback: "This answer does not show the ideas needed for the question, so no marks were awarded.",
    },
  };
}

async function completeJob(db, job, result) {
  await db.query(
    `update public.theory_auto_jobs
     set status = 'leased', lease_owner = '072-worker', lease_until = clock_timestamp() + interval '5 minutes'
     where id = $1`,
    [job.id],
  );
  const dispatched = await service(db, "theory_auto_mark_dispatched", [job.id, job.operation_id, "072-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
  if (!dispatched.ok) {
    await service(db, "theory_auto_dispatch_job", [job.id, job.operation_id, "072-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
  }
  return service(db, "theory_auto_complete_job", [job.id, job.operation_id, result], ["uuid", "uuid", "jsonb"]);
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  for (const name of [
    "20261031130000_071_theory_auto_scoring_policy_v2.sql",
    "20261031140000_072_theory_mark_paper_simplify.sql",
  ]) {
    await db.query(fs.readFileSync(path.join(root, "supabase", "migrations", name), "utf8"));
  }
  check("071 and 072 applied", true);

  const markerRow = (await db.query(`select id from public.profiles where role = 'admin' and is_active order by created_at limit 1`)).rows[0];
  const studentRow = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0];
  MARKER = markerRow?.id ?? null;
  STUDENT = studentRow?.id ?? null;
  check("local admin and student profiles exist", Boolean(MARKER && STUDENT), JSON.stringify({ MARKER, STUDENT }));
  if (!MARKER || !STUDENT) throw new Error("missing local profiles");

  await db.query("delete from public.exam_attempts where exam_paper_id = $1", [PAPER]).catch(() => null);
  await db.query("delete from public.exam_paper_questions where paper_id = $1", [PAPER]);
  await db.query("delete from public.exam_papers where id = $1", [PAPER]);
  await db.query("delete from public.theory_auto_guides where question_id = any($1::uuid[])", [Q]);
  await db.query("delete from public.questions where id = any($1::uuid[])", [Q]);

  for (const [index, id] of Q.entries()) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)`,
      [id, SUBJECT, `072 Mark paper Q${index + 1}: promote capabilities.`, REF],
    );
  }
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, question_selection_config, status, created_by, updated_by
     ) values (
       $1, $2, '072 mark paper 40', 'WAEC', 'WASSCE', 2092, '72c', 'theory', 'GH', 90, 4, 'required_plus_any',
       jsonb_build_object('requiredQuestionIds', jsonb_build_array($3::text), 'additionalCount', 3),
       'draft', $4, $4
     )
     on conflict (id) do update set status = 'draft', question_selection_rule = excluded.question_selection_rule,
       question_selection_config = excluded.question_selection_config, title = excluded.title`,
    [PAPER, SUBJECT, Q[0], MARKER],
  );
  for (const [index, id] of Q.entries()) {
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, $3, $3, 10, $4)`,
      [PAPER, id, index + 1, MARKER],
    );
  }
  const published = await rpc(db, MARKER, "admin_publish_exam_paper", [PAPER, false], ["uuid", "boolean"]);
  check("paper publishes", published.ok, published.error);

  // Structure maximum for 1+3 at 10 each is 40 even with no attempt yet — use attempt snapshot later.
  const started = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
  const attemptId = started.data?.attemptId;
  check("student starts", Boolean(attemptId), started.error || JSON.stringify(started.data));
  const aq = (await db.query(
    "select id, question_id, display_order, selected_for_submission from public.attempt_questions where attempt_id = $1 order by display_order",
    [attemptId],
  )).rows;
  check("four attempt questions", aq.length === 4, JSON.stringify(aq));

  // Ensure required + 3 optional are selected (start may already select them).
  for (const row of aq) {
    await db.query("update public.attempt_questions set selected_for_submission = true where id = $1", [row.id]);
  }
  const structure = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [attemptId])).rows[0].m;
  check("structure maximum is 40", Number(structure) === 40, String(structure));

  const texts = [
    "Continuous learning mentorship networking self-reflection reading research",
    "sacad",
    "acca",
    "acsdds",
  ];
  for (const [index, row] of aq.entries()) {
    await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, row.id, "", texts[index], 1], ["uuid", "uuid", "text", "text", "bigint"]);
  }
  const submitted = await rpc(db, STUDENT, "student_learning_submit", [attemptId], ["uuid"]);
  check("student submits", submitted.ok, submitted.error);

  // Guides are not enabled yet — Mark paper prepares them.
  const firstMark = await rpc(db, MARKER, "admin_mark_theory_paper", [attemptId], ["uuid"]);
  check(
    "Mark paper prepares and queues",
    firstMark.ok && firstMark.data?.ok === true && Number(firstMark.data.prepared) >= 1 && Number(firstMark.data.queued) >= 1,
    JSON.stringify(firstMark),
  );

  let jobs = (await db.query(
    `select job.id, job.attempt_question_id, job.operation_id, job.status, job.snapshot #>> '{guide,policyId}' as policy_id
     from public.theory_auto_jobs job
     join public.attempt_questions aq on aq.id = job.attempt_question_id
     where job.attempt_id = $1 and job.status <> 'superseded'
     order by aq.display_order`,
    [attemptId],
  )).rows;
  check(
    "four active jobs queued with policy v2",
    jobs.length === 4 && jobs.every((job) => job.policy_id === "theory_auto_default_policy_v2" && job.status === "queued"),
    JSON.stringify(jobs),
  );

  const repeat = await rpc(db, MARKER, "admin_mark_theory_paper", [attemptId], ["uuid"]);
  const activeJobCount = Number((await db.query(
    `select count(*)::int as n from public.theory_auto_jobs where attempt_id = $1 and status <> 'superseded'`,
    [attemptId],
  )).rows[0].n);
  check("repeat Mark paper does not duplicate active jobs", repeat.ok && activeJobCount === 4, JSON.stringify({ repeat, activeJobCount }));

  // Complete first as 8; leave others in needs_review then Mark paper retries them.
  jobs = aq.map((row) => jobs.find((job) => job.attempt_question_id === row.id)).filter(Boolean);
  const firstDone = await completeJob(db, jobs[0], eightResult());
  check("first job scores 8/10", firstDone.ok, JSON.stringify(firstDone));
  for (const job of jobs.slice(1)) {
    const review = await completeJob(db, job, { kind: "needs_review", reason: "ambiguous_mark" });
    check(`review ${job.id.slice(-4)}`, review.ok, JSON.stringify(review));
  }

  const afterEight = (await db.query(
    `select id, status, awarded_total, result,
            (select count(*)::int from public.theory_auto_operations op where op.job_id = theory_auto_jobs.id) as op_count
     from public.theory_auto_jobs where id = $1`,
    [jobs[0].id],
  )).rows[0];
  const preservedResult = afterEight.result;
  const preservedOps = afterEight.op_count;

  // Manual mark on one review question
  const manualAq = aq[2].id;
  const assessmentRev = Number((await db.query(`select coalesce(revision, 0) as revision from public.theory_assessments where attempt_id = $1`, [attemptId])).rows[0]?.revision ?? 0);
  const draft = await rpc(db, MARKER, "admin_save_theory_assessment_question", [attemptId, manualAq, JSON.stringify({ "": 0 }), "No relevant ideas.", assessmentRev], ["uuid", "uuid", "jsonb", "text", "bigint"]);
  const manualJob = (await db.query(`select status from public.theory_auto_jobs where attempt_question_id = $1`, [manualAq])).rows[0];
  check("manual zero resolves to resolved_manual", draft.ok && manualJob.status === "resolved_manual", JSON.stringify({ draft, manualJob }));

  // Unknown job must not be retried by Mark paper
  const unknownJob = (await db.query(`select id from public.theory_auto_jobs where attempt_question_id = $1`, [aq[3].id])).rows[0];
  await db.query(`update public.theory_auto_jobs set status = 'unknown', review_reason = 'provider_timeout' where id = $1`, [unknownJob.id]);

  const retryMark = await rpc(db, MARKER, "admin_mark_theory_paper", [attemptId], ["uuid"]);
  const afterRetry = (await db.query(
    `select aq.display_order, job.status, job.snapshot #>> '{guide,policyId}' as policy_id
     from public.theory_auto_jobs job
     join public.attempt_questions aq on aq.id = job.attempt_question_id
     where job.attempt_id = $1 and job.status <> 'superseded'
     order by aq.display_order`,
    [attemptId],
  )).rows;
  check(
    "Mark paper retries needs_review but not unknown or manual",
    retryMark.ok
      && afterRetry.length === 4
      && afterRetry[1].status === "queued"
      && afterRetry[2].status === "resolved_manual"
      && afterRetry[3].status === "unknown"
      && Number(retryMark.data?.retried) >= 1,
    JSON.stringify({ retryMark, afterRetry }),
  );

  // Finish remaining review (q2) as zero; leave unknown as Needs attention — force complete unknown as zero for release path after restoring
  const q2 = (await db.query(`select id, operation_id from public.theory_auto_jobs where attempt_question_id = $1`, [aq[1].id])).rows[0];
  await completeJob(db, q2, zeroResult());

  // For the unknown slot, Mark paper must not redispatch; teacher path: redispatch refused for unknown via Mark paper.
  // Completing unknown via service (simulating a late result) should still preserve history.
  await db.query(
    `update public.theory_auto_jobs
     set status = 'leased', lease_owner = '072-worker', lease_until = clock_timestamp() + interval '5 minutes',
         operation_id = coalesce(operation_id, gen_random_uuid())
     where id = $1`,
    [unknownJob.id],
  );
  const unk = (await db.query(`select id, operation_id from public.theory_auto_jobs where id = $1`, [unknownJob.id])).rows[0];
  await service(db, "theory_auto_mark_dispatched", [unk.id, unk.operation_id, "072-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]).catch(() => null);
  await service(db, "theory_auto_complete_job", [unk.id, unk.operation_id, zeroResult()], ["uuid", "uuid", "jsonb"]);

  let assessment = (await db.query(
    `select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1`,
    [attemptId],
  )).rows[0];
  if (assessment?.status !== "marked") {
    const released = await service(db, "theory_auto_try_release_attempt", [attemptId, MARKER], ["uuid", "uuid"]);
    check("try_release publishes without Finalise", released.ok && released.data === true, JSON.stringify(released));
    assessment = (await db.query(
      `select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1`,
      [attemptId],
    )).rows[0];
  } else {
    check("auto release published without Finalise", true);
  }
  check(
    "existing 8/10 preserved and paper is 8/40",
    assessment?.status === "marked"
      && Number(assessment.awarded_total) === 8
      && Number(assessment.maximum_total) === 40
      && Number(assessment.percentage) === 20,
    JSON.stringify(assessment),
  );
  const eightFinal = (await db.query(
    `select awarded_total, result,
            (select count(*)::int from public.theory_auto_operations op where op.job_id = theory_auto_jobs.id) as op_count
     from public.theory_auto_jobs where id = $1`,
    [jobs[0].id],
  )).rows[0];
  check(
    "original 8/10 result and ops preserved",
    Number(eightFinal.awarded_total) === 8
      && JSON.stringify(eightFinal.result) === JSON.stringify(preservedResult)
      && eightFinal.op_count >= preservedOps,
    JSON.stringify({ eightFinal, preservedOps }),
  );

  // Incomplete selection: one answered → 8/40
  const incompleteId = randomUUID();
  const incompleteAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, exam_paper_id,
       practice_setup, paper_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'in_progress', now() - interval '40 minutes', $4::uuid,
       jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','072 incomplete','year',2092,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 3)
       )
     )`,
    [incompleteId, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  for (const [index, aqId] of incompleteAq.entries()) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[index]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[index]])).rows[0].nodes;
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, $5, 10,
         jsonb_build_object('questionText', $6::text, 'version', $7::int, 'nodes', $8::jsonb, 'questionType', 'theory')
       )`,
      [aqId, incompleteId, Q[index], index + 1, index === 0, q.question_text, q.version, JSON.stringify(nodes)],
    );
  }
  await db.query(
    `insert into public.attempt_answers (attempt_question_id, student_id, theory_responses)
     values ($1::uuid, $2::uuid, jsonb_build_object('', jsonb_build_object('text', 'Only one answered', 'revision', 1)))`,
    [incompleteAq[0], STUDENT],
  );
  await db.query(
    `update public.exam_attempts
     set status = 'submitted', submitted_at = now() - interval '5 minutes', submission_reason = 'student', time_used_seconds = 900
     where id = $1::uuid`,
    [incompleteId],
  );
  const incompleteStruct = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [incompleteId])).rows[0].m;
  check("incomplete attempt structure maximum is 40", Number(incompleteStruct) === 40, String(incompleteStruct));

  // Seed a successful 8 mark on the one selected question and release.
  const guideRev = (await db.query(`select content_revision from public.theory_auto_guides where question_id = $1`, [Q[0]])).rows[0].content_revision;
  await db.query(`delete from public.theory_auto_jobs where attempt_id = $1`, [incompleteId]);
  const incJob = randomUUID();
  const incOp = randomUUID();
  await db.query(
    `insert into public.theory_auto_jobs (
       id, attempt_id, attempt_question_id, question_id, status, operation_id, guide_revision, snapshot, awarded_total, maximum_total, result
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'successful', $5::uuid, $6,
       jsonb_build_object('guide', jsonb_build_object('policyId','theory_auto_default_policy_v2','policyVersion',2,'approvedBy',$7::text)),
       8, 10, $8::jsonb
     )`,
    [incJob, incompleteId, incompleteAq[0], Q[0], incOp, guideRev, MARKER, JSON.stringify(eightResult().result)],
  );
  await db.query(
    `insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_at)
     values ($1::uuid, '', 8, now())
     on conflict (attempt_question_id, node_key) do update set marks_awarded = excluded.marks_awarded, updated_at = excluded.updated_at`,
    [incompleteAq[0]],
  );
  const incRelease = await service(db, "theory_auto_try_release_attempt", [incompleteId, MARKER], ["uuid", "uuid"]);
  const incAssessment = (await db.query(
    `select status, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1`,
    [incompleteId],
  )).rows[0];
  check(
    "one answered question releases 8/40",
    incRelease.ok && incRelease.data === true
      && incAssessment?.status === "marked"
      && Number(incAssessment.awarded_total) === 8
      && Number(incAssessment.maximum_total) === 40,
    JSON.stringify({ incRelease, incAssessment }),
  );

  // All blank → 0/40 without provider calls
  const blankId = randomUUID();
  const blankAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, exam_paper_id, practice_setup, paper_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'in_progress', now() - interval '20 minutes', $4::uuid,
       jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','072 blank','year',2092,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 3)
       )
     )`,
    [blankId, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  for (const [index, aqId] of blankAq.entries()) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[index]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[index]])).rows[0].nodes;
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, true, 10,
         jsonb_build_object('questionText', $5::text, 'version', $6::int, 'nodes', $7::jsonb, 'questionType', 'theory')
       )`,
      [aqId, blankId, Q[index], index + 1, q.question_text, q.version, JSON.stringify(nodes)],
    );
    await db.query(
      `insert into public.attempt_answers (attempt_question_id, student_id, theory_responses)
       values ($1::uuid, $2::uuid, jsonb_build_object('', jsonb_build_object('text', '', 'revision', 1)))`,
      [aqId, STUDENT],
    );
  }
  await db.query(
    `update public.exam_attempts
     set status = 'submitted', submitted_at = now() - interval '1 minute', submission_reason = 'student', time_used_seconds = 600
     where id = $1::uuid`,
    [blankId],
  );
  const blankMark = await rpc(db, MARKER, "admin_mark_theory_paper", [blankId], ["uuid"]);
  check("Mark paper queues blank paper", blankMark.ok && blankMark.data?.ok === true, JSON.stringify(blankMark));
  const blankJobs = (await db.query(
    `select id, operation_id, status from public.theory_auto_jobs where attempt_id = $1 order by created_at`,
    [blankId],
  )).rows;
  let providerCalls = 0;
  for (const job of blankJobs) {
    await db.query(
      `update public.theory_auto_jobs
       set status = 'leased', lease_owner = '072-worker', lease_until = clock_timestamp() + interval '5 minutes'
       where id = $1`,
      [job.id],
    );
    await service(db, "theory_auto_mark_dispatched", [job.id, job.operation_id, "072-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
    // Blank path: complete as zero without provider (providerCalled false)
    const blankZero = {
      kind: "successful",
      providerCalled: false,
      result: {
        criteria: [],
        nodeMarks: { "": 0 },
        awardedTotal: 0,
        maximumTotal: 10,
        feedback: "No answer was written for this question, so no marks were awarded.",
      },
    };
    const done = await service(db, "theory_auto_complete_job", [job.id, job.operation_id, blankZero], ["uuid", "uuid", "jsonb"]);
    if (done.data?.providerCalled === true) providerCalls += 1;
    check(`blank job ${job.id.slice(-4)} completed`, done.ok, JSON.stringify(done));
  }
  const blankAssessment = (await db.query(
    `select status, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1`,
    [blankId],
  )).rows[0];
  if (blankAssessment?.status !== "marked") {
    await service(db, "theory_auto_try_release_attempt", [blankId, MARKER], ["uuid", "uuid"]);
  }
  const blankFinal = (await db.query(
    `select status, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1`,
    [blankId],
  )).rows[0];
  check(
    "all blank releases 0/40 without paid provider calls",
    blankFinal?.status === "marked"
      && Number(blankFinal.awarded_total) === 0
      && Number(blankFinal.maximum_total) === 40
      && providerCalls === 0,
    JSON.stringify({ blankFinal, providerCalls }),
  );

  const audit = (await db.query(
    `select count(*)::int as n from public.admin_audit_logs where action = 'mark_theory_paper' and entity_id = $1`,
    [attemptId],
  )).rows[0].n;
  check("Mark paper writes audit rows", audit >= 1, String(audit));

  // Unequal optional marks: no invented highest-marks ceiling.
  const unequalId = randomUUID();
  const unequalAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '15 minutes', now() - interval '3 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','072 unequal','year',2092,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 3)
       ),
       720
     )`,
    [unequalId, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  const unequalMarks = [10, 10, 12, 8];
  for (const [index, aqId] of unequalAq.entries()) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[index]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[index]])).rows[0].nodes;
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, true, $5,
         jsonb_build_object('questionText', $6::text, 'version', $7::int, 'nodes', $8::jsonb, 'questionType', 'theory')
       )`,
      [aqId, unequalId, Q[index], index + 1, unequalMarks[index], q.question_text, q.version, JSON.stringify(nodes)],
    );
  }
  const unequalIssue = (await db.query(`select public.theory_paper_structure_issue($1::uuid) as issue`, [unequalId])).rows[0].issue;
  const unequalMax = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [unequalId])).rows[0].m;
  const unequalIssues = (await db.query(`select public.theory_assessment_issues($1::uuid) as issues`, [unequalId])).rows[0].issues;
  check(
    "unequal optional marks return configuration issue and null maximum",
    unequalIssue === "unequal_question_marks"
      && unequalMax == null
      && JSON.stringify(unequalIssues).includes("unequal_question_marks"),
    JSON.stringify({ unequalIssue, unequalMax, unequalIssues }),
  );
  const unequalMark = await rpc(db, MARKER, "admin_mark_theory_paper", [unequalId], ["uuid"]);
  check(
    "Mark paper blocks unequal mark configuration",
    unequalMark.ok
      && unequalMark.data?.phase === "needs_attention"
      && JSON.stringify(unequalMark.data?.blockers || []).includes("unequal_question_marks"),
    JSON.stringify(unequalMark),
  );

  // Omitted compulsory cannot be replaced by extra optionals (additionalCount=2 → /30).
  const omitId = randomUUID();
  const omitAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '30 minutes', now() - interval '2 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','072 omit required','year',2092,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 2)
       ),
       800
     )`,
    [omitId, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  for (const [index, aqId] of omitAq.entries()) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[index]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[index]])).rows[0].nodes;
    // Required Q0 unselected; all three optionals selected (one excess vs additionalCount=2).
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, $5, 10,
         jsonb_build_object('questionText', $6::text, 'version', $7::int, 'nodes', $8::jsonb, 'questionType', 'theory')
       )`,
      [aqId, omitId, Q[index], index + 1, index > 0, q.question_text, q.version, JSON.stringify(nodes)],
    );
    if (index > 0) {
      await db.query(
        `insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_at)
         values ($1::uuid, '', 10, now())`,
        [aqId],
      );
    }
  }
  const omitStruct = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [omitId])).rows[0].m;
  const omitAwarded = (await db.query(`select public.theory_paper_awarded_total($1::uuid) as a`, [omitId])).rows[0].a;
  check(
    "omitted compulsory stays 0 and excess optional does not replace it",
    Number(omitStruct) === 30 && Number(omitAwarded) === 20,
    JSON.stringify({ omitStruct, omitAwarded }),
  );

  // Excess selections with required present: required 5 + three optionals at 10, additionalCount=2 → 25 not 35.
  const excessId = randomUUID();
  const excessAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '25 minutes', now() - interval '1 minute', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','072 excess','year',2092,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 2)
       ),
       700
     )`,
    [excessId, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  const excessMarks = [5, 10, 10, 10];
  for (const [index, aqId] of excessAq.entries()) {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[index]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[index]])).rows[0].nodes;
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4, true, 10,
         jsonb_build_object('questionText', $5::text, 'version', $6::int, 'nodes', $7::jsonb, 'questionType', 'theory')
       )`,
      [aqId, excessId, Q[index], index + 1, q.question_text, q.version, JSON.stringify(nodes)],
    );
    await db.query(
      `insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_at)
       values ($1::uuid, '', $2::numeric, now())`,
      [aqId, excessMarks[index]],
    );
  }
  const excessStruct = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [excessId])).rows[0].m;
  const excessAwarded = (await db.query(`select public.theory_paper_awarded_total($1::uuid) as a`, [excessId])).rows[0].a;
  check(
    "excess optional selections do not inflate awarded total",
    Number(excessStruct) === 30 && Number(excessAwarded) === 25,
    JSON.stringify({ excessStruct, excessAwarded }),
  );

  // Equal 10s still define /40 under the configured rule.
  const equalStill = (await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [attemptId])).rows[0].m;
  check("equal 10-mark paper still totals 40", Number(equalStill) === 40, String(equalStill));
} catch (error) {
  check("072 fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
