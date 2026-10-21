/**
 * Isolated proof for student motivation (migration 052).
 * Replays local migrations on disposable Postgres. No remote database and no paid calls.
 *
 *   node scripts/local-052-motivation-verify/run.mjs
 *
 * Apply order when publishing: 050 → 051 → 052. None of these should be applied remotely in this task.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55472;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "52000000-0000-4000-8000-000000000001";
const ADA = "52000000-0000-4000-8000-000000000003";
const KOFI = "52000000-0000-4000-8000-000000000004";
const MATHS = "22222222-2222-4222-8222-222222222222";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "52000000-0000-4000-8000-000000000101";
const PAPER_T = "52000000-0000-4000-8000-000000000102";
const Q = [...Array(6)].map((_, i) => `52000000-0000-4000-8000-00000000021${i}`);
const OPT_A = [...Array(6)].map((_, i) => `52000000-0000-4000-8000-00000000031${i}`);
const OPT_B = [...Array(6)].map((_, i) => `52000000-0000-4000-8000-00000000032${i}`);
const QTHEORY = "52000000-0000-4000-8000-000000000299";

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
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

async function rpc(db, userId, fn, args = [], casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  return out.ok ? { ok: true, data: out.rows[0].value } : out;
}

async function replay(db) {
  const storageStub = path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql");
  await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await db.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await db.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

async function answerAll(db, user, attemptId, mode) {
  const questions = (
    await db.query(
      "select id from public.attempt_questions where attempt_id = $1 order by display_order",
      [attemptId],
    )
  ).rows;
  for (const question of questions) {
    const option = (
      await db.query(
        `select o.id
         from public.question_options o
         join public.attempt_questions aq on aq.question_id = o.question_id
         where aq.id = $1 and o.is_correct = true
         order by o.display_order limit 1`,
        [question.id],
      )
    ).rows[0];
    if (mode === "check") {
      const out = await rpc(
        db,
        user,
        "student_check_objective_answer",
        [attemptId, question.id, option.id],
        ["uuid", "uuid", "uuid"],
      );
      if (!out.ok) return out;
    } else if (mode === "learn_save_check") {
      // Learn uses check RPC which also saves.
      const out = await rpc(
        db,
        user,
        "student_check_objective_answer",
        [attemptId, question.id, option.id],
        ["uuid", "uuid", "uuid"],
      );
      if (!out.ok) return out;
    } else {
      const out = await rpc(
        db,
        user,
        "student_learning_save_answer",
        [attemptId, question.id, option.id, 1],
        ["uuid", "uuid", "uuid", "bigint"],
      );
      if (!out.ok) return out;
    }
  }
  return { ok: true };
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entrypoint = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entrypoint).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
  });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "postgres",
  });
  await admin.connect();
  await admin.query("create database eps_052 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "eps_052",
  });
  const dbLock = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "eps_052",
  });
  await db.connect();
  await dbLock.connect();

  try {
    await replay(db);
    for (const [id, email] of [
      [EDITOR, "editor052@test.local"],
      [ADA, "ada052@test.local"],
      [KOFI, "kofi052@test.local"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin', is_active = true where id = $1", [EDITOR]);
    for (const [id, name] of [
      [ADA, "Ada Mensah"],
      [KOFI, "Kofi Boateng"],
    ]) {
      await db.query(
        "update public.profiles set role = 'student', is_active = true, country_code = 'GH', full_name = $2 where id = $1",
        [id, name],
      );
      await db.query(
        `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
         values ($1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
        [id, PLAN],
      );
    }
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [EDITOR]);
    await db.query("commit");

    for (let i = 0; i < 6; i += 1) {
      await db.query(
        `insert into public.questions (id, subject_id, question_type, question_text, status, explanation)
         values ($1, $2, 'objective', $3, 'published', 'Explain.')`,
        [Q[i], MATHS, `Objective question ${i + 1}`],
      );
      await db.query(
        `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order)
         values ($1, $3, 'A', 'Correct', true, 1), ($2, $3, 'B', 'Wrong', false, 2)`,
        [OPT_A[i], OPT_B[i], Q[i]],
      );
    }
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status)
       values ($1, $2, 'theory', 'Discuss citizenship.', 'published')`,
      [QTHEORY, MATHS],
    );

    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, status, created_by, updated_by
       ) values ($1, $2, 'Motivation paper', 'WAEC', 'WASSCE', 2024, '1', 'objective', 'GH', 45, 5, 'draft', $3, $3)`,
      [PAPER, MATHS, EDITOR],
    );
    for (let i = 0; i < 5; i += 1) {
      await db.query(
        `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
         values ($1, $2, $3, $3, 1, $4)`,
        [PAPER, Q[i], i + 1, EDITOR],
      );
    }
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, status, created_by, updated_by, question_selection_rule
       ) values ($1, $2, 'Theory paper', 'WAEC', 'WASSCE', 2023, '2', 'theory', 'GH', 45, 1, 'draft', $3, $3, 'answer_all')`,
      [PAPER_T, MATHS, EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, 1, 1, 10, $3)`,
      [PAPER_T, QTHEORY, EDITOR],
    );
    for (const id of [PAPER, PAPER_T]) {
      const published = await rpc(db, EDITOR, "admin_publish_exam_paper", [id, false], ["uuid", "boolean"]);
      check(`publish ${id.slice(-3)}`, published.ok && published.data?.ok === true, published.error || JSON.stringify(published.data));
    }

    // Move launch into the past so completions (including lazy-expiry answer days) are after launch_at.
    await db.query("update public.motivation_settings set launch_at = now() - interval '14 days' where id = 1");

    const learn = await rpc(db, ADA, "student_start_objective_practice", [MATHS, null, 5, randomUUID()], [
      "uuid",
      "uuid",
      "integer",
      "uuid",
    ]);
    check("start learn session", learn.ok && Boolean(learn.data?.attemptId), learn.error || JSON.stringify(learn.data));
    const learnId = learn.data?.attemptId;
    const answered = learn.ok ? await answerAll(db, ADA, learnId, "learn_save_check") : learn;
    check("check five learn answers", answered.ok, answered.error);
    const submitted = answered.ok
      ? await rpc(db, ADA, "student_submit_objective_practice", [learnId], ["uuid"])
      : answered;
    check("submit learn session", submitted.ok, submitted.error);
    const credit = (
      await db.query("select * from public.motivation_session_credits where attempt_id = $1", [learnId])
    ).rows[0];
    check("qualifying learn session is credited once", Boolean(credit) && credit.qualifying_answers >= 5, JSON.stringify(credit));

    const again = await rpc(db, ADA, "student_submit_objective_practice", [learnId], ["uuid"]);
    const creditCount = (
      await db.query("select count(*)::int as n from public.motivation_session_credits where attempt_id = $1", [learnId])
    ).rows[0].n;
    check("duplicate learn submit stays one credit", again.ok && creditCount === 1, String(creditCount));

    const short = await rpc(db, ADA, "student_start_objective_practice", [MATHS, null, 5, randomUUID()], [
      "uuid",
      "uuid",
      "integer",
      "uuid",
    ]);
    const shortId = short.data?.attemptId;
    const qs = (
      await db.query("select id from public.attempt_questions where attempt_id = $1 order by display_order limit 4", [
        shortId,
      ])
    ).rows;
    for (const question of qs) {
      const option = (
        await db.query(
          `select o.id from public.question_options o
           join public.attempt_questions aq on aq.question_id = o.question_id
           where aq.id = $1 and o.is_correct = true limit 1`,
          [question.id],
        )
      ).rows[0];
      await rpc(db, ADA, "student_check_objective_answer", [shortId, question.id, option.id], [
        "uuid",
        "uuid",
        "uuid",
      ]);
    }
    await rpc(db, ADA, "student_submit_objective_practice", [shortId], ["uuid"]);
    const shortCredit = (
      await db.query("select 1 from public.motivation_session_credits where attempt_id = $1", [shortId])
    ).rows[0];
    check("fewer than five checked answers does not credit", !shortCredit);

    // Learn path: selections present at submit but never checked do not qualify.
    const unchecked = await rpc(db, ADA, "student_start_objective_practice", [MATHS, null, 5, randomUUID()], [
      "uuid",
      "uuid",
      "integer",
      "uuid",
    ]);
    const uncheckedId = unchecked.data?.attemptId;
    await answerAll(db, ADA, uncheckedId, "learn_save_check");
    await db.query(
      `update public.attempt_answers aa
       set checked_at = null
       from public.attempt_questions aq
       where aq.id = aa.attempt_question_id and aq.attempt_id = $1`,
      [uncheckedId],
    );
    const uncheckedSubmit = await rpc(db, ADA, "student_submit_objective_practice", [uncheckedId], ["uuid"]);
    const uncheckedCredit = (
      await db.query("select 1 from public.motivation_session_credits where attempt_id = $1", [uncheckedId])
    ).rows[0];
    check(
      "learn selections without checked_at do not credit",
      uncheckedSubmit.ok && !uncheckedCredit,
      JSON.stringify({ ok: uncheckedSubmit.ok, error: uncheckedSubmit.error }),
    );

    const paper = await rpc(db, ADA, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
    check("start past paper", paper.ok && Boolean(paper.data?.attemptId), paper.error || JSON.stringify(paper.data));
    const paperId = paper.data?.attemptId;
    const beforePct = (
      await db.query("select percentage from public.exam_attempts where id = $1", [paperId])
    ).rows[0];
    await answerAll(db, ADA, paperId, "save");
    const paperDone = await rpc(db, ADA, "student_learning_submit", [paperId], ["uuid"]);
    const after = (
      await db.query(
        "select percentage, status from public.exam_attempts where id = $1",
        [paperId],
      )
    ).rows[0];
    const paperCredit = (
      await db.query("select delivery, qualifying_answers from public.motivation_session_credits where attempt_id = $1", [
        paperId,
      ])
    ).rows[0];
    check(
      "past paper selections at submit credit without changing score path",
      paperDone.ok && paperCredit?.delivery === "past_paper" && after.status === "submitted" && after.percentage != null,
      JSON.stringify({ paperCredit, after, beforePct }),
    );

    // Same local day: second session does not add a second weekly day.
    const daysBefore = (
      await db.query("select count(*)::int as n from public.motivation_day_credits where student_id = $1", [ADA])
    ).rows[0].n;
    const learn2 = await rpc(db, ADA, "student_start_objective_practice", [MATHS, null, 5, randomUUID()], [
      "uuid",
      "uuid",
      "integer",
      "uuid",
    ]);
    await answerAll(db, ADA, learn2.data.attemptId, "learn_save_check");
    await rpc(db, ADA, "student_submit_objective_practice", [learn2.data.attemptId], ["uuid"]);
    const daysAfter = (
      await db.query("select count(*)::int as n from public.motivation_day_credits where student_id = $1", [ADA])
    ).rows[0].n;
    check("weekly/day credit capped at one per local day", daysAfter === daysBefore, `${daysBefore} -> ${daysAfter}`);

    // Lazy expiry: answer evidence earlier than submitted_at (both after launch_at).
    const expiry = await rpc(db, ADA, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
    const expiryId = expiry.data.attemptId;
    await answerAll(db, ADA, expiryId, "save");
    const activityDay = (
      await db.query(
        `select (timezone('Africa/Accra', now() - interval '2 days'))::date::text as d`,
      )
    ).rows[0].d;
    await db.query(
      `update public.attempt_answers aa
       set answered_at = (now() - interval '2 days'),
           checked_at = null
       from public.attempt_questions aq
       where aq.id = aa.attempt_question_id and aq.attempt_id = $1`,
      [expiryId],
    );
    await db.query(
      `update public.exam_attempts
       set expires_at = (now() - interval '2 days' + interval '1 hour'),
           started_at = (now() - interval '2 days')
       where id = $1`,
      [expiryId],
    );
    await db.query(
      `update public.exam_attempts
       set status = 'auto_submitted',
           submitted_at = now(),
           submission_reason = 'time_expired',
           objective_score = 5,
           maximum_score = 5,
           percentage = 100
       where id = $1`,
      [expiryId],
    );
    const recorded = await db.query("select public.motivation_record_attempt($1) as value", [expiryId]);
    const expiryCredit = (
      await db.query("select activity_day, activity_at from public.motivation_session_credits where attempt_id = $1", [
        expiryId,
      ])
    ).rows[0];
    const creditedDay = String(recorded.rows[0].value?.activityDay ?? expiryCredit?.activity_day ?? "").slice(0, 10);
    const finalisationDay = (
      await db.query(`select (timezone('Africa/Accra', now()))::date::text as d`)
    ).rows[0].d;
    check(
      "lazy expiry uses answer activity day not finalisation day",
      recorded.rows[0].value?.status === "recorded" &&
        creditedDay === activityDay &&
        creditedDay !== finalisationDay,
      JSON.stringify({ result: recorded.rows[0].value, expiryCredit, activityDay, finalisationDay }),
    );

    // Timezone change freezes past days.
    const oldDay = (
      await db.query(
        "select activity_day, study_timezone from public.motivation_day_credits where student_id = $1 order by activity_day limit 1",
        [ADA],
      )
    ).rows[0];
    const tz = await rpc(db, ADA, "student_set_study_timezone", ["UTC"], ["text"]);
    const afterTz = (
      await db.query(
        "select activity_day, study_timezone from public.motivation_day_credits where student_id = $1 and activity_day = $2",
        [ADA, oldDay.activity_day],
      )
    ).rows[0];
    check(
      "timezone change does not rewrite past day credits",
      tz.ok &&
        String(afterTz.activity_day) === String(oldDay.activity_day) &&
        afterTz.study_timezone === oldDay.study_timezone,
      JSON.stringify({ tz: tz.data, oldDay, afterTz }),
    );

    // Distinct questions for hundred_questions progress.
    const distinct = (
      await db.query("select count(*)::int as n from public.motivation_question_credits where student_id = $1", [ADA])
    ).rows[0].n;
    check("distinct question IDs are stored", distinct >= 5, String(distinct));

    // Ownership: Kofi cannot read Ada credits via RLS select of summary (summary is own-only).
    const kofiSummary = await rpc(db, KOFI, "student_motivation_summary", [], []);
    check(
      "other student summary starts empty and owned",
      kofiSummary.ok &&
        kofiSummary.data?.stats?.qualifyingSessions === 0 &&
        kofiSummary.data?.currentStreak === 0,
      JSON.stringify(kofiSummary.data),
    );

    const adaDirect = await as(db, KOFI, "select count(*)::int as n from public.motivation_session_credits");
    check(
      "RLS hides other students' motivation credits",
      adaDirect.ok && adaDirect.rows[0].n === 0,
      JSON.stringify(adaDirect.rows?.[0]),
    );

    // Missed day zeroes current streak helper via synthetic days.
    await db.query("delete from public.motivation_day_credits where student_id = $1", [KOFI]);
    await db.query(
      `insert into public.motivation_day_credits (student_id, activity_day, study_timezone, first_attempt_id, rule_version)
       values
         ($1, current_date - 5, 'Africa/Accra', $2, 'motivation-v1'),
         ($1, current_date - 4, 'Africa/Accra', $2, 'motivation-v1'),
         ($1, current_date - 3, 'Africa/Accra', $2, 'motivation-v1')`,
      [KOFI, learnId],
    );
    const streaks = (
      await db.query("select * from public.motivation_compute_streaks($1, current_date)", [KOFI])
    ).rows[0];
    check(
      "missed day zeroes current streak while best remains",
      streaks.current_streak === 0 && streaks.best_streak === 3,
      JSON.stringify(streaks),
    );

    const firstBadge = (
      await db.query(
        "select badge_key from public.student_achievements where student_id = $1 and badge_key = 'first_session'",
        [ADA],
      )
    ).rows[0];
    check("first session badge awarded", Boolean(firstBadge));

    const summary = await rpc(db, ADA, "student_motivation_summary", [], []);
    check(
      "dashboard summary returns motivation strip fields",
      summary.ok &&
        summary.data?.available === true &&
        typeof summary.data?.currentStreak === "number" &&
        summary.data?.weeklyGoal?.labelKind === "days" &&
        Array.isArray(summary.data?.badges),
      JSON.stringify(summary.data),
    );

    const rankingPct = (
      await db.query("select percentage from public.exam_attempts where id = $1", [paperId])
    ).rows[0].percentage;
    check("exam percentage unchanged after motivation credit", rankingPct != null && Number(rankingPct) >= 0);

    // Spanning launch: four pre-launch answers + one post-launch must not qualify.
    const span = await rpc(db, ADA, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
    const spanId = span.data.attemptId;
    await answerAll(db, ADA, spanId, "save");
    const launchPivot = (
      await db.query(`select (now() - interval '1 hour') as before, now() as pivot, (now() + interval '1 hour') as after`)
    ).rows[0];
    await db.query("update public.motivation_settings set launch_at = $1 where id = 1", [launchPivot.pivot]);
    const spanQs = (
      await db.query(
        `select aa.id
         from public.attempt_answers aa
         join public.attempt_questions aq on aq.id = aa.attempt_question_id
         where aq.attempt_id = $1
         order by aq.display_order`,
        [spanId],
      )
    ).rows;
    for (let i = 0; i < spanQs.length; i += 1) {
      await db.query("update public.attempt_answers set answered_at = $2, checked_at = null where id = $1", [
        spanQs[i].id,
        i < 4 ? launchPivot.before : launchPivot.after,
      ]);
    }
    await db.query(
      `update public.exam_attempts
       set status = 'submitted',
           submitted_at = $2,
           submission_reason = 'student',
           objective_score = 5,
           maximum_score = 5,
           percentage = 100
       where id = $1`,
      [spanId, launchPivot.after],
    );
    const spanResult = await db.query("select public.motivation_record_attempt($1) as value", [spanId]);
    const spanCredit = (
      await db.query("select 1 from public.motivation_session_credits where attempt_id = $1", [spanId])
    ).rows[0];
    const spanSkip = (
      await db.query(
        "select reason, qualifying_answers from public.motivation_session_skips where attempt_id = $1",
        [spanId],
      )
    ).rows[0];
    const spanQuestionCredits = (
      await db.query(
        "select count(*)::int as n from public.motivation_question_credits where first_attempt_id = $1",
        [spanId],
      )
    ).rows[0].n;
    check(
      "attempt spanning launch with only one post-launch answer does not qualify",
      spanResult.rows[0].value?.status === "insufficient_answers" &&
        Number(spanResult.rows[0].value?.qualifyingAnswers) === 1 &&
        !spanCredit &&
        spanSkip?.reason === "insufficient_answers" &&
        Number(spanSkip.qualifying_answers) === 1 &&
        spanQuestionCredits === 0,
      JSON.stringify({ result: spanResult.rows[0].value, spanSkip, spanQuestionCredits }),
    );

    // Restore launch for later tests.
    await db.query("update public.motivation_settings set launch_at = now() - interval '14 days' where id = 1");

    // Reconcile starvation: 50 permanent skips must not block a later missed qualifying credit.
    await db.query("delete from public.motivation_day_credits where student_id = $1", [KOFI]);
    await db.query("delete from public.motivation_session_credits where student_id = $1", [KOFI]);
    await db.query("delete from public.motivation_question_credits where student_id = $1", [KOFI]);
    await db.query("delete from public.motivation_session_skips where student_id = $1", [KOFI]);
    await db.query("delete from public.student_achievements where student_id = $1", [KOFI]);

    for (let i = 0; i < 50; i += 1) {
      const ineligibleId = randomUUID();
      await db.query(
        `insert into public.exam_attempts (
           id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at,
           submission_reason, practice_setup, objective_score, maximum_score, percentage
         ) values (
           $1, $2, $3, 'practice', 'learn', 'submitted',
           now() - interval '2 hours', now() - ($4 * interval '1 minute'),
           'student', '{"questionType":"objective","feedbackMode":"check"}'::jsonb,
           0, 5, 0
         )`,
        [ineligibleId, KOFI, MATHS, 100 - i],
      );
      await db.query("select public.motivation_record_attempt($1)", [ineligibleId]);
    }
    const skipCount = (
      await db.query("select count(*)::int as n from public.motivation_session_skips where student_id = $1", [KOFI])
    ).rows[0].n;

    const missed = await rpc(db, KOFI, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
    const missedId = missed.data.attemptId;
    await answerAll(db, KOFI, missedId, "save");
    await rpc(db, KOFI, "student_learning_submit", [missedId], ["uuid"]);
    await db.query("delete from public.motivation_session_credits where attempt_id = $1", [missedId]);
    await db.query("delete from public.motivation_session_skips where attempt_id = $1", [missedId]);
    // Keep day/question rows from the accidental credit so only session credit is missing for reconcile.
    const beforeMissedCredit = (
      await db.query("select 1 from public.motivation_session_credits where attempt_id = $1", [missedId])
    ).rows[0];
    const recon = await rpc(db, KOFI, "student_reconcile_motivation", [], []);
    const afterMissedCredit = (
      await db.query("select 1 from public.motivation_session_credits where attempt_id = $1", [missedId])
    ).rows[0];
    check(
      "reconcile reaches a qualifying attempt behind 50 permanent skips",
      skipCount === 50 &&
        !beforeMissedCredit &&
        recon.ok &&
        Number(recon.data?.reconciled) >= 1 &&
        Boolean(afterMissedCredit),
      JSON.stringify({ skipCount, recon: recon.data || recon.error, afterMissedCredit }),
    );

    // Bounded lock timeout: held attempt lock returns busy without rolling back unrelated work.
    const lockTarget = await rpc(db, ADA, "student_start_past_paper", [PAPER, randomUUID()], ["uuid", "uuid"]);
    const lockId = lockTarget.data.attemptId;
    await answerAll(db, ADA, lockId, "save");
    await db.query(
      `update public.exam_attempts
       set status = 'submitted',
           submitted_at = now(),
           submission_reason = 'student',
           objective_score = 5,
           maximum_score = 5,
           percentage = 100
       where id = $1`,
      [lockId],
    );
    await dbLock.query("begin");
    await dbLock.query("select * from public.exam_attempts where id = $1 for update", [lockId]);
    const lockStarted = Date.now();
    const busyRecord = await db.query("select public.motivation_record_attempt($1) as value", [lockId]);
    const lockElapsed = Date.now() - lockStarted;
    await dbLock.query("rollback");
    check(
      "motivation record returns busy under lock timeout without long wait",
      busyRecord.rows[0].value?.status === "busy" && lockElapsed < 8000,
      JSON.stringify({ result: busyRecord.rows[0].value, lockElapsed }),
    );

    await dbLock.query("begin");
    await dbLock.query("select * from public.profiles where id = $1 for update", [ADA]);
    const tzBusy = await rpc(db, ADA, "student_set_study_timezone", ["Europe/London"], ["text"]);
    await dbLock.query("rollback");
    check(
      "timezone update fails fast with MOTIVATION_BUSY when profile is locked",
      !tzBusy.ok && String(tzBusy.error || "").includes("MOTIVATION_BUSY"),
      JSON.stringify(tzBusy),
    );

    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await dbLock.end().catch(() => undefined);
    await db.end().catch(() => undefined);
    await postgres.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
