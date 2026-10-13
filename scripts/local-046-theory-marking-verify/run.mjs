/**
 * Isolated proof for manual theory marking.
 * Replays every local migration on disposable Postgres. No remote database is touched.
 *
 *   node scripts/local-046-theory-marking-verify/run.mjs
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55467;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const MARKER = "47000000-0000-4000-8000-000000000001";
const DELEGATE = "47000000-0000-4000-8000-000000000002";
const VIEWER = "47000000-0000-4000-8000-000000000003";
const STUDENT = "47000000-0000-4000-8000-000000000004";
const OTHER = "47000000-0000-4000-8000-000000000005";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER_A = "47000000-0000-4000-8000-000000000010";
const PAPER_B = "47000000-0000-4000-8000-000000000011";
const OBJECTIVE = "47000000-0000-4000-8000-000000000012";
const Q1 = "47000000-0000-4000-8000-000000000020";
const Q2 = "47000000-0000-4000-8000-000000000021";
const Q3 = "47000000-0000-4000-8000-000000000022";
const Q4 = "47000000-0000-4000-8000-000000000023";
const QOBJ = "47000000-0000-4000-8000-000000000030";
const OPT_A = "47000000-0000-4000-8000-000000000031";
const OPT_B = "47000000-0000-4000-8000-000000000032";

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
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

async function rpc(db, userId, fn, args, casts = []) {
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

const QUEUE = ["uuid", "uuid", "text", "integer", "integer"];
const SAVE = ["uuid", "uuid", "jsonb", "text", "bigint"];
const queue = (db, user, status = null, paper = null) => rpc(db, user, "admin_theory_marking_queue", [null, paper, status, 20, 0], QUEUE);
const detail = (db, user, attempt) => rpc(db, user, "admin_theory_assessment", [attempt], ["uuid"]);
const save = (db, user, attempt, question, marks, comment, revision) =>
  rpc(db, user, "admin_save_theory_assessment_question", [attempt, question, JSON.stringify(marks), comment, revision], SAVE);
const finalise = (db, user, attempt, revision) => rpc(db, user, "admin_finalise_theory_assessment", [attempt, revision], ["uuid", "bigint"]);
const reopen = (db, user, paper, request) => rpc(db, user, "student_start_past_paper", [paper, request], ["uuid", "uuid"]);

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_046 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_046" });
  await db.connect();

  try {
    await replay(db);
    const users = [[MARKER, "marker046@test", "Mara Marker"], [DELEGATE, "delegate046@test", "Dee Delegate"], [VIEWER, "viewer046@test", "Vic Viewer"], [STUDENT, "student046@test", "Ama Mensah"], [OTHER, "other046@test", "Kofi Other"]];
    for (const [id, email] of users) await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    for (const [id, , name] of users) await db.query("update public.profiles set full_name = $2 where id = $1", [id, name]);
    await db.query("update public.profiles set role = 'admin' where id = any($1::uuid[])", [[MARKER, DELEGATE, VIEWER]]);
    await db.query("update public.profiles set role = 'student', is_active = true, country_code = 'GH' where id = any($1::uuid[])", [[STUDENT, OTHER]]);
    const teams = (await db.query("insert into public.admin_teams (name) values ('Marking team'), ('Content team') returning id")).rows.map((row) => row.id);
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [MARKER]);
    await db.query("select public.admin_bootstrap_membership($1, 'client_admin', $2, null, '{students.view,assessments.mark}')", [DELEGATE, teams[0]]);
    await db.query("select public.admin_bootstrap_membership($1, 'client_admin', $2, null, '{students.view,content.view}')", [VIEWER, teams[1]]);
    await db.query("commit");
    for (const id of [STUDENT, OTHER]) {
      await db.query(
        `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
         values ($1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
        [id, PLAN],
      );
    }

    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty) values
       ($1, $5, 'theory', 'Explain the rule of law.', 'draft', null),
       ($2, $5, 'theory', 'Answer both parts.', 'draft', null),
       ($3, $5, 'theory', 'Describe a civic duty.', 'draft', null),
       ($4, $5, 'theory', 'Answer both parts again.', 'draft', null)`,
      [Q1, Q2, Q3, Q4, SUBJECT],
    );
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty, explanation)
       values ($1, $2, 'objective', 'Which duty belongs to a citizen?', 'draft', null, 'Citizenship includes lawful duties.')`,
      [QOBJ, SUBJECT],
    );
    await db.query(
      `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order)
       values ($1, $3, 'A', 'Obey the law', true, 1), ($2, $3, 'B', 'Ignore the law', false, 2)`,
      [OPT_A, OPT_B, QOBJ],
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks) values
       ($1, null, 'a', 'a', 'Define a right.', 1, 4),
       ($1, null, 'b', 'b', 'Give two examples.', 2, 6),
       ($2, null, 'a', 'a', 'Define a duty.', 1, 4),
       ($2, null, 'b', 'b', 'Give two duties.', 2, 6)`,
      [Q2, Q4],
    );
    await db.query(
      `insert into public.theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content)
       values ($1, null, '', '{"blocks":[{"text":"SECRET_SUGGESTION_046"}]}'::jsonb, '{"blocks":[{"text":"SECRET_SUGGESTION_046"}]}'::jsonb)`,
      [Q1],
    );
    await db.query("commit");
    await db.query("insert into public.theory_marking_points (question_id, point_text, marks, display_order) values ($1, 'SECRET_GUIDE_046 equality before the law', 4, 1)", [Q1]);

    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
       ) values
       ($1, $4, 'Marking paper', 'WAEC', 'WASSCE', 2019, '2', 'theory', 'GH', 90, 2, 'answer_all', 'draft', $5, $5),
       ($2, $4, 'Missing marks paper', 'WAEC', 'WASSCE', 2018, '2', 'theory', 'GH', 90, 2, 'answer_all', 'draft', $5, $5),
       ($3, $4, 'Objective paper', 'WAEC', 'WASSCE', 2017, '1', 'objective', 'GH', 30, 1, null, 'draft', $5, $5)`,
      [PAPER_A, PAPER_B, OBJECTIVE, SUBJECT, MARKER],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by) values
       ($1, $3, 1, 1, 10, $9), ($1, $4, 2, 2, 10, $9),
       ($2, $5, 1, 1, null, $9), ($2, $6, 2, 2, 12, $9),
       ($7, $8, 1, 1, 1, $9)`,
      [PAPER_A, PAPER_B, Q1, Q2, Q3, Q4, OBJECTIVE, QOBJ, MARKER],
    );
    for (const [paper, objective] of [[PAPER_A, false], [PAPER_B, false], [OBJECTIVE, true]]) {
      const published = await rpc(db, MARKER, "admin_publish_exam_paper", [paper, objective], ["uuid", "boolean"]);
      if (!published.ok || published.data.ok !== true) throw new Error(`publish ${paper}: ${published.error ?? JSON.stringify(published.data)}`);
    }

    // Student sits both theory papers.
    const startA = await reopen(db, STUDENT, PAPER_A, "47000000-0000-4000-8000-000000000091");
    const attemptA = startA.data.attemptId;
    const a1 = startA.data.questions.find((item) => item.question.questionId === Q1);
    const a2 = startA.data.questions.find((item) => item.question.questionId === Q2);
    const saveText = (attempt, question, key, text) => rpc(db, STUDENT, "student_learning_save_theory_response", [attempt, question, key, text, 1], ["uuid", "uuid", "text", "text", "bigint"]);
    await saveText(attemptA, a1.attemptQuestionId, "", "All people are equal before the law.");
    await saveText(attemptA, a2.attemptQuestionId, "a", "A right is an entitlement.");
    const submittedA = await rpc(db, STUDENT, "student_learning_submit", [attemptA], ["uuid"]);
    const startB = await reopen(db, STUDENT, PAPER_B, "47000000-0000-4000-8000-000000000092");
    const attemptB = startB.data.attemptId;
    const b3 = startB.data.questions.find((item) => item.question.questionId === Q3);
    const b4 = startB.data.questions.find((item) => item.question.questionId === Q4);
    await saveText(attemptB, b3.attemptQuestionId, "", "Paying taxes.");
    const submittedB = await rpc(db, STUDENT, "student_learning_submit", [attemptB], ["uuid"]);
    check("student submits two theory papers with no score", submittedA.ok && submittedB.ok && submittedA.data.percentage == null && submittedA.data.assessment?.status === "awaiting", submittedA.error || submittedB.error || JSON.stringify(submittedA.data?.assessment));
    const responsesBefore = (await db.query("select aq.id, aa.theory_responses from public.attempt_answers aa join public.attempt_questions aq on aq.id = aa.attempt_question_id where aq.attempt_id = any($1::uuid[]) order by aq.id", [[attemptA, attemptB]])).rows;

    const progressBefore = await rpc(db, STUDENT, "student_progress_summary", []);
    check(
      "Progress counts unmarked theory as awaiting with no percentage and no objective unanswered",
      progressBefore.ok && progressBefore.data.theory.awaiting === 2 && progressBefore.data.theory.assessed === 0
        && progressBefore.data.theory.percentage === null && progressBefore.data.unanswered === 0
        && progressBefore.data.completed.pastPaper === 0 && progressBefore.data.completed.theoryAssessed === 0,
      progressBefore.error || JSON.stringify(progressBefore.data),
    );

    // Queue and permissions.
    const markerQueue = await queue(db, MARKER);
    check(
      "queue lists both submissions as awaiting with selected and answered counts",
      markerQueue.ok && markerQueue.data.total === 2 && markerQueue.data.counts.awaiting === 2
        && markerQueue.data.items.every((item) => item.markingStatus === "awaiting" && item.selected === 2 && item.studentName === "Ama Mensah")
        && markerQueue.data.items.find((item) => item.attemptId === attemptA)?.answered === 1,
      markerQueue.error || JSON.stringify(markerQueue.data),
    );
    const paperFilter = await queue(db, MARKER, null, PAPER_B);
    const statusFilter = await queue(db, MARKER, "marked");
    check("queue filters by paper and status", paperFilter.ok && paperFilter.data.total === 1 && paperFilter.data.items[0].attemptId === attemptB && statusFilter.ok && statusFilter.data.total === 0, paperFilter.error || statusFilter.error);
    const delegateQueue = await queue(db, DELEGATE);
    check("a delegated admin with assessments.mark can open the queue", delegateQueue.ok && delegateQueue.data.total === 2, delegateQueue.error);
    const viewerQueue = await queue(db, VIEWER);
    const viewerDetail = await detail(db, VIEWER, attemptA);
    check("an admin without assessments.mark is refused", !viewerQueue.ok && viewerQueue.error.includes("ASSESSMENT_FORBIDDEN") && !viewerDetail.ok && viewerDetail.error.includes("ASSESSMENT_FORBIDDEN"), viewerQueue.error);
    const studentCalls = [
      await queue(db, STUDENT),
      await detail(db, STUDENT, attemptA),
      await save(db, STUDENT, attemptA, a1.attemptQuestionId, { "": 10 }, null, 0),
      await finalise(db, STUDENT, attemptA, 0),
    ];
    check("a student cannot call any marking RPC", studentCalls.every((call) => !call.ok && call.error.includes("ASSESSMENT_FORBIDDEN")), studentCalls.map((call) => call.error).join(" | "));
    const directRead = await as(db, STUDENT, "select * from public.theory_assessments");
    const directMarks = await as(db, STUDENT, "select * from public.theory_assessment_marks");
    check("students cannot read marking tables directly", !directRead.ok && !directMarks.ok && directRead.code === "42501", directRead.error);

    // Marking screen.
    const opened = await detail(db, MARKER, attemptA);
    const d1 = opened.ok ? opened.data.questions.find((item) => item.attemptQuestionId === a1.attemptQuestionId) : null;
    const d2 = opened.ok ? opened.data.questions.find((item) => item.attemptQuestionId === a2.attemptQuestionId) : null;
    check(
      "marking screen shows frozen questions, responses, schemes and the guide",
      opened.ok && opened.data.student.name === "Ama Mensah" && opened.data.assessment.status === "awaiting" && opened.data.assessment.revision === 0
        && d1?.scheme.mode === "whole" && Number(d1.scheme.maximum) === 10 && d1.responses[""].text.includes("equal before")
        && d2?.scheme.mode === "parts" && Number(d2.scheme.maximum) === 10 && d2.scheme.targets.length === 2
        && JSON.stringify(d1.guide).includes("SECRET_GUIDE_046") && !JSON.stringify(opened.data).includes("SECRET_SUGGESTION_046")
        && opened.data.issues.filter((issue) => issue.code === "not_reviewed").length === 2,
      opened.error || JSON.stringify(opened.data?.issues),
    );

    const first = await save(db, MARKER, attemptA, a1.attemptQuestionId, { "": 7 }, "Clear and accurate.", 0);
    const repeat = await save(db, MARKER, attemptA, a1.attemptQuestionId, { "": 7 }, "Clear and accurate.", 0);
    check("draft save stores marks and a repeated identical save is a no-op", first.ok && first.data.revision === 1 && first.data.changed === true && repeat.ok && repeat.data.changed === false && repeat.data.revision === 1, first.error || repeat.error);
    const stale = await save(db, MARKER, attemptA, a2.attemptQuestionId, { a: 3 }, null, 0);
    check("a stale revision is a P0001 conflict, never 40001", !stale.ok && stale.error.includes("ASSESSMENT_CONFLICT") && stale.code === "P0001", `${stale.code} ${stale.error}`);
    const above = await save(db, MARKER, attemptA, a2.attemptQuestionId, { a: 5 }, null, 1);
    const negative = await save(db, MARKER, attemptA, a2.attemptQuestionId, { a: -1 }, null, 1);
    const unknown = await save(db, MARKER, attemptA, a2.attemptQuestionId, { z: 1 }, null, 1);
    const wholeOnParts = await save(db, MARKER, attemptA, a2.attemptQuestionId, { "": 8 }, null, 1);
    check(
      "marks above the frozen maximum, negative marks and unknown parts are rejected",
      !above.ok && above.error.includes("ASSESSMENT_MARK_ABOVE_MAXIMUM") && !negative.ok && negative.error.includes("ASSESSMENT_MARK_NEGATIVE")
        && !unknown.ok && unknown.error.includes("ASSESSMENT_MARK_INVALID") && !wholeOnParts.ok && wholeOnParts.error.includes("ASSESSMENT_MARK_INVALID"),
      [above.error, negative.error, unknown.error, wholeOnParts.error].join(" | "),
    );
    const partial = await save(db, MARKER, attemptA, a2.attemptQuestionId, { a: 3 }, null, 1);
    const early = await finalise(db, MARKER, attemptA, partial.data?.revision ?? 2);
    check("finalisation is blocked while a part is unreviewed", partial.ok && !early.ok && early.error.includes("ASSESSMENT_INCOMPLETE") && early.detail.includes("not_reviewed"), early.error);
    const refreshed = await detail(db, MARKER, attemptA);
    const r1 = refreshed.data.questions.find((item) => item.attemptQuestionId === a1.attemptQuestionId);
    const r2 = refreshed.data.questions.find((item) => item.attemptQuestionId === a2.attemptQuestionId);
    check(
      "reopening the marking screen keeps the draft",
      refreshed.ok && refreshed.data.assessment.status === "in_progress" && refreshed.data.assessment.revision === 2
        && Number(r1.marks[""]) === 7 && r1.comment === "Clear and accurate." && Number(r2.marks.a) === 3 && r2.marks.b === undefined
        && refreshed.data.assessment.updatedByName === "Mara Marker",
      JSON.stringify(refreshed.data?.assessment),
    );
    const inProgressQueue = await queue(db, MARKER, "in_progress");
    check("queue shows the draft as in progress", inProgressQueue.ok && inProgressQueue.data.total === 1 && inProgressQueue.data.items[0].attemptId === attemptA, inProgressQueue.error);
    const studentDuringDraft = await reopen(db, STUDENT, PAPER_A, "47000000-0000-4000-8000-000000000091");
    const draftJson = JSON.stringify(studentDuringDraft.data);
    check(
      "students see no draft marks or comments",
      studentDuringDraft.ok && studentDuringDraft.data.assessment?.status === "awaiting" && studentDuringDraft.data.percentage == null
        && !draftJson.includes("Clear and accurate") && studentDuringDraft.data.questions.every((item) => item.assessment === null),
      studentDuringDraft.error || draftJson.slice(0, 300),
    );

    const complete = await save(db, MARKER, attemptA, a2.attemptQuestionId, { a: 3, b: 0 }, "Part b was not answered.", 2);
    const delegateStale = await finalise(db, DELEGATE, attemptA, 2);
    check("finalising with an old revision is refused", complete.ok && complete.data.revision === 3 && !delegateStale.ok && delegateStale.error.includes("ASSESSMENT_CONFLICT"), complete.error || delegateStale.error);
    const viewerFinalise = await finalise(db, VIEWER, attemptA, 3);
    check("an unauthorised admin cannot finalise", !viewerFinalise.ok && viewerFinalise.error.includes("ASSESSMENT_FORBIDDEN"), viewerFinalise.error);
    const done = await finalise(db, MARKER, attemptA, 3);
    check(
      "finalisation stores 10 of 20 marks, 50 percent, assessor and time",
      done.ok && done.data.changed === true && Number(done.data.awardedTotal) === 10 && Number(done.data.maximumTotal) === 20 && Number(done.data.percentage) === 50,
      done.error || JSON.stringify(done.data),
    );
    const stored = (await db.query("select status, assessed_by, assessed_at, awarded_total, maximum_total from public.theory_assessments where attempt_id = $1", [attemptA])).rows[0];
    check("assessment row records the assessor", stored.status === "marked" && stored.assessed_by === MARKER && stored.assessed_at !== null, JSON.stringify(stored));
    const again = await finalise(db, MARKER, attemptA, 4);
    const afterSave = await save(db, MARKER, attemptA, a1.attemptQuestionId, { "": 10 }, null, 4);
    let directChange = { ok: true };
    try {
      await db.query("update public.theory_assessments set awarded_total = 20 where attempt_id = $1", [attemptA]);
    } catch (error) {
      directChange = { ok: false, error: error.message };
    }
    let directMark = { ok: true };
    try {
      await db.query("update public.theory_assessment_marks set marks_awarded = 10 where attempt_question_id = $1", [a1.attemptQuestionId]);
    } catch (error) {
      directMark = { ok: false, error: error.message };
    }
    check(
      "finalisation happens once and the result cannot change afterwards",
      again.ok && again.data.changed === false && !afterSave.ok && afterSave.error.includes("ASSESSMENT_FINALISED")
        && !directChange.ok && directChange.error.includes("ASSESSMENT_FINALISED") && !directMark.ok && directMark.error.includes("ASSESSMENT_FINALISED"),
      [again.error, afterSave.error, directChange.error, directMark.error].join(" | "),
    );
    const audits = (await db.query("select admin_id, metadata from public.admin_audit_logs where action = 'finalise_theory_assessment' and entity_id = $1", [attemptA])).rows;
    check("one audit record is written", audits.length === 1 && audits[0].admin_id === MARKER && Number(audits[0].metadata.awardedTotal) === 10, JSON.stringify(audits));

    const studentAfter = await reopen(db, STUDENT, PAPER_A, "47000000-0000-4000-8000-000000000091");
    const afterJson = JSON.stringify(studentAfter.data);
    const sq1 = studentAfter.data?.questions.find((item) => item.attemptQuestionId === a1.attemptQuestionId);
    const sq2 = studentAfter.data?.questions.find((item) => item.attemptQuestionId === a2.attemptQuestionId);
    check(
      "the student sees marks, maximum, percentage and comments after finalisation",
      studentAfter.ok && studentAfter.data.assessment.status === "marked" && Number(studentAfter.data.assessment.awarded) === 10
        && Number(studentAfter.data.assessment.maximum) === 20 && Number(studentAfter.data.assessment.percentage) === 50
        && Number(sq1.assessment.awarded) === 7 && Number(sq1.assessment.maximum) === 10 && sq1.assessment.comment === "Clear and accurate."
        && Number(sq2.assessment.marks.a) === 3 && Number(sq2.assessment.marks.b) === 0,
      studentAfter.error || afterJson.slice(0, 400),
    );
    check(
      "the student payload has no guide, suggestion or assessor identity",
      !afterJson.includes("SECRET_GUIDE_046") && !afterJson.includes("SECRET_SUGGESTION_046") && !afterJson.includes("Mara Marker")
        && !afterJson.includes(MARKER) && !afterJson.includes("assessedBy") && !afterJson.includes("guide"),
    );
    const otherStudent = await rpc(db, OTHER, "student_open_learning_attempt", [attemptA], ["uuid"]);
    check("another student cannot open the attempt", !otherStudent.ok && otherStudent.error.includes("NOT_FOUND"), otherStudent.error);

    // Missing and conflicting maximums.
    const openB = await detail(db, MARKER, attemptB);
    const codes = openB.ok ? openB.data.issues.map((issue) => issue.code) : [];
    const dB3 = openB.ok ? openB.data.questions.find((item) => item.attemptQuestionId === b3.attemptQuestionId) : null;
    const dB4 = openB.ok ? openB.data.questions.find((item) => item.attemptQuestionId === b4.attemptQuestionId) : null;
    check(
      "missing marks show as not configured and conflicting part marks are reported",
      openB.ok && dB3?.scheme.mode === "unconfigured" && dB3.scheme.maximum === null && dB4?.scheme.mode === "conflict"
        && codes.includes("marks_not_configured") && codes.includes("part_marks_conflict"),
      openB.error || JSON.stringify(openB.data?.issues),
    );
    const noMax = await save(db, MARKER, attemptB, b3.attemptQuestionId, { "": 2 }, null, 0);
    const commentOnly = await save(db, MARKER, attemptB, b3.attemptQuestionId, {}, "Marks need configuring.", 0);
    const conflictParts = await save(db, MARKER, attemptB, b4.attemptQuestionId, { a: 4, b: 6 }, null, 1);
    const blocked = await finalise(db, MARKER, attemptB, 2);
    check(
      "a missing maximum blocks marks and finalisation",
      !noMax.ok && noMax.error.includes("ASSESSMENT_MARKS_NOT_CONFIGURED") && commentOnly.ok && conflictParts.ok
        && !blocked.ok && blocked.error.includes("ASSESSMENT_INCOMPLETE") && blocked.detail.includes("marks_not_configured"),
      [noMax.error, commentOnly.error, conflictParts.error, blocked.error].join(" | "),
    );

    const editAfter = await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptA, a2.attemptQuestionId, "b", "late edit", 1], ["uuid", "uuid", "text", "text", "bigint"]);
    const responsesAfter = (await db.query("select aq.id, aa.theory_responses from public.attempt_answers aa join public.attempt_questions aq on aq.id = aa.attempt_question_id where aq.attempt_id = any($1::uuid[]) order by aq.id", [[attemptA, attemptB]])).rows;
    check(
      "submitted responses are unchanged by marking and cannot be edited",
      JSON.stringify(responsesBefore) === JSON.stringify(responsesAfter) && editAfter.ok && editAfter.data.closed === true,
      editAfter.error || JSON.stringify(editAfter.data),
    );

    const progressAfter = await rpc(db, STUDENT, "student_progress_summary", []);
    const history = await rpc(db, STUDENT, "student_progress_history", ["past_paper", null, 10, 0], ["text", "uuid", "integer", "integer"]);
    const hA = history.ok ? history.data.items.find((item) => item.id === attemptA) : null;
    const hB = history.ok ? history.data.items.find((item) => item.id === attemptB) : null;
    check(
      "Progress includes only the finalised theory result",
      progressAfter.ok && progressAfter.data.theory.assessed === 1 && progressAfter.data.theory.awaiting === 1
        && Number(progressAfter.data.theory.percentage) === 50 && progressAfter.data.completed.theoryAssessed === 1
        && progressAfter.data.subjects[0].theoryAssessed === 1 && Number(progressAfter.data.subjects[0].theoryPercentage) === 50
        && hA?.questionType === "theory" && hA?.assessmentStatus === "marked" && Number(hA?.percentage) === 50
        && hB?.assessmentStatus === "awaiting" && hB?.percentage === null,
      progressAfter.error || history.error || JSON.stringify({ theory: progressAfter.data?.theory, hA, hB }),
    );

    // Objective regression.
    const objectiveStarted = await reopen(db, STUDENT, OBJECTIVE, "47000000-0000-4000-8000-000000000094");
    const objectiveQuestion = objectiveStarted.ok ? objectiveStarted.data.questions[0] : null;
    const objectiveAnswer = objectiveQuestion ? await rpc(db, STUDENT, "student_learning_save_answer", [objectiveStarted.data.attemptId, objectiveQuestion.attemptQuestionId, OPT_A, 1], ["uuid", "uuid", "uuid", "bigint"]) : objectiveStarted;
    const objectiveSubmitted = objectiveAnswer.ok ? await rpc(db, STUDENT, "student_learning_submit", [objectiveStarted.data.attemptId], ["uuid"]) : objectiveAnswer;
    const objectiveProgress = await rpc(db, STUDENT, "student_progress_summary", []);
    const objectiveQueue = await queue(db, MARKER);
    check(
      "objective Past Papers still score and stay out of theory marking",
      objectiveSubmitted.ok && objectiveSubmitted.data.percentage === 100 && objectiveProgress.ok
        && objectiveProgress.data.completed.pastPaper === 1 && objectiveProgress.data.assessment.scored === 1
        && Number(objectiveProgress.data.assessment.accuracy) === 100 && Number(objectiveProgress.data.theory.percentage) === 50
        && objectiveQueue.ok && objectiveQueue.data.total === 2,
      objectiveSubmitted.error || JSON.stringify(objectiveProgress.data?.assessment),
    );
  } finally {
    await db.end();
    await postgres.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((item) => !item).length;
  console.log(`${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
