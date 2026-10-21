/**
 * Isolated proof for academic rankings.
 * Replays local migrations on disposable Postgres. No remote database and no paid calls.
 *
 *   node scripts/local-050-academic-rankings-verify/run.mjs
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
const port = 55470;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "50000000-0000-4000-8000-000000000001";
const LIMITED = "50000000-0000-4000-8000-000000000002";
const ADA = "50000000-0000-4000-8000-000000000003";
const KOFI = "50000000-0000-4000-8000-000000000004";
const ESI = "50000000-0000-4000-8000-000000000005";
const YAW = "50000000-0000-4000-8000-000000000006";
const KOJO = "50000000-0000-4000-8000-000000000007";
const ABENA = "50000000-0000-4000-8000-000000000008";
const MATHS = "22222222-2222-4222-8222-222222222222";
const PLAN = "55555555-5555-4555-8555-555555555555";
const QOBJ = "50000000-0000-4000-8000-000000000201";
const QTHEORY = "50000000-0000-4000-8000-000000000202";
const OPT_A = "50000000-0000-4000-8000-000000000301";
const OPT_B = "50000000-0000-4000-8000-000000000302";
const PAPER_A = "50000000-0000-4000-8000-000000000101";
const PAPER_B = "50000000-0000-4000-8000-000000000102";
const PAPER_C = "50000000-0000-4000-8000-000000000103";
const PAPER_D = "50000000-0000-4000-8000-000000000104";
const PAPER_E = "50000000-0000-4000-8000-000000000105";
const PAPER_T = "50000000-0000-4000-8000-000000000106";
const PAPER_F = "50000000-0000-4000-8000-000000000107";
const PAPER_G = "50000000-0000-4000-8000-000000000108";
const PAPER_H = "50000000-0000-4000-8000-000000000109";
const PAPER_I = "50000000-0000-4000-8000-000000000110";

const STUDENTS = [
  [ADA, "ama.mensah@test.local", "Ama Mensah", "233241234567"],
  [KOFI, "kofi.boateng@test.local", "Kofi Boateng", "233241110004"],
  [ESI, "esi.owusu@test.local", "Esi Owusu", "233241110005"],
  [YAW, "yaw.mensah@test.local", "Yaw Mensah", "233241110006"],
  [KOJO, "kojo.asare@test.local", "Kojo Asare", "233241110007"],
  [ABENA, "abena.darko@test.local", "Abena Darko", "233241110008"],
];

const PRIVATE_KEYS = new Set([
  "email", "fullName", "full_name", "phone", "studentId", "student_id", "attemptId", "attempt_id",
  "avatar", "avatarPath", "avatar_path", "correctOptionId", "correctOption", "answerKey", "answer_key", "explanation",
]);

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

function privatePaths(value, trail = "") {
  const found = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => found.push(...privatePaths(item, `${trail}[${index}]`)));
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (PRIVATE_KEYS.has(key)) found.push(`${trail}.${key}`);
      found.push(...privatePaths(child, `${trail}.${key}`));
    }
  }
  return found;
}

async function start(db, user, paper) {
  const started = await rpc(db, user, "student_start_past_paper", [paper, randomUUID()], ["uuid", "uuid"]);
  if (!started.ok) return started;
  const row = (await db.query(
    "select ranking_opt_in, ranking_nickname, ranking_conditions_hash, percentage, status from public.exam_attempts where id = $1",
    [started.data.attemptId],
  )).rows[0];
  return { ok: true, attemptId: started.data.attemptId, payload: started.data, ...row };
}

async function answer(db, user, attemptId, correct) {
  const question = (await db.query(
    "select id from public.attempt_questions where attempt_id = $1 order by display_order limit 1",
    [attemptId],
  )).rows[0];
  const option = (await db.query(
    `select o.id
     from public.question_options o
     join public.attempt_questions aq on aq.question_id = o.question_id
     where aq.attempt_id = $1 and o.is_correct = $2
     order by o.display_order limit 1`,
    [attemptId, correct],
  )).rows[0];
  return rpc(db, user, "student_learning_save_answer", [attemptId, question.id, option.id, 1], ["uuid", "uuid", "uuid", "bigint"]);
}

async function finish(db, user, attemptId) {
  return rpc(db, user, "student_learning_submit", [attemptId], ["uuid"]);
}

async function entry(db, student, paper) {
  const rows = (await db.query(
    `select id, attempt_id, percentage, hidden_by_withdrawal, excluded_at is not null as excluded,
            display_nickname, nickname_frozen, display_redacted, cohort_id
     from public.ranking_entries where student_id = $1 and exam_paper_id = $2`,
    [student, paper],
  )).rows;
  return rows[0] ?? null;
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entrypoint = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entrypoint).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_050 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_050" });
  const db2 = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_050" });
  const dbLock = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_050" });
  await db.connect();
  await db2.connect();
  await dbLock.connect();

  try {
    await replay(db);
    for (const [id, email] of [[EDITOR, "editor050@test.local"], [LIMITED, "limited050@test.local"], ...STUDENTS.map(([id, email]) => [id, email])]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin', is_active = true where id = any($1::uuid[])", [[EDITOR, LIMITED]]);
    for (const [id, , name, phone] of STUDENTS) {
      await db.query(
        "update public.profiles set role = 'student', is_active = true, country_code = 'GH', full_name = $2, phone = $3 where id = $1",
        [id, name, phone],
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
    await db.query("select public.admin_bootstrap_membership($1, 'sub_admin', null, null, $2::text[])", [LIMITED, ["students.view"]]);
    await db.query("commit");

    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty, explanation)
       values ($1, $2, 'objective', 'Which duty belongs to a citizen?', 'draft', null, 'Citizenship includes lawful duties.')`,
      [QOBJ, MATHS],
    );
    await db.query(
      `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order)
       values ($1, $3, 'A', 'Obey the law', true, 1), ($2, $3, 'B', 'Ignore the law', false, 2)`,
      [OPT_A, OPT_B, QOBJ],
    );
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty)
       values ($1, $2, 'theory', 'Discuss one duty of a citizen.', 'draft', null)`,
      [QTHEORY, MATHS],
    );
    const papers = [
      [PAPER_A, 2016, "objective", "Consent paper"],
      [PAPER_B, 2017, "objective", "Conditions paper"],
      [PAPER_C, 2018, "objective", "Board paper"],
      [PAPER_D, 2019, "objective", "Concurrent paper"],
      [PAPER_E, 2020, "objective", "Expiry paper"],
      [PAPER_T, 2021, "theory", "Theory paper"],
      [PAPER_F, 2022, "objective", "Delayed first paper"],
      [PAPER_G, 2023, "objective", "Rejoin paper"],
      [PAPER_H, 2024, "objective", "Unrecorded paper"],
      [PAPER_I, 2025, "objective", "Busy start paper"],
    ];
    for (const [id, year, type, title] of papers) {
      await db.query(
        `insert into public.exam_papers (
           id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
           duration_minutes, expected_question_count, status, created_by, updated_by
         ) values ($1, $2, $3, 'WAEC', 'WASSCE', $4, '1', $5, 'GH', 30, 1, 'draft', $6, $6)`,
        [id, MATHS, title, year, type, EDITOR],
      );
      await db.query(
        `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
         values ($1, $2, 1, 1, 1, $3)`,
        [id, type === "theory" ? QTHEORY : QOBJ, EDITOR],
      );
    }
    await db.query("update public.exam_papers set question_selection_rule = 'answer_all' where id = $1", [PAPER_T]);
    for (const id of [PAPER_A, PAPER_B, PAPER_C, PAPER_D, PAPER_E, PAPER_T, PAPER_F, PAPER_G, PAPER_H, PAPER_I]) {
      const published = await rpc(db, EDITOR, "admin_publish_exam_paper", [id, false], ["uuid", "boolean"]);
      check(`publish ${id.slice(-3)}`, published.ok && published.data?.ok === true, published.error || JSON.stringify(published.data));
    }

    const priv = await as(db, ADA, `
      select
        has_table_privilege('authenticated', 'public.ranking_entries', 'SELECT') as can_select,
        has_table_privilege('authenticated', 'public.ranking_entries', 'INSERT') as can_insert,
        has_table_privilege('authenticated', 'public.ranking_entries', 'UPDATE') as can_update`);
    const privileges = priv.rows?.[0];
    check("students cannot read or write ranking tables directly", priv.ok && !privileges.can_select && !privileges.can_insert && !privileges.can_update, JSON.stringify(privileges));

    const nameRejected = await rpc(db, ADA, "student_set_ranking_participation", [true, "Ama Mensah"], ["boolean", "text"]);
    const emailRejected = await rpc(db, ADA, "student_set_ranking_participation", [true, "ama.mensah"], ["boolean", "text"]);
    const phoneRejected = await rpc(db, ADA, "student_set_ranking_participation", [true, "233241234567"], ["boolean", "text"]);
    check("nickname cannot be the full name, email or phone", !nameRejected.ok && nameRejected.error.includes("RANKING_NICKNAME_IS_NAME") && !emailRejected.ok && emailRejected.error.includes("RANKING_NICKNAME_IS_EMAIL") && !phoneRejected.ok && phoneRejected.error.includes("RANKING_NICKNAME_IS_PHONE"), [nameRejected.error, emailRejected.error, phoneRejected.error].join(" | "));

    const withoutConsent = await start(db, ESI, PAPER_A);
    const withoutSubmit = withoutConsent.ok ? await finish(db, ESI, withoutConsent.attemptId) : withoutConsent;
    const withoutEntry = await entry(db, ESI, PAPER_A);
    check(
      "a start without consent is frozen out and does not rank",
      withoutConsent.ok && withoutConsent.ranking_opt_in === false && withoutSubmit.ok && !withoutEntry,
      withoutConsent.error || withoutSubmit.error || JSON.stringify(withoutConsent.ranking_opt_in),
    );
    const joinedLate = await rpc(db, ESI, "student_set_ranking_participation", [true, "Esi"], ["boolean", "text"]);
    const stillOut = (await db.query("select ranking_opt_in from public.exam_attempts where id = $1", [withoutConsent.attemptId])).rows[0];
    check("joining later does not make the earlier attempt eligible", joinedLate.ok && stillOut.ranking_opt_in === false && !(await entry(db, ESI, PAPER_A)), joinedLate.error);

    const launch = (await db.query("select launch_at from public.ranking_settings where singleton")).rows[0].launch_at;
    await db.query("update public.ranking_settings set launch_at = clock_timestamp() + interval '1 day'");
    const beforeLaunch = await start(db, ESI, PAPER_A);
    await db.query("update public.ranking_settings set launch_at = $1", [launch]);
    const beforeSubmit = beforeLaunch.ok ? await finish(db, ESI, beforeLaunch.attemptId) : beforeLaunch;
    check(
      "an attempt started before launch stays ineligible after launch is restored",
      beforeLaunch.ok && beforeLaunch.ranking_opt_in === false && beforeSubmit.ok && !(await entry(db, ESI, PAPER_A)),
      beforeLaunch.error || beforeSubmit.error,
    );
    const afterLaunch = await start(db, ESI, PAPER_A);
    const afterAnswer = afterLaunch.ok ? await answer(db, ESI, afterLaunch.attemptId, false) : afterLaunch;
    const afterSubmit = afterAnswer.ok ? await finish(db, ESI, afterLaunch.attemptId) : afterAnswer;
    const consentEntry = await entry(db, ESI, PAPER_A);
    const scored = (await db.query("select percentage, objective_score, maximum_score from public.exam_attempts where id = $1", [afterLaunch.attemptId])).rows[0];
    check(
      "the first consented completion after launch is the ranking entry and keeps the exam percentage",
      afterLaunch.ranking_opt_in === true && afterLaunch.ranking_nickname === "Esi" && afterSubmit.ok && consentEntry && Number(consentEntry.percentage) === Number(scored.percentage) && Number(scored.percentage) === 0 && Number(scored.objective_score) === 0,
      afterLaunch.error || afterSubmit.error || JSON.stringify(scored),
    );

    for (const [id, nickname] of [[ADA, "Ada"], [KOFI, "Kofi"], [YAW, "Yaw"], [KOJO, "Kojo"], [ABENA, "Abena"]]) {
      const joined = await rpc(db, id, "student_set_ranking_participation", [true, nickname], ["boolean", "text"]);
      check(`join ${nickname}`, joined.ok && joined.data.nickname === nickname && joined.data.participate === true, joined.error);
    }

    const cohortOne = await start(db, ADA, PAPER_B);
    await db.query("update public.exam_papers set duration_minutes = 45 where id = $1", [PAPER_B]);
    await db.query("update public.questions set question_text = question_text || ' Revised.' where id = $1", [QOBJ]);
    const cohortTwo = await start(db, KOFI, PAPER_B);
    const cohortSubmitA = cohortOne.ok ? await answer(db, ADA, cohortOne.attemptId, true).then((saved) => saved.ok ? finish(db, ADA, cohortOne.attemptId) : saved) : cohortOne;
    const cohortSubmitB = cohortTwo.ok ? await answer(db, KOFI, cohortTwo.attemptId, true).then((saved) => saved.ok ? finish(db, KOFI, cohortTwo.attemptId) : saved) : cohortTwo;
    const cohorts = (await db.query("select id, version_number, conditions_hash, duration_minutes from public.ranking_cohorts where exam_paper_id = $1 order by version_number", [PAPER_B])).rows;
    const adaCohort = await entry(db, ADA, PAPER_B);
    const kofiCohort = await entry(db, KOFI, PAPER_B);
    check(
      "the same paper with a new duration and question text is a separate cohort",
      cohortOne.ranking_conditions_hash && cohortTwo.ranking_conditions_hash && cohortOne.ranking_conditions_hash !== cohortTwo.ranking_conditions_hash && cohorts.length === 2 && adaCohort.cohort_id !== kofiCohort.cohort_id && Number(cohorts[0].duration_minutes) === 30 && Number(cohorts[1].duration_minutes) === 45,
      JSON.stringify({ hashes: [cohortOne.ranking_conditions_hash, cohortTwo.ranking_conditions_hash], cohorts, errors: [cohortSubmitA.error, cohortSubmitB.error] }),
    );

    const boardPlan = [[ADA, true], [KOFI, true], [ESI, false], [YAW, false], [KOJO, false]];
    const boardAttempts = [];
    for (const [id, correct] of boardPlan) {
      const opened = await start(db, id, PAPER_C);
      const saved = opened.ok ? await answer(db, id, opened.attemptId, correct) : opened;
      const submitted = saved.ok ? await finish(db, id, opened.attemptId) : saved;
      boardAttempts.push({ id, attemptId: opened.attemptId, submitted, percentage: submitted.ok ? submitted.data.percentage : null });
      check(`board completion ${id.slice(-1)}`, submitted.ok && (correct ? Number(submitted.data.percentage) === 100 : Number(submitted.data.percentage) === 0), submitted.error || JSON.stringify(submitted.data?.percentage));
    }
    const retry = await finish(db, ADA, boardAttempts[0].attemptId);
    const adaBoard = await entry(db, ADA, PAPER_C);
    const boardCount = (await db.query("select count(*)::int as n from public.ranking_entries where exam_paper_id = $1", [PAPER_C])).rows[0].n;
    check("submitting the same attempt again does not add a second entry", retry.ok && boardCount === 5 && adaBoard.attempt_id === boardAttempts[0].attemptId, retry.error || String(boardCount));

    const slug = (await db.query("select slug from public.subjects where id = $1", [MATHS])).rows[0].slug;
    const page = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const board = page.data?.board;
    const ranks = new Map((board?.rows ?? []).map((row) => [row.nickname, row.rank]));
    const tied = (board?.rows ?? []).filter((row) => Number(row.score) === 100);
    const slower = tied[0] ? (await db.query("select time_used_seconds from public.exam_attempts where id = (select attempt_id from public.ranking_entries where id = $1)", [tied[0].entryId])).rows[0] : null;
    if (tied[0]) await db.query("update public.exam_attempts set time_used_seconds = 20 where id = (select attempt_id from public.ranking_entries where id = $1)", [tied[0].entryId]);
    if (tied[1]) await db.query("update public.exam_attempts set time_used_seconds = 900 where id = (select attempt_id from public.ranking_entries where id = $1)", [tied[1].entryId]);
    const timed = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const timedRows = timed.data?.board?.rows ?? [];
    const blob = JSON.stringify(timed.data);
    const secrets = [ADA, KOFI, ESI, YAW, KOJO, ABENA, "ama.mensah@test.local", "Ama Mensah", "233241234567", "Citizenship includes lawful duties", "correctOptionId"];
    check(
      "five visible scores use competition rank, the tied top percent and the cohort average",
      page.ok && board?.ready === true && board.participants === 5 && Number(board.average) === 40 && tied.length === 2 && tied.every((row) => row.rank === 1) && ranks.get("Esi") === 3 && board.you?.rank === 1 && board.you?.topPercent === 40 && board.podium?.map((place) => place.rank).join(",") === "1,3",
      JSON.stringify({ ready: board?.ready, participants: board?.participants, average: board?.average, ranks: [...ranks], you: board?.you, podium: board?.podium?.map((place) => place.rank), error: page.error }),
    );
    check(
      "a faster finish does not change the shared rank and the payload has no private identity",
      timedRows.filter((row) => Number(row.score) === 100).every((row) => row.rank === 1) && slower && privatePaths(timed.data).length === 0 && secrets.every((secret) => !blob.includes(secret)) && !blob.includes("timeUsed") && !blob.includes("submittedAt"),
      privatePaths(timed.data).join(",") || blob.slice(0, 240),
    );

    const hidden = await rpc(db, ADA, "student_set_progress_history_hidden", [boardAttempts[0].attemptId, true], ["uuid", "boolean"]);
    const afterHide = await rpc(db, KOFI, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    check(
      "hiding an attempt in Progress does not change the ranking",
      hidden.ok && afterHide.data?.board?.participants === 5 && afterHide.data.board.rows.some((row) => row.nickname === "Ada" && row.rank === 1),
      hidden.error || JSON.stringify(afterHide.data?.board?.participants),
    );

    await db.query("update public.profiles set is_active = false where id = $1", [YAW]);
    const inactivePage = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const yawVisibility = (await db.query("select public.ranking_entry_visibility(id) as visibility from public.ranking_entries where student_id = $1 and exam_paper_id = $2", [YAW, PAPER_C])).rows[0];
    const yawScore = await entry(db, YAW, PAPER_C);
    check(
      "an inactive account leaves the public board and the rank is withheld below five people",
      inactivePage.data?.board?.participants === 4 && inactivePage.data.board.ready === false && inactivePage.data.board.rows.length === 0 && yawVisibility.visibility === "inactive" && Number(yawScore.percentage) === 0,
      JSON.stringify({ participants: inactivePage.data?.board?.participants, ready: inactivePage.data?.board?.ready, visibility: yawVisibility, error: inactivePage.error }),
    );
    await db.query("update public.profiles set is_active = true where id = $1", [YAW]);

    const denied = await rpc(db, LIMITED, "admin_ranking_exclude", [adaBoard.id, "Not a permitted moderator."], ["uuid", "text"]);
    const shortReason = await rpc(db, EDITOR, "admin_ranking_exclude", [adaBoard.id, "short"], ["uuid", "text"]);
    const esiEntry = await entry(db, ESI, PAPER_C);
    const excluded = await rpc(db, EDITOR, "admin_ranking_exclude", [esiEntry.id, "Incorrect identity on this nickname."], ["uuid", "text"]);
    const esiAfter = await entry(db, ESI, PAPER_C);
    const auditExclude = (await db.query("select metadata from public.admin_audit_logs where action = 'exclude_ranking_entry' and entity_id = $1", [esiEntry.id])).rows[0];
    const replaced = await start(db, ESI, PAPER_C);
    const replacedAnswer = replaced.ok ? await answer(db, ESI, replaced.attemptId, true) : replaced;
    const replacedSubmit = replacedAnswer.ok ? await finish(db, ESI, replaced.attemptId) : replacedAnswer;
    const esiStill = await entry(db, ESI, PAPER_C);
    check("a sub-admin without ranking permission cannot exclude an entry", !denied.ok && denied.error.includes("RANKING_FORBIDDEN"), denied.error);
    check("exclusion needs a reason, keeps the exam score, and does not promote a later score", !shortReason.ok && shortReason.error.includes("RANKING_REASON_REQUIRED") && excluded.ok && Number(esiAfter.percentage) === 0 && esiStill.attempt_id === esiEntry.attempt_id && Number(esiStill.percentage) === 0 && replacedSubmit.ok && Number(replacedSubmit.data.percentage) === 100 && auditExclude && !JSON.stringify(auditExclude.metadata).includes("esi.owusu"), shortReason.error || excluded.error || JSON.stringify({ esiStill, replaced: replacedSubmit.data?.percentage, audit: auditExclude?.metadata }));
    const reinstated = await rpc(db, EDITOR, "admin_ranking_reinstate", [esiEntry.id, "Identity confirmed from the frozen nickname."], ["uuid", "text"]);
    const restoredPage = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const auditRestore = (await db.query("select count(*)::int as n from public.admin_audit_logs where action = 'reinstate_ranking_entry' and entity_id = $1", [esiEntry.id])).rows[0].n;
    check(
      "reinstatement is audited and returns the original score to the board",
      reinstated.ok && auditRestore === 1 && restoredPage.data.board.rows.some((row) => row.nickname === "Esi" && Number(row.score) === 0 && row.rank === 3),
      reinstated.error || JSON.stringify(restoredPage.data?.board?.rows),
    );

    const kojoEntry = await entry(db, KOJO, PAPER_C);
    const redacted = await rpc(db, EDITOR, "admin_ranking_redact", [kojoEntry.id, "Nickname repeats a private phone number."], ["uuid", "text"]);
    const redactedPage = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const kojoFrozen = (await db.query("select nickname_frozen, display_redacted from public.ranking_entries where id = $1", [kojoEntry.id])).rows[0];
    const redactedRow = redactedPage.data?.board?.rows?.find((row) => row.entryId === kojoEntry.id);
    check(
      "redaction hides the nickname without rewriting the frozen name or the score",
      redacted.ok && kojoFrozen.nickname_frozen === "Kojo" && kojoFrozen.display_redacted === true && redactedRow && redactedRow.nickname === null && redactedRow.nicknameRedacted === true && Number(redactedRow.score) === 0,
      redacted.error || JSON.stringify({ kojoFrozen, redactedRow }),
    );

    const paused = await rpc(db, KOFI, "student_set_ranking_participation", [false, ""], ["boolean", "text"]);
    const pausedEntry = await entry(db, KOFI, PAPER_C);
    const pausedPage = await rpc(db, ADA, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    await rpc(db, KOFI, "student_set_ranking_participation", [true, "Kofi"], ["boolean", "text"]);
    check("pausing stops future papers but leaves an existing entry visible", paused.ok && paused.data.participate === false && pausedEntry.hidden_by_withdrawal === false && pausedPage.data.board.rows.some((row) => row.nickname === "Kofi"), paused.error);

    const left = await rpc(db, ADA, "student_withdraw_rankings", [], []);
    const leftPage = await rpc(db, KOFI, "student_ranking_page", [slug, PAPER_C, null, 1], ["text", "uuid", "uuid", "integer"]);
    const leftOwn = await rpc(db, ADA, "student_ranking_summary", [], []);
    const rejoined = await rpc(db, ADA, "student_set_ranking_participation", [true, "Ada"], ["boolean", "text"]);
    const again = await start(db, ADA, PAPER_C);
    const againAnswer = again.ok ? await answer(db, ADA, again.attemptId, false) : again;
    const againSubmit = againAnswer.ok ? await finish(db, ADA, again.attemptId) : againAnswer;
    const adaFinal = await entry(db, ADA, PAPER_C);
    const countAfter = (await db.query("select count(*)::int as n from public.ranking_entries where student_id = $1 and exam_paper_id = $2", [ADA, PAPER_C])).rows[0].n;
    check(
      "leaving hides the entry, and rejoining cannot replace it with another attempt",
      left.ok && leftPage.data.board.participants === 4 && leftPage.data.board.ready === false && !JSON.stringify(leftPage.data).includes("Ada") && leftOwn.data.recent.visibility === "withdrawn" && Number(leftOwn.data.recent.score) === 100 && rejoined.ok && rejoined.data.previousEntriesStayHidden === true && againSubmit.ok && adaFinal.hidden_by_withdrawal === true && adaFinal.attempt_id === boardAttempts[0].attemptId && Number(adaFinal.percentage) === 100 && countAfter === 1,
      JSON.stringify({ left: left.error, participants: leftPage.data?.board?.participants, own: leftOwn.data?.recent, again: againSubmit.error || againSubmit.data?.percentage, adaFinal }),
    );

    const firstRace = await start(db, ABENA, PAPER_D);
    const secondRace = await start(db, ABENA, PAPER_D);
    const firstSaved = firstRace.ok ? await answer(db, ABENA, firstRace.attemptId, true) : firstRace;
    const secondSaved = secondRace.ok ? await answer(db2, ABENA, secondRace.attemptId, false) : secondRace;
    const raced = firstSaved.ok && secondSaved.ok
      ? await Promise.all([finish(db, ABENA, firstRace.attemptId), finish(db2, ABENA, secondRace.attemptId)])
      : [firstSaved, secondSaved];
    const racedAgain = await Promise.all([finish(db, ABENA, firstRace.attemptId), finish(db2, ABENA, secondRace.attemptId)]);
    const raceRows = (await db.query("select attempt_id, percentage from public.ranking_entries where student_id = $1 and exam_paper_id = $2", [ABENA, PAPER_D])).rows;
    const raceAttempts = firstRace.attemptId ? (await db.query("select id, status, percentage, submitted_at from public.exam_attempts where id = any($1::uuid[]) order by submitted_at asc, id asc", [[firstRace.attemptId, secondRace.attemptId]])).rows : [];
    const earliestId = raceAttempts[0]?.id;
    const raceScoreMatches = raceRows.length === 1 && raceAttempts.some((item) => item.id === raceRows[0].attempt_id && Number(item.percentage) === Number(raceRows[0].percentage));
    check(
      "two simultaneous submissions keep both exams and rank the earlier completion",
      raced.every((item) => item.ok) && raced.every((item) => item.code !== "40001") && raceRows.length === 1 && raceAttempts.length === 2 && raceAttempts.every((item) => item.status === "submitted") && raceRows[0].attempt_id === earliestId && raceScoreMatches && racedAgain.every((item) => item.ok) && (await db.query("select count(*)::int as n from public.ranking_entries where exam_paper_id = $1", [PAPER_D])).rows[0].n === 1,
      JSON.stringify({ raced: raced.map((item) => item.error || item.data?.percentage), raceRows, raceAttempts, earliestId }),
    );

    const expiry = await start(db, KOFI, PAPER_E);
    if (expiry.ok) {
      await db.query("update public.ranking_settings set launch_at = launch_at - interval '1 hour' where singleton");
      await db.query(
        "update public.exam_attempts set started_at = clock_timestamp() - interval '2 minutes', expires_at = clock_timestamp() - interval '1 minute' where id = $1",
        [expiry.attemptId],
      );
    }
    await db.query("select public.student_learning_finalize_due($1)", [KOFI]);
    const expired = (await db.query("select status, percentage, objective_score, maximum_score, submission_reason from public.exam_attempts where id = $1", [expiry.attemptId])).rows[0];
    const expiredEntry = await entry(db, KOFI, PAPER_E);
    check(
      "expiry auto-submits with the same score and can rank that attempt",
      expiry.ranking_opt_in === true && expired.status === "auto_submitted" && expired.submission_reason === "time_expired" && Number(expired.percentage) === 0 && Number(expired.objective_score) === 0 && expiredEntry && Number(expiredEntry.percentage) === 0,
      JSON.stringify({ optIn: expiry.ranking_opt_in, expired, expiredEntry, error: expiry.error }),
    );

    const lockedStart = await start(db, ABENA, PAPER_E);
    const lockedAnswer = lockedStart.ok ? await answer(db, ABENA, lockedStart.attemptId, true) : lockedStart;
    await dbLock.query("begin");
    await dbLock.query("select public.ranking_lock_student($1)", [ABENA]);
    const lockedSubmit = lockedAnswer.ok ? await finish(db, ABENA, lockedStart.attemptId) : lockedAnswer;
    const duringLock = await entry(db, ABENA, PAPER_E);
    const duringAttempt = (await db.query("select status, percentage from public.exam_attempts where id = $1", [lockedStart.attemptId])).rows[0];
    await dbLock.query("rollback");
    const reconciled = duringLock ? { ok: true, data: { status: "already" } } : await rpc(db, ABENA, "student_reconcile_ranking", [lockedStart.attemptId], ["uuid"]);
    const afterReconcile = await entry(db, ABENA, PAPER_E);
    check(
      "a ranking lock timeout still keeps the submitted score, and reconciliation records it once",
      lockedSubmit.ok && duringAttempt.status === "submitted" && Number(duringAttempt.percentage) === 100 && !duringLock && reconciled.ok && reconciled.data.status === "recorded" && afterReconcile && Number(afterReconcile.percentage) === 100,
      JSON.stringify({ submit: lockedSubmit.error || lockedSubmit.data?.percentage, duringAttempt, duringLock, reconciled: reconciled.error || reconciled.data, afterReconcile }),
    );

    const mockStart = await rpc(db, KOJO, "student_start_mock", [MATHS, 1, "mixed", "end", false, 30, randomUUID()], ["uuid", "integer", "text", "text", "boolean", "integer", "uuid"]);
    let mockSubmit = mockStart;
    if (mockStart.ok && mockStart.data.ok && mockStart.data.session) {
      const mockQuestion = mockStart.data.session.questions[0];
      const saved = await rpc(db, KOJO, "student_mock_save_answer", [mockStart.data.session.attemptId, mockQuestion.attemptQuestionId, mockQuestion.question.options[0].id, 1], ["uuid", "uuid", "uuid", "bigint"]);
      mockSubmit = saved.ok ? await rpc(db, KOJO, "student_mock_submit", [mockStart.data.session.attemptId], ["uuid"]) : saved;
    }
    const mockRanked = (await db.query("select count(*)::int as n from public.ranking_entries e join public.exam_attempts a on a.id = e.attempt_id where a.learning_mode = 'mock'")).rows[0].n;
    check(
      "a completed mock keeps its score and creates no ranking entry",
      mockStart.ok && mockStart.data.ok === true && mockSubmit.ok && mockSubmit.data?.percentage != null && mockRanked === 0,
      mockStart.error || JSON.stringify(mockStart.data) || mockSubmit.error,
    );

    const theory = await start(db, KOJO, PAPER_T);
    check("a theory paper freezes ranking off", theory.ok && theory.ranking_opt_in === false, theory.error || JSON.stringify(theory.ranking_opt_in));

    const tamper = await as(db, ADA, "update public.exam_attempts set percentage = 99 where id = $1", [boardAttempts[0].attemptId]);
    const untampered = await entry(db, ADA, PAPER_C);
    check("a student cannot overwrite the stored exam percentage", !tamper.ok && Number(untampered.percentage) === 100, tamper.error || JSON.stringify(untampered));

    const autoPage = await rpc(db, KOFI, "student_ranking_page", [null, null, null, 1], ["text", "uuid", "uuid", "integer"]);
    const overview = await rpc(db, KOFI, "student_ranking_summary", [], []);
    check(
      "opening rankings without a paper selects a board and returns overview facts",
      autoPage.ok && autoPage.data.board && autoPage.data.board.paperId
        && overview.ok && overview.data.overview && Number(overview.data.overview.papersRanked) >= 1
        && Array.isArray(overview.data.papers) && overview.data.papers.length >= 1
        && overview.data.papers.every((item) => item.paperId && item.subjectSlug && item.score != null),
      JSON.stringify({ auto: autoPage.error || autoPage.data?.board?.paperId, overview: overview.error || overview.data?.overview, papers: overview.data?.papers?.length }),
    );

    const delayed = await start(db, YAW, PAPER_F);
    const delayedAnswer = delayed.ok ? await answer(db, YAW, delayed.attemptId, true) : delayed;
    await dbLock.query("begin");
    await dbLock.query("select public.ranking_lock_student($1)", [YAW]);
    const delayedSubmit = delayedAnswer.ok ? await finish(db, YAW, delayed.attemptId) : delayedAnswer;
    const delayedMissing = await entry(db, YAW, PAPER_F);
    const delayedExam = (await db.query("select status, percentage, submitted_at from public.exam_attempts where id = $1", [delayed.attemptId])).rows[0];
    await dbLock.query("rollback");
    const later = delayedMissing ? null : await start(db, YAW, PAPER_F);
    const laterAnswer = later?.ok ? await answer(db, YAW, later.attemptId, false) : later;
    const laterSubmit = laterAnswer?.ok ? await finish(db, YAW, later.attemptId) : laterAnswer;
    const delayedSlot = await entry(db, YAW, PAPER_F);
    const laterExam = later?.attemptId ? (await db.query("select percentage from public.exam_attempts where id = $1", [later.attemptId])).rows[0] : null;
    const reconFirst = delayedSlot ? await rpc(db, YAW, "student_reconcile_ranking", [delayed.attemptId], ["uuid"]) : delayedSubmit;
    const reconLater = delayedSlot ? await rpc(db, YAW, "student_reconcile_ranking", [later.attemptId], ["uuid"]) : laterSubmit;
    const openedBoard = await rpc(db, YAW, "student_ranking_summary", [], []);
    const afterOwner = await entry(db, YAW, PAPER_F);
    const excludedFirst = afterOwner ? await rpc(db, EDITOR, "admin_ranking_exclude", [afterOwner.id, "The first result stays excluded."], ["uuid", "text"]) : afterOwner;
    const reconExcluded = excludedFirst?.ok ? await rpc(db, YAW, "student_reconcile_ranking", [later.attemptId], ["uuid"]) : excludedFirst;
    const excludedSlot = await entry(db, YAW, PAPER_F);
    check(
      "a delayed first completion keeps the slot when a later completion is recorded and reconciled",
      delayedSubmit.ok && delayedExam.status === "submitted" && Number(delayedExam.percentage) === 100 && !delayedMissing
        && laterSubmit.ok && Number(laterExam.percentage) === 0
        && delayedSlot && delayedSlot.attempt_id === delayed.attemptId && Number(delayedSlot.percentage) === 100
        && reconFirst.ok && reconFirst.data.status === "already"
        && reconLater.ok && reconLater.data.status === "practice"
        && openedBoard.ok && afterOwner.attempt_id === delayed.attemptId
        && excludedFirst.ok && reconExcluded.ok && reconExcluded.data.status === "practice"
        && excludedSlot.attempt_id === delayed.attemptId && excludedSlot.excluded === true && Number(excludedSlot.percentage) === 100,
      JSON.stringify({ delayedSubmit: delayedSubmit.error || delayedSubmit.data?.percentage, delayedExam, delayedMissing, laterSubmit: laterSubmit?.error || laterSubmit?.data?.percentage, delayedSlot, reconFirst: reconFirst.error || reconFirst.data, reconLater: reconLater.error || reconLater.data, excluded: excludedSlot }),
    );

    const rejoinedStart = await start(db, KOJO, PAPER_G);
    const withdrew = rejoinedStart.ok ? await rpc(db, KOJO, "student_withdraw_rankings", [], []) : rejoinedStart;
    const rejoinedKojo = withdrew.ok ? await rpc(db, KOJO, "student_set_ranking_participation", [true, "Kojo"], ["boolean", "text"]) : withdrew;
    const marks = (await db.query("select participate, withdrawn_at, last_withdrawal_at from public.student_ranking_participation where student_id = $1", [KOJO])).rows[0];
    const rejoinedAnswer = rejoinedKojo.ok ? await answer(db, KOJO, rejoinedStart.attemptId, false) : rejoinedKojo;
    const rejoinedSubmit = rejoinedAnswer.ok ? await finish(db, KOJO, rejoinedStart.attemptId) : rejoinedAnswer;
    const rejoinedEntry = await entry(db, KOJO, PAPER_G);
    const fresh = rejoinedEntry ? await start(db, KOJO, PAPER_G) : rejoinedSubmit;
    const freshAnswer = fresh.ok ? await answer(db, KOJO, fresh.attemptId, true) : fresh;
    const freshSubmit = freshAnswer.ok ? await finish(db, KOJO, fresh.attemptId) : freshAnswer;
    const freshExam = fresh.attemptId ? (await db.query("select percentage from public.exam_attempts where id = $1", [fresh.attemptId])).rows[0] : null;
    const rejoinedFinal = await entry(db, KOJO, PAPER_G);
    const rejoinedCount = (await db.query("select count(*)::int as n from public.ranking_entries where student_id = $1 and exam_paper_id = $2", [KOJO, PAPER_G])).rows[0].n;
    check(
      "an attempt started before withdrawal stays hidden after rejoining and does not free the slot",
      rejoinedStart.ranking_opt_in === true && withdrew.ok && rejoinedKojo.ok && rejoinedKojo.data.withdrawn === false && rejoinedKojo.data.previousEntriesStayHidden === true
        && marks.participate === true && marks.withdrawn_at === null && marks.last_withdrawal_at
        && rejoinedSubmit.ok && Number(rejoinedSubmit.data.percentage) === 0
        && rejoinedEntry && rejoinedEntry.attempt_id === rejoinedStart.attemptId && rejoinedEntry.hidden_by_withdrawal === true
        && freshSubmit.ok && Number(freshExam.percentage) === 100
        && rejoinedFinal.attempt_id === rejoinedStart.attemptId && rejoinedFinal.hidden_by_withdrawal === true && Number(rejoinedFinal.percentage) === 0 && rejoinedCount === 1,
      JSON.stringify({ optIn: rejoinedStart.ranking_opt_in, withdrew: withdrew.error, rejoined: rejoinedKojo.error || rejoinedKojo.data, marks, entry: rejoinedFinal, fresh: freshExam }),
    );

    const unrecorded = await start(db, ABENA, PAPER_H);
    const unrecordedAnswer = unrecorded.ok ? await answer(db, ABENA, unrecorded.attemptId, true) : unrecorded;
    await dbLock.query("begin");
    await dbLock.query("select public.ranking_lock_student($1)", [ABENA]);
    const unrecordedSubmit = unrecordedAnswer.ok ? await finish(db, ABENA, unrecorded.attemptId) : unrecordedAnswer;
    const unrecordedMissing = await entry(db, ABENA, PAPER_H);
    await dbLock.query("rollback");
    const unrecordedLeft = unrecordedMissing ? unrecordedSubmit : await rpc(db, ABENA, "student_withdraw_rankings", [], []);
    const unrecordedBack = unrecordedLeft.ok ? await rpc(db, ABENA, "student_set_ranking_participation", [true, "Abena"], ["boolean", "text"]) : unrecordedLeft;
    const unrecordedReconcile = unrecordedBack.ok ? await rpc(db, ABENA, "student_reconcile_ranking", [unrecorded.attemptId], ["uuid"]) : unrecordedBack;
    const unrecordedEntry = await entry(db, ABENA, PAPER_H);
    const unrecordedFresh = unrecordedEntry ? await start(db, ABENA, PAPER_H) : unrecordedReconcile;
    const unrecordedFreshAnswer = unrecordedFresh.ok ? await answer(db, ABENA, unrecordedFresh.attemptId, false) : unrecordedFresh;
    const unrecordedFreshSubmit = unrecordedFreshAnswer.ok ? await finish(db, ABENA, unrecordedFresh.attemptId) : unrecordedFreshAnswer;
    const unrecordedFinal = await entry(db, ABENA, PAPER_H);
    check(
      "a completed attempt withdrawn before it is recorded stays hidden when reconciled after rejoining",
      unrecordedSubmit.ok && !unrecordedMissing && unrecordedLeft.ok && unrecordedBack.ok && unrecordedBack.data.previousEntriesStayHidden === true
        && unrecordedReconcile.ok && unrecordedReconcile.data.status === "recorded"
        && unrecordedEntry && unrecordedEntry.attempt_id === unrecorded.attemptId && unrecordedEntry.hidden_by_withdrawal === true && Number(unrecordedEntry.percentage) === 100
        && unrecordedFreshSubmit.ok && Number(unrecordedFreshSubmit.data.percentage) === 0
        && unrecordedFinal.attempt_id === unrecorded.attemptId && unrecordedFinal.hidden_by_withdrawal === true && Number(unrecordedFinal.percentage) === 100,
      JSON.stringify({ submit: unrecordedSubmit.error || unrecordedSubmit.data?.percentage, missing: unrecordedMissing, reconcile: unrecordedReconcile.error || unrecordedReconcile.data, entry: unrecordedFinal, fresh: unrecordedFreshSubmit.error || unrecordedFreshSubmit.data?.percentage }),
    );

    const busyRequest = randomUUID();
    await dbLock.query("begin");
    await dbLock.query("select * from public.student_ranking_participation where student_id = $1 for update", [KOFI]);
    const busyStart = await rpc(db, KOFI, "student_start_past_paper", [PAPER_I, busyRequest], ["uuid", "uuid"]);
    const busyLeft = (await db.query("select id, ranking_opt_in from public.exam_attempts where client_request_id = $1", [busyRequest])).rows;
    await dbLock.query("rollback");
    const busyRetry = await rpc(db, KOFI, "student_start_past_paper", [PAPER_I, busyRequest], ["uuid", "uuid"]);
    const busyAgain = busyRetry.ok ? await rpc(db, KOFI, "student_start_past_paper", [PAPER_I, busyRequest], ["uuid", "uuid"]) : busyRetry;
    const busyRows = (await db.query("select id, ranking_opt_in from public.exam_attempts where client_request_id = $1", [busyRequest])).rows;
    const kofiPaused = await rpc(db, KOFI, "student_set_ranking_participation", [false, ""], ["boolean", "text"]);
    const quiet = kofiPaused.ok ? await start(db, KOFI, PAPER_I) : kofiPaused;
    check(
      "a participation lock timeout rolls the start back, and a real noncompetitive start is kept",
      !busyStart.ok && busyStart.error.includes("RANKING_BUSY") && busyStart.code === "P0001" && busyStart.code !== "40001" && busyLeft.length === 0
        && busyRetry.ok && busyAgain.ok && busyAgain.data.attemptId === busyRetry.data.attemptId && busyRows.length === 1 && busyRows[0].ranking_opt_in === true
        && quiet.ok && quiet.ranking_opt_in === false,
      JSON.stringify({ busy: busyStart.error, code: busyStart.code, left: busyLeft.length, retry: busyRetry.error || busyRetry.data?.attemptId, again: busyAgain.error || busyAgain.data?.attemptId, quiet: quiet.error || quiet.ranking_opt_in }),
    );

    const failed = results.filter((item) => !item).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await dbLock.end().catch(() => {});
    await db2.end().catch(() => {});
    await db.end().catch(() => {});
    await postgres.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
