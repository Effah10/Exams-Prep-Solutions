/**
 * Isolated verification for untimed objective practice (migrations 011 + 019).
 * Replays the repository migrations into a disposable embedded Postgres and calls the practice RPCs
 * under each student's database role. The live Supabase project is never touched.
 *
 *   node scripts/local-practice-verify/run.mjs            all migrations, in order
 *   node scripts/local-practice-verify/run.mjs --skip-018  migrations up to 019 except 018 (019 must not need it; 020 does)
 *
 * Reuses the dependencies installed for scripts/local-016-ticket-reads-verify.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const skip018 = process.argv.includes("--skip-018");
const dataDir = path.join(__dirname, skip018 ? ".pgdata-no018" : ".pgdata");
const port = skip018 ? 55452 : 55451;

const pg = createRequire(path.join(depsDir, "package.json"))("pg");

const ID = {
  studentA: "a1111111-1111-4111-8111-111111111111",
  studentB: "b2222222-2222-4222-8222-222222222222",
  noPlan: "c3333333-3333-4333-8333-333333333333",
  inactive: "d4444444-4444-4444-8444-444444444444",
  maths: "22222222-2222-4222-8222-222222222222",
  trialPlan: "55555555-5555-4555-8555-555555555555",
  algebra: "70000000-0000-4000-8000-000000000001",
  geometry: "70000000-0000-4000-8000-000000000002",
  physics: "70000000-0000-4000-8000-0000000000f1",
  physicsTopic: "70000000-0000-4000-8000-0000000000f2",
};
const q = (n) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const opt = (n, letter) => `90000000-0000-4000-8000-${String(n).padStart(10, "0")}${letter.charCodeAt(0).toString(16)}`;

const results = [];
function assert(name, cond, detail = "") {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? ` — ${detail}` : ""}`);
}

async function as(client, userId, sql, params = [], role = "authenticated") {
  await client.query("begin");
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ""]);
    await client.query(`select set_config('request.jwt.claim.role', $1, true)`, [role]);
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

const rpc = async (client, userId, fn, args) => {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const out = await as(client, userId, `select public.${fn}(${placeholders}) as r`, args);
  return out.ok ? { ok: true, data: out.rows[0].r } : out;
};

async function replayMigrations(client) {
  await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await client.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const storageStub = path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql");
  const applied = [];
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    const seq = /^\d+_(\d{3})_/.exec(file)?.[1];
    if (skip018 && (seq === "018" || (seq && seq > "019"))) continue;
    if (file.includes("_013_")) await client.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
      applied.push(file.slice(15, 18));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
  console.log(`Applied migrations: ${applied.join(", ")}`);
}

async function seed(db) {
  await db.query(`
    insert into auth.users (id, email) values
      ('${ID.studentA}', 'student-a@example.test'),
      ('${ID.studentB}', 'student-b@example.test'),
      ('${ID.noPlan}', 'student-c@example.test'),
      ('${ID.inactive}', 'student-d@example.test');
    update public.profiles set role = 'student', is_active = true, country_code = 'GH'
      where id in ('${ID.studentA}', '${ID.studentB}', '${ID.noPlan}', '${ID.inactive}');
    update public.profiles set is_active = false where id = '${ID.inactive}';

    insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
    select id, '${ID.trialPlan}', 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
    from public.profiles where id in ('${ID.studentA}', '${ID.studentB}', '${ID.inactive}');

    insert into public.topics (id, subject_id, name, slug, is_active) values
      ('${ID.algebra}', '${ID.maths}', 'Algebra (verify)', 'algebra-verify', true),
      ('${ID.geometry}', '${ID.maths}', 'Geometry (verify)', 'geometry-verify', false);
    insert into public.subjects (id, name, slug, is_core, is_active) values ('${ID.physics}', 'Physics (verify)', 'physics-verify', false, false);
    insert into public.topics (id, subject_id, name, slug, is_active) values ('${ID.physicsTopic}', '${ID.physics}', 'Motion (verify)', 'motion-verify', true);
  `);

  // n, subject, topic, type, status, correct letters
  const bank = [
    [1, ID.maths, ID.algebra, "objective", "published", ["B"]],
    [2, ID.maths, ID.algebra, "objective", "published", ["A"]],
    [3, ID.maths, ID.algebra, "objective", "published", ["C"]],
    [4, ID.maths, ID.algebra, "objective", "published", ["D"]],
    [5, ID.maths, ID.algebra, "objective", "published", ["A"]],
    [6, ID.maths, ID.algebra, "objective", "draft", ["A"]],
    [7, ID.maths, ID.algebra, "objective", "archived", ["A"]],
    [8, ID.maths, ID.geometry, "objective", "published", ["A"]],
    [9, ID.maths, ID.algebra, "theory", "published", []],
    [10, ID.maths, ID.algebra, "objective", "published", ["A", "B"]],
    [11, ID.physics, ID.physicsTopic, "objective", "published", ["A"]],
  ];
  for (const [n, subject, topic, type, status, correct] of bank) {
    await db.query(
      `insert into public.questions (id, subject_id, topic_id, question_type, question_text, explanation, status, version)
       values ($1, $2, $3, $4, $5, $6, $7, 1)`,
      [q(n), subject, topic, type, `VERIFY-Q${n}: \\(x^2 = ${n * n}\\)?`, `EXPLAIN-Q${n}-SECRET`, status],
    );
    if (type !== "objective") continue;
    for (const [i, letter] of ["A", "B", "C", "D"].entries()) {
      await db.query(
        `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order) values ($1, $2, $3, $4, $5, $6)`,
        [opt(n, letter), q(n), letter, `Option ${letter} of Q${n}`, correct.includes(letter), i],
      );
    }
  }
}

const qNumber = (item) => Number(item.question.questionId.slice(-2));

async function verify(db, db2) {
  // --- Availability: only published objective questions, active subject + topic, exactly one correct
  const availAll = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, null]);
  assert("availability counts only eligible questions (5 of 10 maths items)", availAll.ok && availAll.data.availableCount === 5, JSON.stringify(availAll.data ?? availAll.error));
  const availInactiveTopic = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, ID.geometry]);
  assert("inactive topic offers no questions", availInactiveTopic.ok && availInactiveTopic.data.availableCount === 0);
  const availInactiveSubject = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.physics, null]);
  assert("inactive subject offers no questions", availInactiveSubject.ok && availInactiveSubject.data.availableCount === 0);
  const noPlanAvail = await rpc(db, ID.noPlan, "student_objective_practice_availability", [ID.maths, null]);
  assert("availability reports entitlement honestly (no plan → entitled false)", noPlanAvail.ok && noPlanAvail.data.entitled === false);

  // --- Access
  const rid = () => crypto.randomUUID();
  const noPlan = await rpc(db, ID.noPlan, "student_start_objective_practice", [ID.maths, null, 5, rid()]);
  assert("student without trial or subscription cannot start (PRACTICE_NOT_ENTITLED)", !noPlan.ok && noPlan.error.includes("PRACTICE_NOT_ENTITLED"), noPlan.error);
  const inactive = await rpc(db, ID.inactive, "student_start_objective_practice", [ID.maths, null, 5, rid()]);
  assert("inactive student cannot start (PRACTICE_FORBIDDEN)", !inactive.ok && inactive.error.includes("PRACTICE_FORBIDDEN"), inactive.error);
  const inactiveSubject = await rpc(db, ID.studentA, "student_start_objective_practice", [ID.physics, null, 5, rid()]);
  assert("inactive subject cannot be started", !inactiveSubject.ok && inactiveSubject.error.includes("PRACTICE_SUBJECT_UNAVAILABLE"));
  const inactiveTopic = await rpc(db, ID.studentA, "student_start_objective_practice", [ID.maths, ID.geometry, 5, rid()]);
  assert("inactive topic cannot be started", !inactiveTopic.ok && inactiveTopic.error.includes("PRACTICE_TOPIC_UNAVAILABLE"));
  const anon = await as(db, null, `select public.student_check_objective_answer($1, $2, $3)`, [rid(), rid(), rid()], "anon");
  assert("anonymous callers cannot execute the check function (42501)", !anon.ok && anon.code === "42501", anon.error);
  const helper = await as(db, ID.studentA, `select public.student_practice_safe_question_payload($1)`, [rid()]);
  assert("internal payload helper is not callable by students", !helper.ok && helper.code === "42501", helper.error);

  // --- Start (idempotent) and answer secrecy
  const requestId = rid();
  const start = await rpc(db, ID.studentA, "student_start_objective_practice", [ID.maths, null, 10, requestId]);
  assert("entitled student starts practice", start.ok, start.error);
  const session = start.data;
  const attemptId = session.attemptId;
  const ids = session.questions.map(qNumber).sort((a, b) => a - b);
  assert("session holds only the 5 eligible questions (requested 10)", JSON.stringify(ids) === "[1,2,3,4,5]" && session.practiceSetup.actualCount === 5, JSON.stringify(ids));
  const startJson = JSON.stringify(session);
  assert("start payload has no explanation text", !startJson.includes("EXPLAIN-"));
  assert("start payload has no correctness fields", !/correctOptionId|correctLabel|isCorrect|is_correct/.test(startJson));
  assert("every question starts without feedback", session.questions.every((item) => item.feedback === null && item.checkedAt === null));
  const repeat = await rpc(db, ID.studentA, "student_start_objective_practice", [ID.maths, null, 10, requestId]);
  const attemptCount = (await db.query(`select count(*)::int as n from public.exam_attempts where student_id = $1`, [ID.studentA])).rows[0].n;
  assert("repeating start with the same request id returns the same attempt", repeat.ok && repeat.data.attemptId === attemptId && attemptCount === 1, `${attemptCount}`);

  const keysDirect = await as(db, ID.studentA, `select count(*)::int as n from public.attempt_answer_keys`);
  assert("student cannot read answer keys directly while in progress", keysDirect.ok && keysDirect.rows[0].n === 0, keysDirect.error);
  const optionsDirect = await as(db, ID.studentA, `select count(*)::int as n from public.question_options`);
  const questionsDirect = await as(db, ID.studentA, `select count(*)::int as n from public.questions`);
  assert("student cannot read questions or options tables", optionsDirect.ok && optionsDirect.rows[0].n === 0 && questionsDirect.ok && questionsDirect.rows[0].n === 0);

  const byNumber = Object.fromEntries(session.questions.map((item) => [qNumber(item), item]));
  const aq = (n) => byNumber[n].attemptQuestionId;

  // --- Another student
  const otherGet = await rpc(db, ID.studentB, "student_get_objective_practice", [attemptId]);
  assert("another student cannot open the attempt", !otherGet.ok && otherGet.error.includes("PRACTICE_NOT_FOUND"));
  const otherCheck = await rpc(db, ID.studentB, "student_check_objective_answer", [attemptId, aq(1), opt(1, "B")]);
  assert("another student cannot check an answer in it", !otherCheck.ok && otherCheck.error.includes("PRACTICE_NOT_FOUND"));

  // --- Check: correct, idempotent, locked
  const c1 = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(1), opt(1, "B")]);
  assert("checking the correct option returns isCorrect true", c1.ok && c1.data.feedback.isCorrect === true && c1.data.alreadyChecked === false, c1.error);
  assert("feedback carries the approved explanation for that question only", c1.ok && c1.data.feedback.explanation === "EXPLAIN-Q1-SECRET" && !JSON.stringify(c1.data).includes("EXPLAIN-Q2"));
  const c1again = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(1), opt(1, "C")]);
  assert("a repeated check returns the stored result and ignores the new option", c1again.ok && c1again.data.alreadyChecked === true && c1again.data.feedback.isCorrect === true && c1again.data.selection.optionId === opt(1, "B"));
  const answerRows = (await db.query(`select count(*)::int as n, sum(marks_awarded)::numeric as marks from public.attempt_answers where attempt_question_id = $1`, [aq(1)])).rows[0];
  assert("duplicate check leaves one answer row and one mark", answerRows.n === 1 && Number(answerRows.marks) === 1, JSON.stringify(answerRows));
  const saveLocked = await rpc(db, ID.studentA, "student_save_objective_answer", [attemptId, aq(1), opt(1, "C"), 99]);
  assert("saving over a checked answer is refused (PRACTICE_ANSWER_LOCKED)", !saveLocked.ok && saveLocked.error.includes("PRACTICE_ANSWER_LOCKED"), saveLocked.error);
  const clearLocked = await rpc(db, ID.studentA, "student_clear_objective_answer", [attemptId, aq(1), 99]);
  assert("clearing a checked answer is refused (PRACTICE_ANSWER_LOCKED)", !clearLocked.ok && clearLocked.error.includes("PRACTICE_ANSWER_LOCKED"));

  const badOption = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(2), opt(3, "A")]);
  assert("an option from another question is rejected", !badOption.ok && badOption.error.includes("PRACTICE_INVALID_OPTION"));
  const badQuestion = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, rid(), opt(2, "A")]);
  assert("a question outside the attempt is rejected", !badQuestion.ok && badQuestion.error.includes("PRACTICE_QUESTION_NOT_IN_ATTEMPT"));

  const c2 = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(2), opt(2, "C")]);
  assert("a wrong option returns isCorrect false with the correct option", c2.ok && c2.data.feedback.isCorrect === false && c2.data.feedback.correctOptionId === opt(2, "A") && c2.data.feedback.correctLabel === "A");

  // A saved-but-unchecked selection (earlier flow) can still be checked; the check replaces it.
  await rpc(db, ID.studentA, "student_save_objective_answer", [attemptId, aq(3), opt(3, "A"), 1]);

  // --- Concurrent double submit from two connections
  const [p1, p2] = await Promise.all([
    rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(3), opt(3, "C")]),
    rpc(db2, ID.studentA, "student_check_objective_answer", [attemptId, aq(3), opt(3, "D")]),
  ]);
  const firsts = [p1, p2].filter((r) => r.ok && r.data.alreadyChecked === false).length;
  const seconds = [p1, p2].filter((r) => r.ok && r.data.alreadyChecked === true).length;
  const stored3 = (await db.query(`select count(*)::int as n, max(selection_snapshot ->> 'optionId') as opt, max(marks_awarded)::numeric as marks from public.attempt_answers where attempt_question_id = $1`, [aq(3)])).rows[0];
  const winner = [p1, p2].find((r) => r.ok && r.data.alreadyChecked === false);
  assert("concurrent checks: exactly one is marked, the other gets the stored result", firsts === 1 && seconds === 1, `${p1.error ?? ""} ${p2.error ?? ""}`);
  assert("concurrent checks leave one row matching the winning option", stored3.n === 1 && stored3.opt === winner?.data.selection.optionId, JSON.stringify(stored3));

  // --- Admin edits and withdrawals after the attempt started
  await db.query(`update public.questions set question_text = 'EDITED AFTER START', explanation = 'EDITED-EXPLAIN', version = version + 1 where id = $1`, [q(4)]);
  await db.query(`update public.question_options set is_correct = (option_label = 'A') where question_id = $1`, [q(4)]);
  await db.query(`update public.questions set status = 'archived' where id = $1`, [q(5)]);
  const afterEdit = await rpc(db, ID.studentA, "student_get_objective_practice", [attemptId]);
  const edited = afterEdit.data.questions.find((item) => item.attemptQuestionId === aq(4));
  const withdrawn = afterEdit.data.questions.find((item) => item.attemptQuestionId === aq(5));
  assert("an edited question keeps the text the student started with", edited.question.questionText.startsWith("VERIFY-Q4"));
  assert("edited and withdrawn questions are flagged contentChanged; others are not", edited.contentChanged === true && withdrawn.contentChanged === true && afterEdit.data.questions.filter((item) => item.contentChanged).length === 2);
  const c4 = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(4), opt(4, "D")]);
  assert("an edited question is marked with the key frozen at start", c4.ok && c4.data.feedback.isCorrect === true && c4.data.feedback.explanation === "EXPLAIN-Q4-SECRET");
  const availAfter = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, null]);
  assert("new sessions no longer offer the withdrawn question", availAfter.ok && availAfter.data.availableCount === 4);

  // --- Resume
  const resume = await rpc(db, ID.studentA, "student_get_objective_practice", [attemptId]);
  const resumeJson = JSON.stringify(resume.data);
  const checked = resume.data.questions.filter((item) => item.feedback !== null).map(qNumber).sort();
  assert("resume payload returns feedback for the four checked questions only", JSON.stringify(checked) === "[1,2,3,4]", JSON.stringify(checked));
  assert("resume payload still hides the unchecked question's explanation", !resumeJson.includes("EXPLAIN-Q5"));
  assert("resume payload is still in progress with no review block", resume.data.status === "in_progress" && resume.data.review === undefined);

  // --- Entitlement ends mid-session (student B)
  const bStart = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.maths, ID.algebra, 2, rid()]);
  await db.query(`update public.subscriptions set expires_at = now() - interval '1 minute', starts_at = now() - interval '2 days' where student_id = $1`, [ID.studentB]);
  const bCheck = await rpc(db, ID.studentB, "student_check_objective_answer", [bStart.data.attemptId, bStart.data.questions[0].attemptQuestionId, bStart.data.questions[0].question.options[0].id]);
  const bView = await rpc(db, ID.studentB, "student_get_objective_practice", [bStart.data.attemptId]);
  assert("when the trial ends, checking stops (PRACTICE_NOT_ENTITLED) but the session stays viewable", !bCheck.ok && bCheck.error.includes("PRACTICE_NOT_ENTITLED") && bView.ok);

  // --- Submit: totals and duplicate submit
  const submit = await rpc(db, ID.studentA, "student_submit_objective_practice", [attemptId]);
  const expectedCorrect = 1 + (winner?.data.feedback.isCorrect ? 1 : 0) + 1; // Q1 right, Q2 wrong, Q3 winner, Q4 right
  const counts = submit.data?.counts;
  assert("completion totals match the checked answers", submit.ok && counts.correct === expectedCorrect && counts.incorrect === 4 - expectedCorrect && counts.unanswered === 1, JSON.stringify(counts));
  assert("score and percentage agree with the totals", Number(submit.data.objectiveScore) === expectedCorrect && Number(submit.data.maximumScore) === 5 && Number(submit.data.percentage) === expectedCorrect * 20);
  const submitAgain = await rpc(db, ID.studentA, "student_submit_objective_practice", [attemptId]);
  assert("a second submit returns the same result without re-marking", submitAgain.ok && JSON.stringify(submitAgain.data.counts) === JSON.stringify(counts) && submitAgain.data.submittedAt === submit.data.submittedAt);
  const review = submit.data.review ?? [];
  assert("review lists every question with its explanation after submission", review.length === 5 && review.every((item) => typeof item.explanation === "string"));
  assert("review keeps the contentChanged flags", review.filter((item) => item.contentChanged).length === 2);
  const lateCheck = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(5), opt(5, "A")]);
  assert("unchecked questions cannot be checked after submission (PRACTICE_READONLY)", !lateCheck.ok && lateCheck.error.includes("PRACTICE_READONLY"));
  const lateRepeat = await rpc(db, ID.studentA, "student_check_objective_answer", [attemptId, aq(1), opt(1, "B")]);
  assert("a delayed retry of an earlier check still returns its stored result", lateRepeat.ok && lateRepeat.data.alreadyChecked === true);
  const finalMarks = (await db.query(`select sum(marks_awarded)::numeric as marks from public.attempt_answers aa join public.attempt_questions aq on aq.id = aa.attempt_question_id where aq.attempt_id = $1`, [attemptId])).rows[0];
  assert("stored marks equal the reported score", Number(finalMarks.marks) === expectedCorrect, JSON.stringify(finalMarks));
}

async function main() {
  console.log(`Target: isolated embedded Postgres (${skip018 ? "migrations up to 019 except 018" : "all migrations"}); live project untouched`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(depsDir, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();

  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query(`create database eps_practice with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();

  const connect = async () => {
    const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_practice" });
    await client.connect();
    return client;
  };
  const db = await connect();
  let db2;
  try {
    await replayMigrations(db);
    await seed(db);
    db2 = await connect();
    await verify(db, db2);
  } finally {
    await db2?.end().catch(() => {});
    await db.end().catch(() => {});
    await postgres.stop().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
