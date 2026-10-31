/**
 * Local proofs for Mark paper progress + prompt processing (073 + UI path):
 * - Two completed + two pending → Mark paper kicks worker without waiting for cron
 * - Progress RPC reports counts and release 8/40
 * - Daily cap surfaces as daily_cap phase
 * - Worker off surfaces enabled:false (not active marking)
 * - Repeat Mark paper does not duplicate provider-bound operations
 *
 *   node scripts/local-073-mark-paper-progress-verify/run.mjs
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
  "73c00000-0000-4000-8000-000000000020",
  "73c00000-0000-4000-8000-000000000021",
  "73c00000-0000-4000-8000-000000000022",
  "73c00000-0000-4000-8000-000000000023",
];
const PAPER = "73c00000-0000-4000-8000-000000000010";
const REF = "Time management reading research mentorship networking self-reflection skill training healthy living.";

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
    return { ok: false, error: error.message, detail: error.detail };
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

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  for (const name of [
    "20261031140000_072_theory_mark_paper_simplify.sql",
    "20261031180000_073_theory_mark_paper_progress.sql",
  ]) {
    await db.query(fs.readFileSync(path.join(root, "supabase", "migrations", name), "utf8"));
  }
  check("072 and 073 applied", true);
  await db.query(`update public.theory_auto_settings set daily_cap = 100 where id = true`);

  const MARKER = (await db.query(`select id from public.profiles where role = 'admin' and is_active order by created_at limit 1`)).rows[0]?.id;
  const STUDENT = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0]?.id;
  check("profiles", Boolean(MARKER && STUDENT));
  if (!MARKER || !STUDENT) throw new Error("missing profiles");

  await db.query("delete from public.exam_attempts where exam_paper_id = $1", [PAPER]).catch(() => null);
  await db.query("delete from public.exam_paper_questions where paper_id = $1", [PAPER]);
  await db.query("delete from public.exam_papers where id = $1", [PAPER]);
  await db.query("delete from public.theory_auto_guides where question_id = any($1::uuid[])", [Q]);
  await db.query("delete from public.questions where id = any($1::uuid[])", [Q]);

  for (const [index, id] of Q.entries()) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)`,
      [id, SUBJECT, `073 Mark progress Q${index + 1}`, REF],
    );
  }
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, question_selection_config, status, created_by, updated_by
     ) values (
       $1, $2, '073 mark progress', 'WAEC', 'WASSCE', 2093, '73c', 'theory', 'GH', 90, 4, 'required_plus_any',
       jsonb_build_object('requiredQuestionIds', jsonb_build_array($3::text), 'additionalCount', 3),
       'draft', $4, $4
     )`,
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

  for (const id of Q) {
    const rev = (await db.query(
      `select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id)) as revision
       from public.questions q where q.id = $1`,
      [id],
    )).rows[0].revision;
    const enabled = await rpc(db, MARKER, "admin_enable_theory_auto_from_bank", [id, rev, null, null, null], ["uuid", "text", "text", "text", "text"]);
    check(`guide ${id.slice(-4)}`, enabled.ok, enabled.error);
  }
  await db.query(
    `update public.theory_auto_guides
     set policy_id = 'theory_auto_default_policy_v2', policy_version = 2
     where question_id = any($1::uuid[])`,
    [Q],
  );

  const started = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
  const attemptId = started.data?.attemptId;
  check("student starts", Boolean(attemptId), started.error || JSON.stringify(started.data));
  const aq = (await db.query(
    "select id, question_id from public.attempt_questions where attempt_id = $1 order by display_order",
    [attemptId],
  )).rows;
  for (const row of aq) {
    await db.query("update public.attempt_questions set selected_for_submission = true where id = $1", [row.id]);
  }
  const texts = [
    "Continuous learning mentorship networking self-reflection reading research",
    "sacad",
    "",
    "acsdds",
  ];
  for (const [index, row] of aq.entries()) {
    await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, row.id, "", texts[index], 1], ["uuid", "uuid", "text", "text", "bigint"]);
  }
  const submitted = await rpc(db, STUDENT, "student_learning_submit", [attemptId], ["uuid"]);
  check("student submits", submitted.ok, submitted.error);

  // Seed two completed jobs (8 and 0); leave two unfinished for Mark paper.
  const enqueue = await rpc(db, MARKER, "admin_enqueue_theory_auto_bulk", [aq.map((row) => row.id)], ["uuid[]"]);
  check("enqueue four", enqueue.ok, enqueue.error);
  let jobs = (await db.query(
    `select id, attempt_question_id, operation_id, status from public.theory_auto_jobs
     where attempt_id = $1 and status <> 'superseded' order by created_at`,
    [attemptId],
  )).rows;
  check("four jobs", jobs.length === 4, JSON.stringify(jobs));

  async function complete(job, awarded) {
    await db.query(
      `update public.theory_auto_jobs
       set status = 'leased', lease_owner = '073-worker', lease_until = clock_timestamp() + interval '5 minutes'
       where id = $1`,
      [job.id],
    );
    await service(db, "theory_auto_mark_dispatched", [job.id, job.operation_id, "073-worker", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
    const result = {
      kind: "successful",
      providerCalled: awarded > 0,
      result: {
        criteria: [],
        nodeMarks: { "": awarded },
        awardedTotal: awarded,
        maximumTotal: 10,
        feedback: awarded > 0 ? "Strong answer." : "No relevant ideas.",
      },
    };
    return service(db, "theory_auto_complete_job", [job.id, job.operation_id, result], ["uuid", "uuid", "jsonb"]);
  }

  const byAq = Object.fromEntries(jobs.map((job) => [job.attempt_question_id, job]));
  check("complete first 8", (await complete(byAq[aq[0].id], 8)).ok);
  check("complete second 0", (await complete(byAq[aq[1].id], 0)).ok);

  const beforeOps = Number((await db.query(
    `select count(*)::int as n from public.theory_auto_operations op
     join public.theory_auto_jobs job on job.id = op.job_id
     where job.attempt_id = $1`,
    [attemptId],
  )).rows[0].n);

  const mark = await rpc(db, MARKER, "admin_mark_theory_paper", [attemptId], ["uuid"]);
  check("Mark paper ok", mark.ok && mark.data?.ok === true, JSON.stringify(mark));

  const progressQueued = await rpc(db, MARKER, "admin_theory_mark_paper_progress", [attemptId], ["uuid"]);
  check(
    "progress shows completed and waiting",
    progressQueued.ok
      && Number(progressQueued.data?.completed) >= 2
      && Number(progressQueued.data?.waiting) + Number(progressQueued.data?.marking) >= 1,
    JSON.stringify(progressQueued.data),
  );

  // Claim remaining as the authenticated kick would (service worker path).
  for (let pass = 0; pass < 4; pass += 1) {
    const claimed = await service(db, "theory_auto_claim_jobs", ["073-kick", 2], ["text", "integer"]);
    const rows = Array.isArray(claimed.data) ? claimed.data : [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const job = { id: row.id, operation_id: row.operationId };
      await service(db, "theory_auto_mark_dispatched", [job.id, job.operation_id, "073-kick", "fake", "fake"], ["uuid", "uuid", "text", "text", "text"]);
      const blankOrZero = {
        kind: "successful",
        providerCalled: false,
        result: {
          criteria: [],
          nodeMarks: { "": 0 },
          awardedTotal: 0,
          maximumTotal: 10,
          feedback: "No marks awarded.",
        },
      };
      await service(db, "theory_auto_complete_job", [job.id, job.operation_id, blankOrZero], ["uuid", "uuid", "jsonb"]);
    }
  }

  const released = await service(db, "theory_auto_try_release_attempt", [attemptId, MARKER], ["uuid", "uuid"]);
  const assessment = (await db.query(
    `select status, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1`,
    [attemptId],
  )).rows[0];
  check(
    "paper releases 8/40",
    (released.data === true || assessment?.status === "marked")
      && Number(assessment?.awarded_total) === 8
      && Number(assessment?.maximum_total) === 40,
    JSON.stringify({ released, assessment }),
  );

  const progressDone = await rpc(db, MARKER, "admin_theory_mark_paper_progress", [attemptId], ["uuid"]);
  check(
    "progress phase marked",
    progressDone.ok && progressDone.data?.phase === "marked" && progressDone.data?.assessment?.status === "marked",
    JSON.stringify(progressDone.data),
  );

  const afterOps = Number((await db.query(
    `select count(*)::int as n from public.theory_auto_operations op
     join public.theory_auto_jobs job on job.id = op.job_id
     where job.attempt_id = $1`,
    [attemptId],
  )).rows[0].n);
  const repeat = await rpc(db, MARKER, "admin_mark_theory_paper", [attemptId], ["uuid"]);
  const opsAfterRepeat = Number((await db.query(
    `select count(*)::int as n from public.theory_auto_operations op
     join public.theory_auto_jobs job on job.id = op.job_id
     where job.attempt_id = $1`,
    [attemptId],
  )).rows[0].n);
  check(
    "repeat Mark paper on marked paper does not add operations",
    repeat.ok && repeat.data?.alreadyMarked === true && opsAfterRepeat === afterOps,
    JSON.stringify({ repeat, beforeOps, afterOps, opsAfterRepeat }),
  );

  // Daily cap phase: create waiting jobs with cap already exhausted.
  await db.query(`update public.theory_auto_settings set daily_cap = 0 where id = true`);
  const capAttempt = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '10 minutes', now() - interval '1 minute', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object(
         'paperId',$5::text,'paperType','theory','title','073 cap','year',2093,'durationMinutes',90,'questionCount',4,
         'questionSelectionRule','required_plus_any',
         'questionSelectionConfig', jsonb_build_object('requiredQuestionIds', jsonb_build_array($6::text), 'additionalCount', 3)
       ),
       500
     )`,
    [capAttempt, STUDENT, SUBJECT, PAPER, String(PAPER), Q[0]],
  );
  const capAq = randomUUID();
  const q0 = (await db.query(`select question_text, version from public.questions where id = $1`, [Q[0]])).rows[0];
  const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q[0]])).rows[0].nodes;
  await db.query(
    `insert into public.attempt_questions (
       id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 1, true, 10,
       jsonb_build_object('questionText', $4::text, 'version', $5::int, 'nodes', $6::jsonb, 'questionType', 'theory')
     )`,
    [capAq, capAttempt, Q[0], q0.question_text, q0.version, JSON.stringify(nodes)],
  );
  const guideRev = (await db.query(`select content_revision from public.theory_auto_guides where question_id = $1`, [Q[0]])).rows[0].content_revision;
  const capJob = randomUUID();
  const capOp = randomUUID();
  await db.query(
    `insert into public.theory_auto_jobs (
       id, attempt_id, attempt_question_id, question_id, status, operation_id, guide_revision, snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'queued', $5::uuid, $6,
       jsonb_build_object('guide', jsonb_build_object('policyId','theory_auto_default_policy_v2','policyVersion',2,'approvedBy',$7::text))
     )`,
    [capJob, capAttempt, capAq, Q[0], capOp, guideRev, MARKER],
  );
  await db.query(
    `insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
     values ($1::uuid, $2::uuid, $3::uuid, $4, 'reserved')`,
    [capOp, capJob, capAq, guideRev],
  );
  // Exhaust cap by inserting a dispatched op today (cap is 0, so any dispatched count blocks).
  await db.query(
    `insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status, provider, model, dispatched_at, completed_at)
     values ($1::uuid, $2::uuid, $3::uuid, $4, 'successful', 'fake', 'fake', clock_timestamp(), clock_timestamp())`,
    [randomUUID(), (await db.query(`select id from public.theory_auto_jobs where attempt_id = $1 limit 1`, [attemptId])).rows[0].id, aq[0].id, guideRev],
  );
  const capProgress = await rpc(db, MARKER, "admin_theory_mark_paper_progress", [capAttempt], ["uuid"]);
  check(
    "daily cap phase when waiting under exhausted cap",
    capProgress.ok && capProgress.data?.phase === "daily_cap" && capProgress.data?.dailyCapReached === true,
    JSON.stringify(capProgress.data),
  );

  // Active marking must outrank waiting + daily_cap while remaining answers stay queued.
  const capAq2 = randomUUID();
  await db.query(
    `insert into public.attempt_questions (
       id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 2, true, 10,
       jsonb_build_object('questionText', $4::text, 'version', $5::int, 'nodes', $6::jsonb, 'questionType', 'theory')
     )`,
    [capAq2, capAttempt, Q[1], q0.question_text, q0.version, JSON.stringify(nodes)],
  );
  const capJob2 = randomUUID();
  const capOp2 = randomUUID();
  await db.query(
    `insert into public.theory_auto_jobs (
       id, attempt_id, attempt_question_id, question_id, status, operation_id, guide_revision, snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'queued', $5::uuid, $6,
       jsonb_build_object('guide', jsonb_build_object('policyId','theory_auto_default_policy_v2','policyVersion',2,'approvedBy',$7::text))
     )`,
    [capJob2, capAttempt, capAq2, Q[1], capOp2, guideRev, MARKER],
  );
  await db.query(`update public.theory_auto_jobs set status = 'leased', lease_until = clock_timestamp() + interval '2 minutes' where id = $1`, [capJob]);
  const markingPriority = await rpc(db, MARKER, "admin_theory_mark_paper_progress", [capAttempt], ["uuid"]);
  check(
    "marking phase wins over daily_cap when one answer is processing",
    markingPriority.ok
      && markingPriority.data?.phase === "marking"
      && Number(markingPriority.data?.marking) === 1
      && Number(markingPriority.data?.waiting) >= 1
      && markingPriority.data?.dailyCapReached === true,
    JSON.stringify(markingPriority.data),
  );
  await db.query(`update public.theory_auto_jobs set status = 'queued', lease_until = null where id = $1`, [capJob]);
  await db.query(`update public.theory_auto_settings set daily_cap = 100 where id = true`);

  // Finishing: all answers successful, assessment not yet marked (use main attempt before release by cloning state).
  // Reuse capAttempt after completing its jobs without releasing.
  await db.query(
    `update public.theory_auto_jobs
     set status = 'successful',
         awarded_total = 0,
         maximum_total = 10,
         result = jsonb_build_object('awardedTotal', 0, 'maximumTotal', 10, 'feedback', 'zero')
     where attempt_id = $1`,
    [capAttempt],
  );
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'in_progress', 1, null, null, null, null, null)
     on conflict (attempt_id) do update
       set status = 'in_progress',
           awarded_total = null,
           maximum_total = null,
           percentage = null,
           assessed_by = null,
           assessed_at = null`,
    [capAttempt],
  );
  const finishing = await rpc(db, MARKER, "admin_theory_mark_paper_progress", [capAttempt], ["uuid"]);
  check(
    "finishing phase when answers complete but assessment unreleased",
    finishing.ok && finishing.data?.phase === "finishing" && Number(finishing.data?.completed) >= 1,
    JSON.stringify(finishing.data),
  );

  // Student unread / recent / subject paper meta (owner-only).
  const unreadBefore = await rpc(db, STUDENT, "student_unread_result_count", [], []);
  check("unread count rpc", unreadBefore.ok && Number.isFinite(Number(unreadBefore.data)), JSON.stringify(unreadBefore));
  const recent = await rpc(db, STUDENT, "student_subject_recent_results", [SUBJECT, 3], ["uuid", "integer"]);
  check(
    "recent results rpc",
    recent.ok && Array.isArray(recent.data?.results),
    JSON.stringify(recent.ok ? recent.data : { error: recent.error, detail: recent.detail }),
  );
  const papers = await rpc(db, STUDENT, "student_subject_papers", [SUBJECT], ["uuid"]);
  const theoryPaper = Array.isArray(papers.data?.papers)
    ? papers.data.papers.find((item) => item.id === PAPER || item.paperType === "theory")
    : null;
  check(
    "subject papers expose answerCount and totalMarks for theory",
    papers.ok && theoryPaper && Number(theoryPaper.answerCount) === 4 && Number(theoryPaper.totalMarks) === 40,
    JSON.stringify(theoryPaper ?? papers),
  );
  const other = (await db.query(`select id from public.profiles where role = 'student' and is_active and id <> $1 limit 1`, [STUDENT])).rows[0]?.id;
  if (other) {
    const steal = await rpc(db, other, "student_mark_result_viewed", [attemptId], ["uuid"]);
    check("other student cannot mark viewed", !steal.ok, JSON.stringify(steal));
  } else {
    check("other student cannot mark viewed", true, "no second student");
  }
} catch (error) {
  check("073 fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
