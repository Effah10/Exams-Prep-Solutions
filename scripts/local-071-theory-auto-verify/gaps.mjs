/**
 * Local proofs for 071 gaps (isolated DB, fake/service only — no paid calls):
 * - existing v1 guides keep v1 on re-enable; redispatch keeps frozen policy unless opted in
 * - redispatch refused when human marks exist
 * - mixed auto + manual marks release without Finalise
 * - existing-paper style: preserve 8/10 + ops; three valid zeros → 8/40
 * - students cannot invoke resolve_manual; incomplete selection blocks release
 * - audited guide upgrade to v2 applies only to future submissions
 *
 *   node scripts/local-071-theory-auto-verify/gaps.mjs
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
  "71c00000-0000-4000-8000-000000000020",
  "71c00000-0000-4000-8000-000000000021",
  "71c00000-0000-4000-8000-000000000022",
  "71c00000-0000-4000-8000-000000000023",
];
const PAPER = "71c00000-0000-4000-8000-000000000010";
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

function zeroResult(maximum = 10) {
  return {
    kind: "successful",
    providerCalled: true,
    result: {
      criteria: [],
      nodeMarks: { "": 0 },
      awardedTotal: 0,
      maximumTotal: maximum,
      feedback: "This answer does not show the ideas needed for the question, so no marks were awarded.",
    },
  };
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

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const migration = fs.readFileSync(path.join(root, "supabase", "migrations", "20261031130000_071_theory_auto_scoring_policy_v2.sql"), "utf8");
  await db.query(migration);
  check("071 reapplied", true);

  const markerRow = (await db.query(`select id from public.profiles where role = 'admin' and is_active order by created_at limit 1`)).rows[0];
  const studentRow = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0];
  MARKER = markerRow?.id ?? null;
  STUDENT = studentRow?.id ?? null;
  check("local admin and student profiles exist", Boolean(MARKER && STUDENT), JSON.stringify({ MARKER, STUDENT }));
  if (!MARKER || !STUDENT) throw new Error("missing local profiles");

  const studentResolve = await as(
    db,
    STUDENT,
    "select public.theory_auto_resolve_manual_question($1::uuid, $2::uuid, $3::uuid) as value",
    [randomUUID(), randomUUID(), STUDENT],
  );
  check(
    "student cannot invoke theory_auto_resolve_manual_question",
    !studentResolve.ok && /permission denied|42501/i.test(String(studentResolve.error || "")),
    JSON.stringify(studentResolve),
  );

  // Clean previous fixture rows
  await db.query("delete from public.exam_attempts where id in (select id from public.exam_attempts where exam_paper_id = $1)", [PAPER]).catch(() => null);
  await db.query("delete from public.exam_attempts where exam_paper_id = $1", [PAPER]).catch(() => null);
  await db.query("delete from public.exam_paper_questions where paper_id = $1", [PAPER]);
  await db.query("delete from public.exam_papers where id = $1", [PAPER]);
  await db.query("delete from public.theory_auto_guides where question_id = any($1::uuid[])", [Q]);
  await db.query("delete from public.questions where id = any($1::uuid[])", [Q]);

  for (const [index, id] of Q.entries()) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)`,
      [id, SUBJECT, `071 gaps Q${index + 1}: promote capabilities.`, REF],
    );
  }
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
     ) values ($1, $2, '071 gaps 40-mark', 'WAEC', 'WASSCE', 2091, '71c', 'theory', 'GH', 90, 4, 'answer_all', 'draft', $3, $3)
     on conflict (id) do update set status = 'draft', title = excluded.title`,
    [PAPER, SUBJECT, MARKER],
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

  // Enable first question as v2 (new), then force guide 0 to v1 to prove re-enable preserves v1
  for (const id of Q) {
    const rev = (await db.query(
      `select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id)) as revision
       from public.questions q where q.id = $1`,
      [id],
    )).rows[0].revision;
    const enabled = await rpc(db, MARKER, "admin_enable_theory_auto_from_bank", [id, rev, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check(`enable ${id.slice(-1)}`, enabled.ok, enabled.error || JSON.stringify(enabled.data));
  }
  await db.query(
    `update public.theory_auto_guides
     set policy_id = 'theory_auto_default_policy_v1', policy_version = 1
     where question_id = $1`,
    [Q[0]],
  );
  const rev0 = (await db.query(
    `select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id)) as revision
     from public.questions q where q.id = $1`,
    [Q[0]],
  )).rows[0].revision;
  const reenable = await rpc(db, MARKER, "admin_enable_theory_auto_from_bank", [Q[0], rev0, null, null, null], ["uuid", "text", "text", "text", "text"]);
  const guide0 = (await db.query("select policy_id, policy_version from public.theory_auto_guides where question_id = $1", [Q[0]])).rows[0];
  check("re-enable preserves existing v1 policy", reenable.ok && guide0.policy_id === "theory_auto_default_policy_v1" && Number(guide0.policy_version) === 1, JSON.stringify({ reenable, guide0 }));

  const started = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
  const attemptId = started.data?.attemptId;
  check("student starts", Boolean(attemptId), started.error || JSON.stringify(started.data));
  const aq = (await db.query(
    "select id, question_id, display_order from public.attempt_questions where attempt_id = $1 and selected_for_submission order by display_order",
    [attemptId],
  )).rows;
  check("four selected answers", aq.length === 4, JSON.stringify(aq));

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

  let jobs = (await db.query(
    "select id, attempt_question_id, operation_id, status, snapshot from public.theory_auto_jobs where attempt_id = $1 order by created_at",
    [attemptId],
  )).rows;
  if (jobs.length < 4) {
    const enq = await rpc(db, MARKER, "admin_enqueue_theory_auto_bulk", [aq.map((row) => row.id)], ["uuid[]"]);
    check("bulk enqueue", enq.ok, enq.error);
    jobs = (await db.query(
      "select id, attempt_question_id, operation_id, status, snapshot from public.theory_auto_jobs where attempt_id = $1 order by created_at",
      [attemptId],
    )).rows;
  }
  check("four jobs present", jobs.length === 4, jobs.map((j) => j.status).join(","));

  // Freeze v1 policy into first job snapshot explicitly (existing-paper style)
  await db.query(
    `update public.theory_auto_jobs
     set snapshot = jsonb_set(
       jsonb_set(
         jsonb_set(snapshot, '{guide,policyId}', '"theory_auto_default_policy_v1"', true),
         '{guide,policyVersion}', '1', true
       ),
       '{guide,effectivePartialCreditRules}',
       to_jsonb(public.theory_auto_default_policy_text()),
       true
     )
     where id = $1`,
    [jobs[0].id],
  );

  // Align jobs to attempt_question display order
  jobs = aq.map((row) => jobs.find((job) => job.attempt_question_id === row.id)).filter(Boolean);
  check("jobs aligned to question order", jobs.length === 4, String(jobs.length));

  // Claim/dispatch/complete Q1 as 8/10; leave others as needs_review ambiguous_mark
  for (const [index, job] of jobs.entries()) {
    await db.query(
      `update public.theory_auto_jobs
       set status = 'leased', lease_owner = 'gaps-worker', lease_until = clock_timestamp() + interval '5 minutes'
       where id = $1`,
      [job.id],
    );
    const dispatched = await service(db, "theory_auto_mark_dispatched", [job.id, job.operation_id, "gaps-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
    if (!dispatched.ok) {
      await service(db, "theory_auto_dispatch_job", [job.id, job.operation_id, "gaps-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
    }
    if (index === 0) {
      const done = await service(db, "theory_auto_complete_job", [job.id, job.operation_id, eightResult()], ["uuid", "uuid", "jsonb"]);
      check("first job scores 8/10", done.ok && done.data?.ok !== false, JSON.stringify(done));
    } else {
      const review = await service(db, "theory_auto_complete_job", [job.id, job.operation_id, { kind: "needs_review", reason: "ambiguous_mark" }], ["uuid", "uuid", "jsonb"]);
      check(`review job ${index} ambiguous_mark`, review.ok && (review.data?.status === "needs_review" || review.data?.ok !== false), JSON.stringify(review));
    }
  }

  const afterFirst = (await db.query(
    `select job.id, job.status, job.awarded_total, job.result, job.snapshot #>> '{guide,policyId}' as policy_id,
            job.snapshot #>> '{guide,approvedBy}' as approved_by,
            (select count(*)::int from public.theory_auto_operations op where op.job_id = job.id) as op_count,
            (select op.id from public.theory_auto_operations op where op.job_id = job.id order by op.created_at limit 1) as first_op
     from public.theory_auto_jobs job
     join public.attempt_questions aq on aq.id = job.attempt_question_id
     where job.attempt_id = $1
     order by aq.display_order`,
    [attemptId],
  )).rows;
  check("8/10 preserved and ops present", afterFirst[0].status === "successful" && Number(afterFirst[0].awarded_total) === 8 && afterFirst[0].op_count >= 1, JSON.stringify(afterFirst[0]));
  const preservedResult = afterFirst[0].result;
  const preservedOp = afterFirst[0].first_op;
  const preservedOpCount = afterFirst[0].op_count;
  const eightJobId = afterFirst[0].id;

  // Redispatch of a review job without upgrade keeps frozen policy
  const reviewJob = afterFirst[1];
  await db.query(
    `update public.theory_auto_jobs
     set snapshot = jsonb_set(snapshot, '{guide,policyId}', '"theory_auto_default_policy_v1"', true)
     where id = $1`,
    [reviewJob.id],
  );
  const keep = await rpc(db, MARKER, "admin_authorise_theory_auto_redispatch", [reviewJob.id, null], ["uuid", "text"]);
  const keepSnap = (await db.query(`select snapshot #>> '{guide,policyId}' as policy_id, status from public.theory_auto_jobs where id = $1`, [reviewJob.id])).rows[0];
  check("redispatch without upgrade keeps v1 snapshot policy", keep.ok && keepSnap.policy_id === "theory_auto_default_policy_v1" && keepSnap.status === "queued", JSON.stringify({ keep, keepSnap }));

  // Put it back to needs_review for the zero-completion path (new op reserved; complete as zero later)
  const keptJob = (await db.query("select id, operation_id from public.theory_auto_jobs where id = $1", [reviewJob.id])).rows[0];
  await db.query(`update public.theory_auto_jobs set status = 'leased', lease_owner = 'gaps-worker', lease_until = clock_timestamp() + interval '5 minutes' where id = $1`, [keptJob.id]);
  await service(db, "theory_auto_mark_dispatched", [keptJob.id, keptJob.operation_id, "gaps-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
  await service(db, "theory_auto_complete_job", [keptJob.id, keptJob.operation_id, { kind: "needs_review", reason: "ambiguous_mark" }], ["uuid", "uuid", "jsonb"]);

  // Manual mark protection: teacher marks one review question to 0, redispatch must refuse
  const manualAq = aq[2].id;
  const manualJob = (await db.query("select id, status from public.theory_auto_jobs where attempt_question_id = $1", [manualAq])).rows[0];
  const assessmentRev = Number((await db.query("select coalesce(revision, 0) as revision from public.theory_assessments where attempt_id = $1", [attemptId])).rows[0]?.revision ?? 0);
  const draft = await rpc(db, MARKER, "admin_save_theory_assessment_question", [attemptId, manualAq, JSON.stringify({ "": 0 }), "No relevant ideas.", assessmentRev], ["uuid", "uuid", "jsonb", "text", "bigint"]);
  const afterManual = (await db.query("select status, manual_at is not null as manual from public.theory_auto_jobs where id = $1", [manualJob.id])).rows[0];
  check("manual zero resolves job to resolved_manual", draft.ok && afterManual.status === "resolved_manual" && afterManual.manual === true, JSON.stringify({ draft, afterManual }));
  const refused = await rpc(db, MARKER, "admin_authorise_theory_auto_redispatch", [manualJob.id, null], ["uuid", "text"]);
  check("redispatch refused for manually marked answer", !refused.ok && String(refused.error || "").includes("AUTO_MARK_REDISPATCH_REFUSED"), JSON.stringify(refused));

  // Complete remaining review jobs as valid zeros (no paid provider — service complete)
  const remaining = (await db.query(
    `select id, operation_id, status from public.theory_auto_jobs
     where attempt_id = $1 and status = 'needs_review'
     order by created_at`,
    [attemptId],
  )).rows;
  for (const job of remaining) {
    // Redispatch to get a fresh reserved operation, then dispatch+complete zero — still no paid call
    await db.query(
      `update public.theory_auto_jobs
       set snapshot = jsonb_set(snapshot, '{guide,policyId}', '"theory_auto_default_policy_v1"', true)
       where id = $1`,
      [job.id],
    );
    const again = await rpc(db, MARKER, "admin_authorise_theory_auto_redispatch", [job.id, "theory_auto_default_policy_v2"], ["uuid", "text"]);
    check(`explicit v2 upgrade redispatch ${job.id.slice(-4)}`, again.ok && again.data?.policyUpgraded === true, JSON.stringify(again));
    const row = (await db.query("select id, operation_id, snapshot #>> '{guide,policyId}' as policy_id from public.theory_auto_jobs where id = $1", [job.id])).rows[0];
    check(`snapshot upgraded to v2 ${job.id.slice(-4)}`, row.policy_id === "theory_auto_default_policy_v2", JSON.stringify(row));
    await db.query(`update public.theory_auto_jobs set status = 'leased', lease_owner = 'gaps-worker', lease_until = clock_timestamp() + interval '5 minutes' where id = $1`, [row.id]);
    await service(db, "theory_auto_mark_dispatched", [row.id, row.operation_id, "gaps-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
    const zero = await service(db, "theory_auto_complete_job", [row.id, row.operation_id, zeroResult()], ["uuid", "uuid", "jsonb"]);
    check(`zero completed ${job.id.slice(-4)}`, zero.ok, JSON.stringify(zero));
  }

  let assessment = (await db.query(
    "select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1",
    [attemptId],
  )).rows[0];
  if (assessment?.status !== "marked") {
    // Completing the last zero should already have released; retry once through the shared helper.
    const released = await service(db, "theory_auto_try_release_attempt", [attemptId, null], ["uuid", "uuid"]);
    check("try_release finalises from guide approver when snapshot omits approvedBy", released.ok && released.data === true, JSON.stringify({ released, assessment }));
    assessment = (await db.query(
      "select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1",
      [attemptId],
    )).rows[0];
  } else {
    check("last automatic zero released the paper without a separate Finalise", true);
  }
  const finalJobs = (await db.query(
    `select job.id, job.status, job.awarded_total,
            (select count(*)::int from public.theory_auto_operations op where op.job_id = job.id) as op_count,
            job.result
     from public.theory_auto_jobs job
     join public.attempt_questions aq on aq.id = job.attempt_question_id
     where job.attempt_id = $1
     order by aq.display_order`,
    [attemptId],
  )).rows;
  check(
    "existing-paper reaches marked 8/40 with three valid zeros",
    assessment?.status === "marked" && Number(assessment.awarded_total) === 8 && Number(assessment.maximum_total) === 40 && Number(assessment.percentage) === 20,
    JSON.stringify({ assessment, finalJobs }),
  );
  const eightFinal = finalJobs.find((job) => job.id === eightJobId);
  check(
    "original 8/10 result and first operation history preserved",
    eightFinal
      && Number(eightFinal.awarded_total) === 8
      && JSON.stringify(eightFinal.result) === JSON.stringify(preservedResult)
      && eightFinal.op_count >= preservedOpCount
      && (await db.query("select id from public.theory_auto_operations where id = $1", [preservedOp])).rows.length === 1,
    JSON.stringify({ eightFinal, preservedOpCount, preservedOp }),
  );
  check(
    "mix includes resolved_manual zero and successful zeros",
    finalJobs.some((job) => job.status === "resolved_manual")
      && finalJobs.filter((job) => job.status === "successful").length >= 3
      && finalJobs.filter((job) => Number(job.awarded_total) === 0).length === 3,
    JSON.stringify(finalJobs.map((job) => ({ status: job.status, awarded: job.awarded_total }))),
  );

  // Incomplete compulsory/optional selection must block automatic release even when selected answers are satisfied.
  const incompleteAttempt = randomUUID();
  const incompleteAq = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason, exam_paper_id,
       practice_setup, paper_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '30 minutes', now() - interval '5 minutes', 'student', $4::uuid,
       jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','071 incomplete selection','year',2091,
         'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','answer_any','questionSelectionConfig',jsonb_build_object('count',3)
       )
     )`,
    [incompleteAttempt, STUDENT, SUBJECT, PAPER, String(PAPER)],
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
      [aqId, incompleteAttempt, Q[index], index + 1, index < 2, q.question_text, q.version, JSON.stringify(nodes)],
    );
  }
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision)
     values ($1::uuid, 'in_progress', 1)
     on conflict (attempt_id) do nothing`,
    [incompleteAttempt],
  );
  for (const aqId of incompleteAq.slice(0, 2)) {
    const jobId = randomUUID();
    const opId = randomUUID();
    await db.query(
      `insert into public.theory_auto_jobs (
         id, attempt_id, attempt_question_id, question_id, status, operation_id, guide_revision, snapshot, awarded_total, maximum_total, result
       )
       select $1::uuid, $2::uuid, $3::uuid, aq.question_id, 'successful', $4::uuid, g.content_revision,
              jsonb_build_object('guide', jsonb_build_object('policyId','theory_auto_default_policy_v2','policyVersion',2,'approvedBy',$5::text)),
              0, 10, $6::jsonb
       from public.attempt_questions aq
       join public.theory_auto_guides g on g.question_id = aq.question_id
       where aq.id = $3::uuid`,
      [jobId, incompleteAttempt, aqId, opId, MARKER, JSON.stringify(zeroResult().result)],
    );
  }
  const readyIncomplete = (await db.query(`select public.student_theory_selection_ready($1::uuid) as ready`, [incompleteAttempt])).rows[0].ready;
  const blockedRelease = await service(db, "theory_auto_try_release_attempt", [incompleteAttempt, MARKER], ["uuid", "uuid"]);
  const incompleteAssessment = (await db.query(
    "select status from public.theory_assessments where attempt_id = $1",
    [incompleteAttempt],
  )).rows[0];
  check(
    "incomplete selection stays blocked from automatic release",
    readyIncomplete === false && blockedRelease.ok && blockedRelease.data === false && incompleteAssessment?.status !== "marked",
    JSON.stringify({ readyIncomplete, blockedRelease, incompleteAssessment }),
  );

  // Explicit audited upgrade: future jobs use v2; historical snapshots and completed marks stay put.
  const historicalPolicy = (await db.query(
    `select snapshot #>> '{guide,policyId}' as policy_id, awarded_total
     from public.theory_auto_jobs where id = $1`,
    [eightJobId],
  )).rows[0];
  const beforeUpgrade = (await db.query(
    "select policy_id, policy_version from public.theory_auto_guides where question_id = $1",
    [Q[0]],
  )).rows[0];
  check(
    "guide 0 still on v1 before explicit upgrade",
    beforeUpgrade.policy_id === "theory_auto_default_policy_v1" && Number(beforeUpgrade.policy_version) === 1,
    JSON.stringify(beforeUpgrade),
  );
  const upgraded = await rpc(db, MARKER, "admin_upgrade_theory_auto_policy_to_v2", [Q[0]], ["uuid"]);
  const afterUpgrade = (await db.query(
    "select policy_id, policy_version from public.theory_auto_guides where question_id = $1",
    [Q[0]],
  )).rows[0];
  const audit = (await db.query(
    `select action, metadata
     from public.admin_audit_logs
     where action = 'upgrade_theory_auto_policy' and entity_id = $1
     order by created_at desc
     limit 1`,
    [Q[0]],
  )).rows[0];
  const historicalAfter = (await db.query(
    `select snapshot #>> '{guide,policyId}' as policy_id, awarded_total, result
     from public.theory_auto_jobs where id = $1`,
    [eightJobId],
  )).rows[0];
  const markedAfterUpgrade = (await db.query(
    "select status, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1",
    [attemptId],
  )).rows[0];
  check(
    "audited upgrade moves guide to v2 for future submissions",
    upgraded.ok
      && upgraded.data?.ok === true
      && afterUpgrade.policy_id === "theory_auto_default_policy_v2"
      && Number(afterUpgrade.policy_version) === 2
      && audit?.action === "upgrade_theory_auto_policy"
      && audit?.metadata?.previousPolicyId === "theory_auto_default_policy_v1",
    JSON.stringify({ upgraded, afterUpgrade, audit }),
  );
  check(
    "historical 8/10 snapshot and completed paper marks preserved after upgrade",
    historicalAfter.policy_id === historicalPolicy.policy_id
      && Number(historicalAfter.awarded_total) === 8
      && markedAfterUpgrade?.status === "marked"
      && Number(markedAfterUpgrade.awarded_total) === 8
      && Number(markedAfterUpgrade.maximum_total) === 40,
    JSON.stringify({ historicalPolicy, historicalAfter, markedAfterUpgrade }),
  );

  // Future submission: build a fresh submitted attempt and enqueue the upgraded question.
  const futureAttemptId = randomUUID();
  const futureAqId = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, exam_paper_id,
       practice_setup, paper_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'in_progress', now() - interval '15 minutes', $4::uuid,
       jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','071 future v2','year',2091,'durationMinutes',90,'questionCount',1,'questionSelectionRule','answer_all')
     )`,
    [futureAttemptId, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );
  {
    const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[0]])).rows[0];
    const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[0]])).rows[0].nodes;
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 1, true, 10,
         jsonb_build_object('questionText', $4::text, 'version', $5::int, 'nodes', $6::jsonb, 'questionType', 'theory')
       )`,
      [futureAqId, futureAttemptId, Q[0], q.question_text, q.version, JSON.stringify(nodes)],
    );
    await db.query(
      `insert into public.attempt_answers (attempt_question_id, student_id, theory_responses)
       values ($1::uuid, $2::uuid, jsonb_build_object('', jsonb_build_object('text', 'Future v2 check', 'revision', 1)))`,
      [futureAqId, STUDENT],
    );
  }
  await db.query(
    `update public.exam_attempts
     set status = 'submitted', submitted_at = now() - interval '1 minute', submission_reason = 'student', time_used_seconds = 600
     where id = $1::uuid`,
    [futureAttemptId],
  );
  const futureEnq = await rpc(db, MARKER, "admin_enqueue_theory_auto_bulk", [[futureAqId]], ["uuid[]"]);
  const futureJob = (await db.query(
    `select snapshot #>> '{guide,policyId}' as policy_id, snapshot #>> '{guide,policyVersion}' as policy_version, status
     from public.theory_auto_jobs
     where attempt_question_id = $1
     order by created_at desc
     limit 1`,
    [futureAqId],
  )).rows[0];
  check(
    "future submission after upgrade freezes policy v2",
    futureEnq.ok && futureJob?.policy_id === "theory_auto_default_policy_v2" && Number(futureJob.policy_version) === 2,
    JSON.stringify({ futureEnq, futureJob }),
  );
} catch (error) {
  check("gaps fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
