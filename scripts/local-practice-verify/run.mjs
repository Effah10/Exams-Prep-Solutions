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
  editor: "e1111111-1111-4111-8111-111111111111",
  limitedAdmin: "e1111111-1111-4111-8111-111111111112",
  paper: "e2222222-2222-4222-8222-222222222222",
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
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
    alter table auth.users add column if not exists email_confirmed_at timestamptz;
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
      ('${ID.inactive}', 'student-d@example.test'),
      ('${ID.editor}', 'editor@example.test'),
      ('${ID.limitedAdmin}', 'limited-admin@example.test');
    update public.profiles set role = 'student', is_active = true, country_code = 'GH'
      where id in ('${ID.studentA}', '${ID.studentB}', '${ID.noPlan}', '${ID.inactive}');
    update public.profiles set is_active = false where id = '${ID.inactive}';
    update public.profiles set role = 'admin', is_active = true where id in ('${ID.editor}', '${ID.limitedAdmin}');

    insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
    select id, '${ID.trialPlan}', 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
    from public.profiles where id in ('${ID.studentA}', '${ID.studentB}', '${ID.inactive}');

    insert into public.topics (id, subject_id, name, slug, is_active) values
      ('${ID.algebra}', '${ID.maths}', 'Algebra (verify)', 'algebra-verify', true),
      ('${ID.geometry}', '${ID.maths}', 'Geometry (verify)', 'geometry-verify', false);
    insert into public.subjects (id, name, slug, is_core, is_active) values ('${ID.physics}', 'Physics (verify)', 'physics-verify', false, false);
    insert into public.topics (id, subject_id, name, slug, is_active) values ('${ID.physicsTopic}', '${ID.physics}', 'Motion (verify)', 'motion-verify', true);
  `);

  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await db.query("set local role service_role");
  await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [ID.editor]);
  await db.query("commit");
  await db.query(`insert into public.admin_memberships(user_id, level, status, permissions, created_by)
    values ($1, 'sub_admin', 'active', array['content.view','content.edit','support.view'], $2)`, [ID.limitedAdmin, ID.editor]);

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
  await db.query(`set session_replication_role = replica`);
  await db.query(`update public.questions q set
      year=v.year,
      difficulty=v.difficulty::public.difficulty_level,
      difficulty_reviewed_at=case when v.reviewed then now() else null end,
      difficulty_reviewed_by=case when v.reviewed then $1::uuid else null end
    from (values ($2::uuid,2022,'easy',true),($3::uuid,2023,'medium',true),
      ($4::uuid,2024,'medium',true),($5::uuid,2025,'hard',true),($6::uuid,2026,'hard',false))
      v(id,year,difficulty,reviewed)
    where q.id=v.id`, [ID.editor, q(1), q(2), q(3), q(4), q(5)]);
  await db.query(`set session_replication_role = origin`);

  await db.query(
    `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number,
       paper_type, expected_question_count, duration_minutes, status, created_by, updated_by)
     values ($1, $2, 'Past Paper verification', 'WAEC', 'WASSCE', 2025, '1', 'objective', 2, 1, 'draft', $3, $3)`,
    [ID.paper, ID.maths, ID.editor],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
     values ($1, $2, 1, 17), ($1, $3, 2, 3)`,
    [ID.paper, q(1), q(2)],
  );
  const published = await rpc(db, ID.editor, "admin_publish_exam_paper", [ID.paper, false]);
  if (!published.ok) throw new Error(`could not publish Past Paper fixture: ${published.error}`);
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

  await db.query(
    `insert into public.student_onboarding (user_id, mobile_nav) values ($1, $2)
     on conflict (user_id) do update set mobile_nav = excluded.mobile_nav`,
    [ID.studentA, ["home", "exams", "mock", "profile"]],
  );
  const savedNav = await db.query(`select mobile_nav from public.student_onboarding where user_id = $1`, [ID.studentA]);
  let duplicateNavRejected = false;
  try {
    await db.query(`update public.student_onboarding set mobile_nav = $2 where user_id = $1`, [ID.studentA, ["home", "home", "exams", "mock"]]);
  } catch (error) {
    duplicateNavRejected = error?.code === "23514";
  }
  assert(
    "mobile navigation stores four unique destinations and rejects duplicates",
    savedNav.rows[0]?.mobile_nav?.join(",") === "home,exams,mock,profile" && duplicateNavRejected,
    JSON.stringify(savedNav.rows[0]),
  );

  // --- Admin-managed access: permission, idempotency, audit, extension, expiry and revocation
  const deniedStudent = await rpc(db, ID.noPlan, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, new Date(Date.now() + 86400000), "Student cannot grant access", rid()]);
  const deniedLimited = await rpc(db, ID.limitedAdmin, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, new Date(Date.now() + 86400000), "Content role cannot grant", rid()]);
  assert("student and content/support-only admin cannot manage subscriptions", [deniedStudent, deniedLimited].every((x) => !x.ok && x.error.includes("ADMIN_FORBIDDEN")));
  const grantRequest = rid(); const grantExpiry = new Date(Date.now() + 86400000);
  const grant = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, grantExpiry, "Manual verification grant", grantRequest]);
  const grantRetry = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, grantExpiry, "Manual verification grant", grantRequest]);
  const grantState = (await db.query(`select count(*)::int current_count,
      (select count(*)::int from public.payments where student_id=$1) payment_count,
      (select count(*)::int from public.admin_audit_logs where action='student.access.assign' and metadata->>'requestId'=$2) audit_count,
      exists (
        select 1 from public.subscriptions
        where student_id=$1 and status in ('trial','active') and starts_at <= now() and expires_at > now()
      ) entitled_now
    from public.subscriptions where student_id=$1 and status in ('trial','active')`, [ID.noPlan, grantRequest])).rows[0];
  assert("manual grant is effective, retry-safe, audited once and creates no payment", grant.ok && grantRetry.ok && grant.data.subscriptionId === grantRetry.data.subscriptionId && grantState.entitled_now === true && grantState.current_count === 1 && grantState.payment_count === 0 && grantState.audit_count === 1, JSON.stringify(grantState));
  const extendExpiry = new Date(Date.now() + 172800000);
  const extend = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "extend", ID.trialPlan, extendExpiry, "Extend verification access", rid()]);
  assert("manual access can be extended without replacing its history row", extend.ok && extend.data.subscriptionId === grant.data.subscriptionId && new Date(extend.data.access.expiresAt).getTime() === extendExpiry.getTime());
  const revoke = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "revoke", null, null, "Revoke verification access", rid()]);
  assert("manual access can be revoked and entitlement changes immediately", revoke.ok && revoke.data.access.entitled === false && revoke.data.access.status === "cancelled");
  const expiredGrant = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, new Date(Date.now() + 86400000), "Grant for expiry verification", rid()]);
  await db.query(`update public.subscriptions set starts_at=now()-interval '2 days', expires_at=now()-interval '1 minute' where id=$1`, [expiredGrant.data.subscriptionId]);
  const expiredSnapshot = await rpc(db, ID.editor, "admin_student_access", [ID.noPlan]);
  assert("expired trial/admin rows are displayed as inactive, never as effective trial access", expiredSnapshot.ok && expiredSnapshot.data.access.entitled === false);
  await db.query(`update public.subscriptions set status='expired' where id=$1`, [expiredGrant.data.subscriptionId]);
  const provider = (await db.query(`insert into public.subscriptions(student_id,plan_id,status,source,starts_at,expires_at)
    values($1,$2,'active','payment',now()-interval '1 day',now()+interval '30 days') returning id`, [ID.noPlan, ID.trialPlan])).rows[0];
  const replaceProvider = await rpc(db, ID.editor, "admin_manage_student_access", [ID.noPlan, "assign", ID.trialPlan, new Date(Date.now() + 86400000), "Must not replace provider", rid()]);
  const providerAfter = (await db.query(`select status,expires_at from public.subscriptions where id=$1`, [provider.id])).rows[0];
  assert("provider-managed current access is rejected and left unchanged", !replaceProvider.ok && replaceProvider.error.includes("ACCESS_PROVIDER_MANAGED") && providerAfter.status === "active");
  await db.query(`update public.subscriptions set status='cancelled',cancelled_at=now() where id=$1`, [provider.id]);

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

  // --- Objective Mock: unique pools, reviewed difficulty, mode isolation and feedback secrecy
  const mockCatalogue = await rpc(db, ID.studentA, "student_mock_catalogue", []);
  const mathsMock = mockCatalogue.data.subjects.find((s) => s.id === ID.maths);
  assert("Mock catalogue separates Mixed from reviewed difficulty pools", mockCatalogue.ok && mathsMock.pools.mixed === 5 && mathsMock.pools.easy === 1 && mathsMock.pools.standard === 2 && mathsMock.pools.challenging === 1 && mathsMock.pools.sourceYearCount >= 3, JSON.stringify(mathsMock?.pools));
  const insufficientMock = await rpc(db, ID.studentA, "student_start_mock", [ID.maths, 2, "easy", "instant", true, null, rid()]);
  assert("an insufficient reviewed pool returns useful alternatives without changing the request", insufficientMock.ok && insufficientMock.data.ok === false && insufficientMock.data.code === "insufficient_pool" && insufficientMock.data.availableCount === 1 && insufficientMock.data.alternatives.standard === 2);
  const instantMock = await rpc(db, ID.studentA, "student_start_mock", [ID.maths, 5, "mixed", "instant", true, null, rid()]);
  const mock = instantMock.data.session; const mockIds = mock.questions.map((x) => x.question.questionId);
  assert("Mixed Mock is generated server-side without duplicates and keeps its fixed setup", instantMock.ok && instantMock.data.ok === true && mockIds.length === 5 && new Set(mockIds).size === 5 && mock.practiceSetup.feedbackMode === "instant" && mock.practiceSetup.untimed === true);
  assert("Mock start payload contains no keys or explanations", !JSON.stringify(mock).includes("EXPLAIN-") && !/correctOptionId|correctLabel|isCorrect/.test(JSON.stringify(mock)));
  const mockQ = mock.questions[0]; const mockCorrect = mockQ.question.options.find((x) => x.id === opt(qNumber(mockQ), qNumber(mockQ) === 1 ? "B" : qNumber(mockQ) === 2 ? "A" : qNumber(mockQ) === 3 ? "C" : qNumber(mockQ) === 4 ? "D" : "A")) ?? mockQ.question.options[0];
  const mockCheck = await rpc(db, ID.studentA, "student_mock_check_answer", [mock.attemptId, mockQ.attemptQuestionId, mockCorrect.id]);
  const mockCheckAgain = await rpc(db, ID.studentA, "student_mock_check_answer", [mock.attemptId, mockQ.attemptQuestionId, mockQ.question.options.find((x) => x.id !== mockCorrect.id).id]);
  const mockResume = await rpc(db, ID.studentA, "student_open_learning_attempt", [mock.attemptId]);
  assert("instant feedback locks the first activated answer and reveals that question only", mockCheck.ok && mockCheckAgain.ok && mockCheckAgain.data.alreadyChecked === true && mockCheckAgain.data.selection.optionId === mockCheck.data.selection.optionId && mockResume.data.questions.filter((x) => x.feedback).length === 1 && (JSON.stringify(mockResume.data).match(/EXPLAIN-/g)?.length ?? 0) === 1);
  const learnMockCalls = [
    await rpc(db, ID.studentA, "student_get_objective_practice", [mock.attemptId]),
    await rpc(db, ID.studentA, "student_save_objective_answer", [mock.attemptId, mockQ.attemptQuestionId, mockCorrect.id, 9]),
    await rpc(db, ID.studentA, "student_submit_objective_practice", [mock.attemptId]),
  ];
  assert("existing Learn RPCs reject Mock attempts", learnMockCalls.every((x) => !x.ok && x.error.includes("PRACTICE_INCOMPATIBLE_ATTEMPT")));
  const wrongMockMutation = await rpc(db, ID.studentA, "student_mock_save_answer", [mock.attemptId, mockQ.attemptQuestionId, mockCorrect.id, 2]);
  assert("instant Mock cannot use the editable end-feedback save path", !wrongMockMutation.ok && wrongMockMutation.error.includes("LEARNING_USE_CHECK"));
  const mockSubmit = await rpc(db, ID.studentA, "student_mock_submit", [mock.attemptId]);
  const mockSubmitAgain = await rpc(db, ID.studentA, "student_mock_submit", [mock.attemptId]);
  assert("Mock submit reveals full review and duplicate submission is stable", mockSubmit.ok && mockSubmit.data.review.length === 5 && mockSubmitAgain.data.submittedAt === mockSubmit.data.submittedAt);

  const endMock = await rpc(db, ID.studentB, "student_start_mock", [ID.maths, 2, "standard", "end", false, 5, rid()]);
  const endSession = endMock.data.session; const endQ = endSession.questions[0];
  const endSave = await rpc(db, ID.studentB, "student_mock_save_answer", [endSession.attemptId, endQ.attemptQuestionId, endQ.question.options[0].id, 1]);
  const endSaveChange = await rpc(db, ID.studentB, "student_mock_save_answer", [endSession.attemptId, endQ.attemptQuestionId, endQ.question.options[1].id, 2]);
  const endResume = await rpc(db, ID.studentB, "student_open_learning_attempt", [endSession.attemptId]);
  const endCheckDenied = await rpc(db, ID.studentB, "student_mock_check_answer", [endSession.attemptId, endQ.attemptQuestionId, endQ.question.options[0].id]);
  assert("end-feedback Mock autosaves editable selections and keeps feedback secret", endSave.ok && endSaveChange.ok && endResume.data.questions[0].selection.optionId === endQ.question.options[1].id && endResume.data.questions.every((x) => x.feedback === null) && !JSON.stringify(endResume.data).includes("EXPLAIN-") && !endCheckDenied.ok && endCheckDenied.error.includes("PRACTICE_INCOMPATIBLE_ATTEMPT"));
  await db.query("begin"); await db.query("select 1 from public.exam_attempts where id=$1 for update", [endSession.attemptId]);
  await db.query("update public.exam_attempts set expires_at=clock_timestamp()+interval '700 milliseconds' where id=$1", [endSession.attemptId]);
  const waitingMockSave = rpc(db2, ID.studentB, "student_mock_save_answer", [endSession.attemptId, endQ.attemptQuestionId, endQ.question.options[0].id, 3]);
  await new Promise((resolve) => setTimeout(resolve, 1000)); await db.query("commit"); const expiredMockSave = await waitingMockSave;
  const expiredMockRow = (await db.query("select status,submission_reason from public.exam_attempts where id=$1", [endSession.attemptId])).rows[0];
  assert("Mock save waiting on a lock rechecks the database deadline and persists finalisation", expiredMockSave.ok && expiredMockSave.data.closed === true && expiredMockRow.status === "auto_submitted" && expiredMockRow.submission_reason === "time_expired");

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

  // --- Objective Past Papers: isolation, deadline locking, retries and lock ordering
  const paperStart = await rpc(db, ID.studentA, "student_start_past_paper", [ID.paper, rid()]);
  assert("Past Paper starts in original display order with its database duration", paperStart.ok && paperStart.data.paper.durationMinutes === 1 && JSON.stringify(paperStart.data.questions.map((x) => x.question.sourceNumber)) === "[17,3]", paperStart.error);
  const past = paperStart.data;
  const pastJson = JSON.stringify(past);
  assert("Past Paper start payload hides keys and explanations", !pastJson.includes("EXPLAIN-") && !/correctOptionId|correctLabel|isCorrect/.test(pastJson));
  const pastQ = past.questions[0];
  const learnGetPast = await rpc(db, ID.studentA, "student_get_objective_practice", [past.attemptId]);
  const learnSavePast = await rpc(db, ID.studentA, "student_save_objective_answer", [past.attemptId, pastQ.attemptQuestionId, pastQ.question.options[0].id, 1]);
  const learnCheckPast = await rpc(db, ID.studentA, "student_check_objective_answer", [past.attemptId, pastQ.attemptQuestionId, pastQ.question.options[0].id]);
  const learnSubmitPast = await rpc(db, ID.studentA, "student_submit_objective_practice", [past.attemptId]);
  assert("legacy Learn RPCs reject Past Paper attempts", [learnGetPast, learnSavePast, learnCheckPast, learnSubmitPast].every((x) => !x.ok && x.error.includes("PRACTICE_INCOMPATIBLE_ATTEMPT")));

  const savePast = await rpc(db, ID.studentA, "student_learning_save_answer", [past.attemptId, pastQ.attemptQuestionId, pastQ.question.options[1].id, 1]);
  const flagPast = await rpc(db, ID.studentA, "student_learning_flag", [past.attemptId, pastQ.attemptQuestionId, true]);
  const resumePast = await rpc(db, ID.studentA, "student_open_learning_attempt", [past.attemptId]);
  assert("Past Paper answer and flag persist while review remains secret", savePast.ok && flagPast.ok && resumePast.data.questions[0].flagged === true && resumePast.data.questions[0].feedback === null && !JSON.stringify(resumePast.data).includes("EXPLAIN-"));

  await db.query("update public.subscriptions set starts_at=now()-interval '1 day', expires_at=now()+interval '1 day' where student_id=$1", [ID.studentB]);
  const lockAttempt = await rpc(db, ID.studentB, "student_start_past_paper", [ID.paper, rid()]);
  const lockQ = lockAttempt.data.questions[0];
  await db.query("begin");
  await db.query("select 1 from public.exam_attempts where id = $1 for update", [lockAttempt.data.attemptId]);
  await db.query("update public.exam_attempts set expires_at = clock_timestamp() + interval '700 milliseconds' where id = $1", [lockAttempt.data.attemptId]);
  const waitingSave = rpc(db2, ID.studentB, "student_learning_save_answer", [lockAttempt.data.attemptId, lockQ.attemptQuestionId, lockQ.question.options[0].id, 1]);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await db.query("commit");
  const expiredSave = await waitingSave;
  const expiredRow = (await db.query("select status, submission_reason from public.exam_attempts where id = $1", [lockAttempt.data.attemptId])).rows[0];
  const expiredAnswers = (await db.query("select count(*)::int n from public.attempt_answers aa join public.attempt_questions aq on aq.id=aa.attempt_question_id where aq.attempt_id=$1", [lockAttempt.data.attemptId])).rows[0].n;
  assert("a save waiting on the attempt lock rechecks the database clock and persists expiry", expiredSave.ok && expiredSave.data.closed === true && expiredSave.data.reason === "expired" && expiredRow.status === "auto_submitted" && expiredRow.submission_reason === "time_expired" && expiredAnswers === 0, JSON.stringify({expiredSave,expiredRow,expiredAnswers}));
  const expiredRetry = await rpc(db, ID.studentB, "student_learning_flag", [lockAttempt.data.attemptId, lockQ.attemptQuestionId, true]);
  assert("late flag retries return the same closed result without mutation", expiredRetry.ok && expiredRetry.data.closed === true && expiredRetry.data.reason === "closed");

  const submitted = await rpc(db, ID.studentA, "student_learning_submit", [past.attemptId]);
  const submittedAgain = await rpc(db, ID.studentA, "student_learning_submit", [past.attemptId]);
  assert("Past Paper submission reveals review and duplicate submission is stable", submitted.ok && submittedAgain.ok && submitted.data.status === "submitted" && submitted.data.review.length === 2 && submitted.data.submittedAt === submittedAgain.data.submittedAt && submitted.data.objectiveScore === submittedAgain.data.objectiveScore);

  // Publication and start both take sorted question locks before the paper lock.
  // Holding a member question makes both wait at the same first tier; neither can
  // hold the paper while waiting for a question.
  await db.query("begin");
  await db.query("select 1 from public.questions where id = $1 for update", [q(1)]);
  const concurrentStart = rpc(db2, ID.studentB, "student_start_past_paper", [ID.paper, rid()]);
  const db3 = await (async()=>{const c=new pg.Client({host:"127.0.0.1",port,user:"postgres",password:"postgres",database:"eps_practice"});await c.connect();return c;})();
  const concurrentPublish = rpc(db3, ID.editor, "admin_publish_exam_paper", [ID.paper, false]);
  await new Promise((resolve) => setTimeout(resolve, 250));
  await db.query("commit");
  const [startedTogether,publishedTogether] = await Promise.all([concurrentStart,concurrentPublish]);
  assert("concurrent Past Paper start and publication complete without deadlock or mixed snapshot", startedTogether.ok && publishedTogether.ok && startedTogether.data.questions.length === 2 && startedTogether.data.paper.questionCount === 2, `${startedTogether.error??""} ${publishedTogether.error??""}`);

  await db.query("begin");
  await db.query("select 1 from public.questions where id = $1 for update", [q(1)]);
  const startAfterEdit = rpc(db2, ID.studentB, "student_start_past_paper", [ID.paper, rid()]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await db3.query("begin");
  await db3.query("update public.exam_papers set title='Edited while start waited' where id=$1", [ID.paper]);
  await db3.query("commit");
  await db.query("commit");
  const editedSnapshot = await startAfterEdit;
  assert("a paper edit that commits while start waits is re-read into one consistent snapshot", editedSnapshot.ok && editedSnapshot.data.paper.title === "Edited while start waited" && editedSnapshot.data.questions.length === 2, editedSnapshot.error);
  await db3.end();

  await verifyStudentManagement(db);
}

// --- 039: student directory filters, profile edits, account status and guarded deletion
async function verifyStudentManagement(db) {
  const viewer = "e1111111-1111-4111-8111-111111111113";
  const spare = "f5555555-5555-4555-8555-555555555555";
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer-admin@example.test'), ($2, 'Spare.Student@example.test')`, [viewer, spare]);
  await db.query(`update public.profiles set role='admin', is_active=true where id=$1`, [viewer]);
  await db.query(`update public.profiles set role='student', is_active=true, country_code='NG', candidate_type='private' where id=$1`, [spare]);
  await db.query(`insert into public.admin_memberships(user_id, level, status, permissions, created_by) values ($1, 'sub_admin', 'active', array['students.view'], $2)`, [viewer, ID.editor]);

  const registry = (await db.query(`select requires, delegable from public.admin_permission_registry where key='students.manage'`)).rows[0];
  const superHas = await as(db, ID.editor, `select public.admin_has_permission('students.manage') ok`);
  assert("students.manage is registered (requires students.view) and super admins hold it", registry?.requires?.join(",") === "students.view" && registry.delegable === true && superHas.ok && superHas.rows[0].ok === true);

  const inactiveOnly = await rpc(db, viewer, "admin_students_directory_filtered", [null, "all", null, null, "inactive", 100]);
  const ng = await rpc(db, viewer, "admin_students_directory_filtered", [null, "all", "private", "NG", "all", 100]);
  const noAccess = await rpc(db, viewer, "admin_students_directory_filtered", [null, "none", null, null, "all", 100]);
  const searched = await rpc(db, viewer, "admin_students_directory_filtered", ["spare.student", "all", null, null, "all", 100]);
  const badFilter = await rpc(db, viewer, "admin_students_directory_filtered", [null, "everything", null, null, "all", 100]);
  const studentDir = await rpc(db, ID.studentA, "admin_students_directory_filtered", [null, "all", null, null, "all", 100]);
  const ids = (r) => (r.ok ? r.data.items.map((x) => x.id) : []);
  assert(
    "filtered directory applies status, candidate, country, access and search filters server-side",
    inactiveOnly.ok && ids(inactiveOnly).join() === ID.inactive && ng.ok && ids(ng).join() === spare && ids(noAccess).includes(spare) && !ids(noAccess).includes(ID.studentA) &&
      ids(searched).join() === spare && ng.data.countries.includes("GH") && ng.data.countries.includes("NG") && ng.data.total === 1,
    JSON.stringify({ inactiveOnly: ids(inactiveOnly), ng: ids(ng), searched: ids(searched), countries: ng.data?.countries }),
  );
  assert("directory rejects unknown filters (22023) and non-admins (42501)", !badFilter.ok && badFilter.code === "22023" && !studentDir.ok && studentDir.code === "42501");
  const noSecrets = JSON.stringify(ng.data?.items ?? []);
  assert("directory rows carry no auth secrets", !/password|token|encrypted|raw_app_meta/i.test(noSecrets), noSecrets);

  const record = await rpc(db, viewer, "admin_student_record", [spare]);
  const superRecord = await rpc(db, ID.editor, "admin_student_record", [ID.studentA]);
  assert(
    "record summary: view-only admin cannot edit or delete and sees no deletion details; super admin sees blockers",
    record.ok && record.data.canEdit === false && record.data.canDelete === false && record.data.deletionBlockers === null &&
      superRecord.ok && superRecord.data.canEdit === true && superRecord.data.canDelete === true && superRecord.data.deletionBlockers.attempts > 0,
    JSON.stringify({ record: record.data ?? record.error, blockers: superRecord.data?.deletionBlockers }),
  );

  const profileArgs = (name) => [spare, name, "+2348012345678", "NG", "school", "Unity College", false];
  const viewEdit = await rpc(db, viewer, "admin_update_student_profile", profileArgs("Viewer Should Fail"));
  const viewStatus = await rpc(db, viewer, "admin_set_student_active", [spare, false, "Viewer should not deactivate"]);
  const viewDelete = await rpc(db, viewer, "admin_delete_student", [spare, "spare.student@example.test", "Viewer should not delete"]);
  const limitedEdit = await rpc(db, ID.limitedAdmin, "admin_update_student_profile", profileArgs("Limited Should Fail"));
  assert(
    "students.view-only and content/support admins cannot edit, deactivate or delete (42501)",
    [viewEdit, viewStatus, viewDelete, limitedEdit].every((x) => !x.ok && x.code === "42501"),
    JSON.stringify([viewEdit, viewStatus, viewDelete, limitedEdit].map((x) => x.code)),
  );

  // Layer 1: as the real `authenticated` role, column privileges reject is_active outright.
  const directUpdate = await as(db, spare, `update public.profiles set is_active=false where id=$1`, [spare]);
  const flagSpoof = await as(db, spare, `select set_config('eps.admin_student_status','on',true); update public.profiles set is_active=false where id='${spare}'`);
  const adminFlagSpoof = await as(db, viewer, `select set_config('eps.admin_student_status','on',true); update public.profiles set is_active=false where id='${spare}'`);
  console.log(`      authenticated student + flag -> ${flagSpoof.code}: ${flagSpoof.error}`);
  assert(
    "authenticated student or view-only admin with the flag set: UPDATE is_active fails on column privileges (42501)",
    [directUpdate, flagSpoof, adminFlagSpoof].every((x) => !x.ok && x.code === "42501"),
    JSON.stringify([directUpdate, flagSpoof, adminFlagSpoof].map((x) => `${x.code} ${x.error}`)),
  );

  // Layer 2: even if a privileged path reached the row, the trigger re-checks authority itself.
  // Runs as the table owner (column privileges bypassed) with the caller's JWT and the flag set.
  const triggerOnly = async (callerId, targetId, setSql) => {
    await db.query("begin");
    try {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('eps.admin_student_status', 'on', true)`, [callerId]);
      await db.query(`update public.profiles set ${setSql} where id = $1`, [targetId]);
      await db.query("rollback");
      return { ok: true };
    } catch (error) {
      await db.query("rollback");
      return { ok: false, code: error.code, error: error.message };
    }
  };
  const trigStudentSelf = await triggerOnly(spare, spare, "is_active = false");
  const trigStudentOther = await triggerOnly(spare, ID.studentA, "is_active = false");
  const trigViewer = await triggerOnly(viewer, spare, "is_active = false");
  const trigLimited = await triggerOnly(ID.limitedAdmin, spare, "is_active = false");
  const trigSuperOnAdmin = await triggerOnly(ID.editor, ID.limitedAdmin, "is_active = false");
  const trigSuperRole = await triggerOnly(ID.editor, spare, "role = 'admin'");
  const trigSuperStudent = await triggerOnly(ID.editor, spare, "is_active = false");
  console.log(`      owner path, student JWT + flag -> ${trigStudentSelf.code}: ${trigStudentSelf.error}`);
  const statusBlocked = (x) => !x.ok && x.error === "Account status cannot be changed from the client";
  assert(
    "trigger rejects flag + is_active change for students, view-only and content admins, and non-student rows",
    [trigStudentSelf, trigStudentOther, trigViewer, trigLimited, trigSuperOnAdmin].every(statusBlocked),
    JSON.stringify([trigStudentSelf, trigStudentOther, trigViewer, trigLimited, trigSuperOnAdmin].map((x) => x.error ?? "ALLOWED")),
  );
  assert(
    "trigger still blocks role changes, and admits a students.manage holder only on a student row",
    !trigSuperRole.ok && trigSuperRole.error === "Profile role cannot be changed from the client" && trigSuperStudent.ok,
    JSON.stringify({ trigSuperRole, trigSuperStudent }),
  );
  const stillActive = (await db.query(`select is_active from public.profiles where id=$1`, [spare])).rows[0].is_active;
  assert("no spoof attempt changed the student's status", stillActive === true);

  // Pagination: ties on created_at are broken by id so pages are disjoint and complete.
  const probeIds = Array.from({ length: 7 }, (_, i) => `f6666666-6666-4666-8666-${String(i + 1).padStart(12, "0")}`);
  for (const [i, id] of probeIds.entries()) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `pageprobe-${i + 1}@example.test`]);
  }
  await db.query(
    `update public.profiles set role='student', is_active=true,
       created_at = case when right(id::text, 1) in ('1','2','3','4') then timestamptz '2026-01-01 00:00:00+00' else timestamptz '2026-01-02 00:00:00+00' end
     where id = any($1::uuid[])`,
    [probeIds],
  );
  const pages = [];
  for (const offset of [0, 3, 6, 9]) {
    pages.push(await rpc(db, viewer, "admin_students_directory_filtered", ["pageprobe", "all", null, null, "all", 3, offset]));
  }
  const paged = pages.flatMap((r) => (r.ok ? r.data.items.map((x) => x.id) : []));
  const expected = [...probeIds].sort((a, b) => {
    const day = (id) => (["1", "2", "3", "4"].includes(id.slice(-1)) ? 1 : 2);
    return day(b) - day(a) || (a < b ? 1 : -1);
  });
  assert(
    "pagination returns every match exactly once in created_at desc, id desc order",
    pages.every((r) => r.ok && r.data.total === 7 && r.data.limit === 3) &&
      pages.map((r) => r.data.offset).join() === "0,3,6,9" &&
      pages.map((r) => r.data.items.length).join() === "3,3,1,0" &&
      paged.join() === expected.join() && new Set(paged).size === 7,
    JSON.stringify({ paged, expected, sizes: pages.map((r) => r.data?.items.length ?? r.error) }),
  );
  const repeat = await rpc(db, viewer, "admin_students_directory_filtered", ["pageprobe", "all", null, null, "all", 3, 3]);
  const filteredPage = await rpc(db, viewer, "admin_students_directory_filtered", ["pageprobe", "all", null, null, "all", 3, 0]);
  const badOffset = await rpc(db, viewer, "admin_students_directory_filtered", [null, "all", null, null, "all", 50, -1]);
  const badLimit = await rpc(db, viewer, "admin_students_directory_filtered", [null, "all", null, null, "all", 500, 0]);
  assert(
    "pages are repeatable, totals follow filters, and invalid limit or offset is rejected (22023)",
    repeat.ok && repeat.data.items.map((x) => x.id).join() === expected.slice(3, 6).join() &&
      filteredPage.ok && filteredPage.data.total === 7 &&
      !badOffset.ok && badOffset.code === "22023" && !badLimit.ok && badLimit.code === "22023",
  );
  await db.query(`delete from auth.users where id = any($1::uuid[])`, [probeIds]);

  const before = (await db.query(`select avatar_path, is_active, role, created_at from public.profiles where id=$1`, [spare])).rows[0];
  const edit = await rpc(db, ID.editor, "admin_update_student_profile", profileArgs("  Spare Student Edited "));
  const editAgain = await rpc(db, ID.editor, "admin_update_student_profile", profileArgs("Spare Student Edited"));
  const badPhone = await rpc(db, ID.editor, "admin_update_student_profile", [spare, "Spare Student", "12-34", "NG", "private", null, false]);
  const noSchool = await rpc(db, ID.editor, "admin_update_student_profile", [spare, "Spare Student", null, "NG", "school", "  ", false]);
  const after = (await db.query(`select full_name, phone, country_code, candidate_type, school_name, avatar_path, is_active, role, created_at from public.profiles where id=$1`, [spare])).rows[0];
  const editAudit = (await db.query(`select admin_id, metadata from public.admin_audit_logs where action='student.profile.update' and entity_id=$1`, [spare])).rows;
  assert(
    "profile edit updates only student fields, is audited once, and never stores phone values in the audit",
    edit.ok && editAgain.ok && editAgain.data.changed.length === 0 && after.full_name === "Spare Student Edited" && after.phone === "+2348012345678" &&
      after.candidate_type === "school" && after.school_name === "Unity College" && after.is_active === before.is_active && after.role === before.role &&
      String(after.created_at) === String(before.created_at) && editAudit.length === 1 && editAudit[0].admin_id === ID.editor &&
      editAudit[0].metadata.changed.includes("phone") && !JSON.stringify(editAudit[0].metadata).includes("2348012345678"),
    JSON.stringify({ edit, after, editAudit }),
  );
  assert("profile edit validates phone format and school requirement in the database (22023)", !badPhone.ok && badPhone.code === "22023" && !noSchool.ok && noSchool.code === "22023");

  await db.query(`update public.profiles set phone='024 123 4567' where id=$1`, [spare]);
  const keepLegacy = await rpc(db, ID.editor, "admin_update_student_profile", [spare, "Spare Student", null, "NG", "private", null, true]);
  const kept = (await db.query(`select phone, school_name from public.profiles where id=$1`, [spare])).rows[0];
  assert("keeping the phone preserves a legacy number and private candidates drop the school", keepLegacy.ok && kept.phone === "024 123 4567" && kept.school_name === null, JSON.stringify({ keepLegacy, kept }));

  const shortReason = await rpc(db, ID.editor, "admin_set_student_active", [ID.studentB, false, "no"]);
  const deactivate = await rpc(db, ID.editor, "admin_set_student_active", [ID.studentB, false, "Verification deactivation"]);
  const deactivateAgain = await rpc(db, ID.editor, "admin_set_student_active", [ID.studentB, false, "Verification deactivation"]);
  const blockedStart = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.maths, null, 5, crypto.randomUUID()]);
  const keptHistory = (await db.query(`select (select count(*)::int from public.exam_attempts where student_id=$1) attempts, (select count(*)::int from public.subscriptions where student_id=$1) subs`, [ID.studentB])).rows[0];
  const reactivate = await rpc(db, ID.editor, "admin_set_student_active", [ID.studentB, true, "Verification reactivation"]);
  const allowedStart = await rpc(db, ID.studentB, "student_objective_practice_availability", [ID.maths, null]);
  const statusAudit = (await db.query(`select action from public.admin_audit_logs where entity_id=$1 and action like 'student.account.%' order by created_at`, [ID.studentB])).rows.map((r) => r.action);
  assert(
    "deactivation blocks learning, keeps history, is idempotent and audited; reactivation restores access",
    !shortReason.ok && shortReason.code === "22023" && deactivate.ok && deactivate.data.changed === true && deactivateAgain.ok && deactivateAgain.data.changed === false &&
      !blockedStart.ok && blockedStart.error.includes("PRACTICE_FORBIDDEN") && keptHistory.attempts > 0 && keptHistory.subs > 0 &&
      reactivate.ok && allowedStart.ok && statusAudit.join() === "student.account.deactivate,student.account.reactivate",
    JSON.stringify({ blockedStart: blockedStart.error, keptHistory, statusAudit }),
  );

  const deleteActive = await rpc(db, ID.editor, "admin_delete_student", [spare, "spare.student@example.test", "Delete verification"]);
  await rpc(db, ID.editor, "admin_set_student_active", [spare, false, "Prepare deletion verification"]);
  const wrongEmail = await rpc(db, ID.editor, "admin_delete_student", [spare, "someone@example.test", "Delete verification"]);
  await rpc(db, ID.editor, "admin_set_student_active", [ID.noPlan, false, "Prepare history deletion check"]);
  const withHistory = await rpc(db, ID.editor, "admin_delete_student", [ID.noPlan, "student-c@example.test", "Delete verification"]);
  const historyKept = (await db.query(`select (select count(*)::int from public.subscriptions where student_id=$1) subs, exists(select 1 from public.profiles where id=$1) profile`, [ID.noPlan])).rows[0];
  assert(
    "deletion refuses active accounts, mismatched confirmation and accounts with history (nothing removed)",
    !deleteActive.ok && deleteActive.error.includes("STUDENT_DELETE_ACTIVE") && !wrongEmail.ok && wrongEmail.error.includes("STUDENT_DELETE_CONFIRMATION") &&
      !withHistory.ok && withHistory.error.includes("STUDENT_DELETE_HAS_HISTORY") && historyKept.subs > 0 && historyKept.profile === true,
    JSON.stringify({ deleteActive: deleteActive.error, wrongEmail: wrongEmail.error, withHistory: withHistory.error }),
  );

  await db.query(`insert into public.student_onboarding (user_id, mobile_nav) values ($1, $2) on conflict (user_id) do nothing`, [spare, ["home", "exams", "mock", "profile"]]);
  const deleted = await rpc(db, ID.editor, "admin_delete_student", [spare, "SPARE.student@example.test", "Delete verification complete"]);
  const gone = (await db.query(`select exists(select 1 from auth.users where id=$1) auth_user, exists(select 1 from public.profiles where id=$1) profile, exists(select 1 from public.student_onboarding where user_id=$1) prefs`, [spare])).rows[0];
  const deleteAudit = (await db.query(`select admin_id, metadata from public.admin_audit_logs where action='student.account.delete' and entity_id=$1`, [spare])).rows;
  assert(
    "super admin deletes an inactive student without history; profile and preferences go, the audit entry stays",
    deleted.ok && !gone.auth_user && !gone.profile && !gone.prefs && deleteAudit.length === 1 && deleteAudit[0].admin_id === ID.editor && deleteAudit[0].metadata.reason === "Delete verification complete",
    JSON.stringify({ deleted, gone, deleteAudit }),
  );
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
