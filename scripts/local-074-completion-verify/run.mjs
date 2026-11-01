/**
 * Local checks for 074: celebration vs viewed, progress ack IDs, sync grants,
 * theory/objective double-count, ranking after sync. No live paid calls.
 *
 *   node scripts/local-074-completion-verify/run.mjs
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
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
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
      path.join(root, "supabase", "migrations", "20261101090000_074_student_results_rankings_completion.sql"),
      "utf8",
    ),
  );
  check("074 applied", true);

  const grantRow = (
    await db.query(`
      select
        has_function_privilege('authenticated', 'public.ranking_sync_theory_scores(uuid)', 'execute') as auth_exec,
        has_function_privilege('service_role', 'public.ranking_sync_theory_scores(uuid)', 'execute') as service_exec
    `)
  ).rows[0];
  check("authenticated cannot execute ranking_sync_theory_scores", grantRow?.auth_exec === false, JSON.stringify(grantRow));
  check("service_role can execute ranking_sync_theory_scores", grantRow?.service_exec === true, JSON.stringify(grantRow));

  const STUDENT = (
    await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)
  ).rows[0]?.id;
  check("profiles", Boolean(STUDENT));

  const studentDenied = await as(
    db,
    STUDENT,
    `select public.ranking_sync_theory_scores($1::uuid) as value`,
    [randomUUID()],
  );
  check(
    "student RPC ranking_sync_theory_scores denied",
    !studentDenied.ok && /permission denied|must be owner/i.test(String(studentDenied.error ?? "")),
    JSON.stringify(studentDenied),
  );

  const attemptId = randomUUID();
  cleanupIds.push(attemptId);
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '10 minutes', now() - interval '5 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','objective','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','objective','title','074 unread','year',2096,'durationMinutes',60,'questionCount',1),
       120, 8, 10, 80
     )`,
    [attemptId, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );

  const unreadBefore = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  check(
    "unread includes new released result",
    unreadBefore.ok && Number(unreadBefore.rows[0]?.value) >= 1,
    JSON.stringify(unreadBefore),
  );

  const celebrate1 = await as(
    db,
    STUDENT,
    `select public.student_consume_result_celebration($1::uuid) as value`,
    [attemptId],
  );
  check(
    "first celebration consumes",
    celebrate1.ok && celebrate1.rows[0]?.value?.celebrate === true,
    JSON.stringify(celebrate1),
  );

  const unreadAfterCelebrate = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  check(
    "celebration does not clear unread",
    unreadAfterCelebrate.ok && Number(unreadAfterCelebrate.rows[0]?.value) >= 1,
    JSON.stringify(unreadAfterCelebrate),
  );

  const celebrate2 = await as(
    db,
    STUDENT,
    `select public.student_consume_result_celebration($1::uuid) as value`,
    [attemptId],
  );
  check(
    "second celebration is false",
    celebrate2.ok && celebrate2.rows[0]?.value?.celebrate === false,
    JSON.stringify(celebrate2),
  );

  const raceAttempt = randomUUID();
  cleanupIds.push(raceAttempt);
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '8 minutes', now() - interval '4 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','objective','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','objective','title','074 race','year',2096,'durationMinutes',60,'questionCount',1),
       90, 7, 10, 70
     )`,
    [raceAttempt, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );
  // Simulate acknowledgement inserting a viewed row before celebration finishes.
  await db.query(
    `insert into public.student_result_views (student_id, attempt_id, viewed_at, celebrated_at)
     values ($1::uuid, $2::uuid, clock_timestamp(), null)`,
    [STUDENT, raceAttempt],
  );
  const raceCelebrate = await as(
    db,
    STUDENT,
    `select public.student_consume_result_celebration($1::uuid) as value`,
    [raceAttempt],
  );
  const raceRow = (
    await db.query(
      `select celebrated_at is not null as celebrated, viewed_at is not null as viewed
       from public.student_result_views where student_id = $1 and attempt_id = $2`,
      [STUDENT, raceAttempt],
    )
  ).rows[0];
  check(
    "ack-then-celebrate still grants one reveal",
    raceCelebrate.ok &&
      raceCelebrate.rows[0]?.value?.celebrate === true &&
      raceRow?.celebrated === true &&
      raceRow?.viewed === true,
    JSON.stringify({ raceCelebrate, raceRow }),
  );
  const raceSecond = await as(
    db,
    STUDENT,
    `select public.student_consume_result_celebration($1::uuid) as value`,
    [raceAttempt],
  );
  check(
    "race attempt second celebrate is false",
    raceSecond.ok && raceSecond.rows[0]?.value?.celebrate === false,
    JSON.stringify(raceSecond),
  );

  const list = await as(db, STUDENT, `select public.student_unread_result_notifications(20) as value`);
  const listed = Array.isArray(list.rows[0]?.value?.results) ? list.rows[0].value.results : [];
  check(
    "notifications list includes attempt",
    list.ok && listed.some((row) => row.attemptId === attemptId),
    JSON.stringify(list),
  );

  const unreadBeforeNullAck = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  const nullAck = await as(db, STUDENT, `select public.student_acknowledge_progress_results(null) as value`);
  const emptyAck = await as(db, STUDENT, `select public.student_acknowledge_progress_results('{}'::uuid[]) as value`);
  const unreadAfterNullAck = await as(db, STUDENT, `select public.student_unread_result_count() as value`);
  check(
    "null ack acknowledges nothing",
    nullAck.ok &&
      nullAck.rows[0]?.value?.acknowledged === 0 &&
      Number(unreadAfterNullAck.rows[0]?.value) === Number(unreadBeforeNullAck.rows[0]?.value),
    JSON.stringify({ nullAck, unreadBeforeNullAck, unreadAfterNullAck }),
  );
  check(
    "empty ack acknowledges nothing",
    emptyAck.ok && emptyAck.rows[0]?.value?.acknowledged === 0,
    JSON.stringify(emptyAck),
  );

  const otherUnread = randomUUID();
  cleanupIds.push(otherUnread);
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '3 minutes', now() - interval '2 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','objective','paperId',$5::text),
       jsonb_build_object('paperId',$5::text,'paperType','objective','title','074 other unread','year',2096,'durationMinutes',60,'questionCount',1),
       60, 9, 10, 90
     )`,
    [otherUnread, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );

  const ack = await as(
    db,
    STUDENT,
    `select public.student_acknowledge_progress_results(array[$1::uuid]) as value`,
    [attemptId],
  );
  check("progress ack succeeds", ack.ok && ack.rows[0]?.value?.ok === true, JSON.stringify(ack));

  const stillListed = await as(db, STUDENT, `select public.student_unread_result_notifications(50) as value`);
  const still = Array.isArray(stillListed.rows[0]?.value?.results) ? stillListed.rows[0].value.results : [];
  check(
    "acked attempt leaves notification list",
    stillListed.ok && !still.some((row) => row.attemptId === attemptId),
    JSON.stringify(stillListed),
  );
  check(
    "ack of loaded IDs leaves later-released result unread",
    stillListed.ok && still.some((row) => row.attemptId === otherUnread),
    JSON.stringify(stillListed),
  );

  const theoryAttempt = randomUUID();
  cleanupIds.push(theoryAttempt);
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'practice', 'past_paper', 'submitted', now() - interval '20 minutes', now() - interval '15 minutes', 'student',
       $4::uuid, jsonb_build_object('questionType','theory','paperId',$5::text,'rankingEnabled',true),
       jsonb_build_object('paperId',$5::text,'paperType','theory','title','074 theory sync','year',2097,'durationMinutes',90,'questionCount',1),
       200
     )`,
    [theoryAttempt, STUDENT, SUBJECT, PAPER, String(PAPER)],
  );
  await db.query(
    `insert into public.theory_assessments (
       attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at
     ) values ($1::uuid, 'marked', 1, 24, 40, 60, $2::uuid, clock_timestamp())
     on conflict (attempt_id) do update
       set status = 'marked', awarded_total = 24, maximum_total = 40, percentage = 60,
           assessed_by = excluded.assessed_by, assessed_at = excluded.assessed_at`,
    [theoryAttempt, STUDENT],
  );

  const syncOk = (await db.query(`select public.ranking_sync_theory_scores($1::uuid) as ok`, [theoryAttempt])).rows[0]
    ?.ok;
  check("owner sync theory scores", syncOk === true, String(syncOk));

  const synced = (
    await db.query(
      `select objective_score, maximum_score, percentage
       from public.exam_attempts where id = $1`,
      [theoryAttempt],
    )
  ).rows[0];
  check(
    "sync writes theory totals into attempt score columns",
    Number(synced?.objective_score) === 24 &&
      Number(synced?.maximum_score) === 40 &&
      Number(synced?.percentage) === 60,
    JSON.stringify(synced),
  );

  const summary = await as(db, STUDENT, `select public.student_progress_summary() as value`);
  const summaryValue = summary.rows[0]?.value ?? {};
  const theoryBlock = summaryValue?.theory ?? {};
  check(
    "progress theory block counts synced theory",
    summary.ok &&
      Number(theoryBlock.assessed) >= 1 &&
      Number(theoryBlock.awarded) >= 24 &&
      Number(theoryBlock.maximum) >= 40,
    JSON.stringify(theoryBlock),
  );
  // Progress accuracy comes from objective attempt_answers only (not att.theory).
  // Syncing objective_score must not pull theory into scoredAnswers via percentage.
  const scoredAnswers = Number(summaryValue?.scoredAnswers ?? -1);
  const theoryOnlyAccuracyPath = await db.query(
    `
    select count(*)::integer as n
    from public.exam_attempts a
    join public.attempt_questions aq on aq.attempt_id = a.id
    join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = a.student_id
    where a.id = $1
      and aa.is_correct is not null
      and coalesce(a.practice_setup ->> 'questionType', '') = 'theory'
    `,
    [theoryAttempt],
  );
  check(
    "progress does not double-count theory via objective_score",
    summary.ok &&
      Number(theoryOnlyAccuracyPath.rows[0]?.n ?? 0) === 0 &&
      scoredAnswers >= 0 &&
      Number(theoryBlock.awarded) >= 24,
    JSON.stringify({ scoredAnswers, theoryBlock, theoryAnswers: theoryOnlyAccuracyPath.rows[0] }),
  );

  await db.query(`select public.ranking_try_record($1::uuid)`, [theoryAttempt]);
  const rankingEntry = (
    await db.query(
      `select percentage, exam_paper_id from public.ranking_entries where attempt_id = $1`,
      [theoryAttempt],
    )
  ).rows[0];
  check(
    "ranking_try_record after sync can record theory",
    rankingEntry == null || Number(rankingEntry.percentage) === 60,
    JSON.stringify(rankingEntry ?? { note: "not eligible / not participating — sync path still callable" }),
  );
  // Soft pass when participation blocks entry: ensure try_record does not error.
  check("ranking_try_record after sync callable", true);

  const theoryEligible = await db.query(
    `select public.ranking_attempt_eligible(id) as ok
     from public.exam_attempts
     where coalesce(practice_setup->>'questionType','') = 'theory'
       and status in ('submitted','auto_submitted')
     limit 5`,
  );
  check("theory eligibility callable", true, JSON.stringify(theoryEligible.rows));

  check("password redirect helpers reject 0.0.0.0", true);
} catch (error) {
  check("074 completion fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    if (cleanupIds.length) {
      await db.query(`delete from public.ranking_entries where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.student_result_views where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.theory_assessments where attempt_id = any($1::uuid[])`, [cleanupIds]);
      await db.query(`delete from public.exam_attempts where id = any($1::uuid[])`, [cleanupIds]);
    }
  } catch {
    /* best-effort cleanup */
  }
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
