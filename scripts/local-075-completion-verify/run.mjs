/**
 * Local checks for 075: Progress ack vs opened, theory ranking_public_rows.
 * No live paid calls / hosted mutations.
 *
 *   node scripts/local-075-completion-verify/run.mjs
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

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const cleanupIds = [];
try {
  await db.query(
    fs.readFileSync(
      path.join(root, "supabase", "migrations", "20261101120000_075_progress_ack_ranking_public_rows.sql"),
      "utf8",
    ),
  );
  check("075 applied", true);

  const STUDENT = (
    await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)
  ).rows[0]?.id;
  check("student", Boolean(STUDENT));

  const attemptId = randomUUID();
  cleanupIds.push(attemptId);
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '10 minutes', now() - interval '5 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','objective','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','objective','title','075 unread','year',2098,'durationMinutes',60,'questionCount',1),
       120, 8, 10, 80
     )`,
    [attemptId, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );

  const unreadBefore = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  check("sidebar unread includes new result", unreadBefore.ok && Number(unreadBefore.rows[0]?.value) >= 1, JSON.stringify(unreadBefore));

  const ack = await as(db, STUDENT, `select public.student_acknowledge_progress_results(array[$1::uuid]) as value`, [attemptId]);
  check("progress ack succeeds", ack.ok && ack.rows[0]?.value?.ok === true, JSON.stringify(ack));

  const viewRow = (
    await db.query(
      `select viewed_at is null as viewed_null, progress_acknowledged_at is not null as acked
       from public.student_result_views where student_id = $1 and attempt_id = $2`,
      [STUDENT, attemptId],
    )
  ).rows[0];
  check("ack sets progress_acknowledged_at without viewed_at", viewRow?.viewed_null === true && viewRow?.acked === true, JSON.stringify(viewRow));

  const unreadAfterAck = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  const history = await as(db, STUDENT, `select public.student_progress_history('past_paper', null, 20, 0) as value`);
  const items = Array.isArray(history.rows[0]?.value?.items) ? history.rows[0].value.items : [];
  const histRow = items.find((row) => row.id === attemptId);
  check(
    "history still marks resultUnread after Progress ack",
    history.ok && histRow?.resultUnread === true,
    JSON.stringify(histRow),
  );
  check(
    "sidebar count drops after Progress ack",
    unreadAfterAck.ok && Number(unreadAfterAck.rows[0]?.value) < Number(unreadBefore.rows[0]?.value),
    JSON.stringify({ unreadBefore, unreadAfterAck }),
  );

  const open = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [attemptId]);
  check("opening result succeeds", open.ok && open.rows[0]?.value?.ok === true, JSON.stringify(open));
  const historyAfter = await as(db, STUDENT, `select public.student_progress_history('past_paper', null, 20, 0) as value`);
  const afterItems = Array.isArray(historyAfter.rows[0]?.value?.items) ? historyAfter.rows[0].value.items : [];
  const afterRow = afterItems.find((row) => row.id === attemptId);
  check("opening clears history resultUnread", historyAfter.ok && afterRow?.resultUnread === false, JSON.stringify(afterRow));

  const celebrate = await as(db, STUDENT, `select public.student_consume_result_celebration($1::uuid) as value`, [attemptId]);
  check(
    "celebration still independent after open",
    celebrate.ok && celebrate.rows[0]?.value?.celebrate === true,
    JSON.stringify(celebrate),
  );

  // Theory public rows: seed a ranking entry that 050 would hide.
  const theoryAttempt = randomUUID();
  cleanupIds.push(theoryAttempt);
  const cohortId = randomUUID();
  const entryId = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '30 minutes', now() - interval '20 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','075 theory rank','year',2098,'durationMinutes',90,'questionCount',1),
       200, 36, 40, 90
     )`,
    [theoryAttempt, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'marked', 1, 36, 40, 90, $2::uuid, clock_timestamp())
     on conflict (attempt_id) do update
       set status = 'marked', awarded_total = 36, maximum_total = 40, percentage = 90`,
    [theoryAttempt, STUDENT],
  );

  await db.query(`delete from public.ranking_entries where id = $1`, [entryId]).catch(() => null);
  await db.query(`delete from public.ranking_cohorts where id = $1`, [cohortId]).catch(() => null);
  const hash = (theoryAttempt.replace(/-/g, "") + "b".repeat(64)).slice(0, 64);
  const version = 900000 + Math.floor(Math.random() * 900000);
  await db.query(`delete from public.ranking_entries where cohort_id = $1`, [cohortId]).catch(() => null);
  await db.query(`delete from public.ranking_cohorts where id = $1`, [cohortId]).catch(() => null);
  await db.query(
    `insert into public.ranking_cohorts (
       id, exam_paper_id, conditions_hash, version_number, duration_minutes, question_count, scoring_rule
     ) values ($1::uuid, $2::uuid, $3::text, $4::int, 90, 1, 'percentage')`,
    [cohortId, PAPER, hash, version],
  );
  await db.query(
    `insert into public.ranking_entries (
       id, student_id, attempt_id, exam_paper_id, cohort_id, percentage,
       nickname_frozen, display_nickname, display_redacted, hidden_by_withdrawal,
       objective_score, maximum_score
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 90,
       'PAKE-TEST', 'PAKE-TEST', false, false,
       36, 40
     )`,
    [entryId, STUDENT, theoryAttempt, PAPER, cohortId],
  );
  const publicCount = (
    await db.query(`select count(*)::int as n from public.ranking_public_rows($1::uuid)`, [cohortId])
  ).rows[0]?.n;
  check("theory ranking_public_rows counts entry", Number(publicCount) >= 1, String(publicCount));
  await db.query(`delete from public.ranking_entries where id = $1`, [entryId]);
  await db.query(`delete from public.ranking_cohorts where id = $1`, [cohortId]);
} catch (error) {
  check("075 completion fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    if (cleanupIds.length) {
      await db.query(`delete from public.ranking_entries where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.student_result_views where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.theory_assessments where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.exam_attempts where id = any($1::uuid[])`, [cleanupIds]);
    }
  } catch {
    /* best-effort */
  }
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
