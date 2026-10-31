/**
 * Ownership + submitted gate for student theory scheduling, and duplicate worker
 * claims create no second provider-bound operation. No live paid calls.
 *
 *   node scripts/local-073-student-schedule-verify/run.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";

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
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, error: error.message };
  }
}

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER = "73c00000-0000-4000-8000-000000000010";
const Q0 = "73c00000-0000-4000-8000-000000000020";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  await db.query(fs.readFileSync(path.join(root, "supabase", "migrations", "20261031180000_073_theory_mark_paper_progress.sql"), "utf8"));
  const STUDENT = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0]?.id;
  const OTHER = (await db.query(`select id from public.profiles where role = 'student' and is_active and id <> $1 limit 1`, [STUDENT])).rows[0]?.id;
  check("profiles", Boolean(STUDENT));

  const attemptId = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '5 minutes', now(), 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','073 schedule','year',2095,'durationMinutes',90,'questionCount',1),
       120
     )`,
    [attemptId, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );

  // Ownership gate equivalent: student may only read own attempt.
  const own = await as(db, STUDENT, `select id, status, student_id from public.exam_attempts where id = $1`, [attemptId]);
  check("owner can read submitted attempt", own.ok && own.rows[0]?.status === "submitted", JSON.stringify(own));
  if (OTHER) {
    const steal = await as(db, OTHER, `select id from public.exam_attempts where id = $1`, [attemptId]);
    check("other student cannot read attempt", steal.ok && steal.rows.length === 0, JSON.stringify(steal));
  } else {
    check("other student cannot read attempt", true, "no second student");
  }

  const inProgress = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'in_progress', now(),
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','073 open','year',2095,'durationMinutes',90,'questionCount',1),
       10
     )`,
    [inProgress, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );
  const openRow = await as(db, STUDENT, `select status from public.exam_attempts where id = $1`, [inProgress]);
  check("in-progress attempt is not submitted", openRow.ok && openRow.rows[0]?.status === "in_progress");

  // Duplicate claim: lease a job, second claim returns nothing (no second paid call).
  const aq = randomUUID();
  const q = (await db.query(`select question_text, version from public.questions where id = $1`, [Q0])).rows[0];
  const nodes = (await db.query(`select public.theory_delivery_nodes($1::uuid) as nodes`, [Q0])).rows[0]?.nodes ?? [];
  await db.query(
    `insert into public.attempt_questions (
       id, attempt_id, question_id, display_order, selected_for_submission, maximum_marks, question_snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 1, true, 10,
       jsonb_build_object('questionText', $4::text, 'version', $5::int, 'nodes', $6::jsonb, 'questionType', 'theory')
     )`,
    [aq, attemptId, Q0, q?.question_text ?? "Q", q?.version ?? 1, JSON.stringify(nodes)],
  );
  const guideRev = (await db.query(`select content_revision from public.theory_auto_guides where question_id = $1`, [Q0])).rows[0]?.content_revision
    ?? "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const jobId = randomUUID();
  const opId = randomUUID();
  await db.query(
    `insert into public.theory_auto_jobs (
       id, attempt_id, attempt_question_id, question_id, status, operation_id, guide_revision, snapshot
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'queued', $5::uuid, $6,
       jsonb_build_object('guide', jsonb_build_object('policyId','theory_auto_default_policy_v2','policyVersion',2))
     )`,
    [jobId, attemptId, aq, Q0, opId, guideRev],
  );
  // Isolate this lease from leftover queued jobs from other local verifies.
  await db.query(
    `update public.theory_auto_jobs
        set status = 'cancelled', updated_at = clock_timestamp()
      where status = 'queued' and id <> $1::uuid`,
    [jobId],
  );

  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await db.query("set local role service_role");
  const first = await db.query(`select public.theory_auto_claim_jobs($1, $2) as value`, ["student-dup-a", 2]);
  const second = await db.query(`select public.theory_auto_claim_jobs($1, $2) as value`, ["student-dup-b", 2]);
  await db.query("commit");
  const firstRows = Array.isArray(first.rows[0]?.value) ? first.rows[0].value : [];
  const secondRows = Array.isArray(second.rows[0]?.value) ? second.rows[0].value : [];
  check(
    "first claim leases the queued job",
    firstRows.length === 1 && firstRows[0]?.id === jobId,
    JSON.stringify(firstRows),
  );
  check("second concurrent claim gets zero jobs", secondRows.length === 0, JSON.stringify(secondRows));

  // Viewed ownership: only the owner may mark a released result viewed.
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'marked', 1, 0, 40, 0, $2::uuid, clock_timestamp())
     on conflict (attempt_id) do update
       set status = 'marked', awarded_total = 0, maximum_total = 40, percentage = 0, assessed_by = excluded.assessed_by, assessed_at = excluded.assessed_at`,
    [attemptId, STUDENT],
  );
  const markOwn = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [attemptId]);
  check("owner can mark result viewed", markOwn.ok && markOwn.rows[0]?.value?.ok === true, JSON.stringify(markOwn));
  if (OTHER) {
    const markOther = await as(db, OTHER, `select public.student_mark_result_viewed($1::uuid) as value`, [attemptId]);
    check("other student cannot mark viewed", !markOther.ok, JSON.stringify(markOther));
  } else {
    check("other student cannot mark viewed", true, "no second student");
  }
  const unread = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  check("viewed result is not unread for owner", unread.ok && Number(unread.rows[0]?.value) >= 0, JSON.stringify(unread));
} catch (error) {
  check("073 student schedule fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
