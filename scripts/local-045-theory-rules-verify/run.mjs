/**
 * Isolated proof for theory selection rules and paper marks.
 * Replays local migrations, including the immutable 043 file, on disposable Postgres.
 *
 *   node scripts/local-045-theory-rules-verify/run.mjs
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
const port = 55466;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "46000000-0000-4000-8000-000000000001";
const STUDENT = "46000000-0000-4000-8000-000000000002";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "46000000-0000-4000-8000-000000000010";
const FIVE = "46000000-0000-4000-8000-000000000011";
const ANY = "46000000-0000-4000-8000-000000000012";
const OBJECTIVE = "46000000-0000-4000-8000-000000000013";
const QOBJ = "46000000-0000-4000-8000-000000000040";
const OPT_A = "46000000-0000-4000-8000-000000000041";
const OPT_B = "46000000-0000-4000-8000-000000000042";
const questions = Array.from({ length: 10 }, (_, index) => `46000000-0000-4000-8000-0000000000${20 + index}`);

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

function paperBody(id, count, extra = {}) {
  return {
    id,
    subject_id: SUBJECT,
    year: 2022,
    paper_number: "2",
    paper_type: "theory",
    exam_body: "WAEC",
    examination: "WASSCE",
    country_code: "GH",
    duration_minutes: 90,
    expected_question_count: count,
    ...extra,
  };
}

async function saveRule(db, id, count, rule) {
  return rpc(db, EDITOR, "admin_save_exam_paper", [JSON.stringify(paperBody(id, count, rule))], ["jsonb"]);
}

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
  await admin.query("create database eps_045 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_045" });
  await db.connect();

  try {
    await replay(db);
    for (const [id, email] of [[EDITOR, "editor045@test"], [STUDENT, "student045@test"]]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin' where id = $1", [EDITOR]);
    await db.query("update public.profiles set role = 'student', is_active = true, country_code = 'GH' where id = $1", [STUDENT]);
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [EDITOR]);
    await db.query("commit");
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       values ($1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
      [STUDENT, PLAN],
    );
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty)
       select id, $2, 'theory', 'Discuss question ' || ordinality::text, 'draft', null
       from unnest($1::uuid[]) with ordinality as item(id, ordinality)`,
      [questions, SUBJECT],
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
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, status, created_by, updated_by
       ) values
       ($1, $5, 'Rules paper', 'WAEC', 'WASSCE', 2022, '2', 'theory', 'GH', 90, 10, 'draft', $6, $6),
       ($2, $5, 'Five paper', 'WAEC', 'WASSCE', 2021, '2', 'theory', 'GH', 90, 5, 'draft', $6, $6),
       ($3, $5, 'Any paper', 'WAEC', 'WASSCE', 2020, '2', 'theory', 'GH', 90, 10, 'draft', $6, $6),
       ($4, $5, 'Objective paper', 'WAEC', 'WASSCE', 2024, '1', 'objective', 'GH', 30, 1, 'draft', $6, $6)`,
      [PAPER, FIVE, ANY, OBJECTIVE, SUBJECT, EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       select $1, id, ordinality::integer, ordinality::integer, null, $3
       from unnest($2::uuid[]) with ordinality as item(id, ordinality)`,
      [PAPER, questions, EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       select $1, id, ordinality::integer, ordinality::integer, null, $3
       from unnest($2::uuid[]) with ordinality as item(id, ordinality)`,
      [FIVE, questions.slice(0, 5), EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       select $1, id, ordinality::integer, ordinality::integer, null::numeric, $3
       from unnest($2::uuid[]) with ordinality as item(id, ordinality)`,
      [ANY, questions, EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values ($1, $2, 1, 1, 1, $3)`,
      [OBJECTIVE, QOBJ, EDITOR],
    );

    const blocked = await rpc(db, EDITOR, "admin_exam_paper_publication_check", [PAPER], ["uuid"]);
    check("answer all stays blocked until a rule is chosen", blocked.ok && blocked.data.missingDetails.includes("question_selection_rule"), blocked.error);

    const all = await saveRule(db, PAPER, 10, { question_selection_rule: "answer_all" });
    const allReady = all.ok ? await rpc(db, EDITOR, "admin_exam_paper_publication_check", [PAPER], ["uuid"]) : all;
    check("answer all 10 is publishable", allReady.ok && allReady.data.publishable === true, allReady.error || JSON.stringify(allReady.data?.paperIssues));

    const zero = await saveRule(db, PAPER, 10, { question_selection_rule: "answer_any", question_selection_config: { count: 0 } });
    check("answer 0 is rejected", !zero.ok && zero.error.includes("THEORY_SELECTION_INVALID"), zero.error);
    const tooMany = await saveRule(db, PAPER, 10, { question_selection_rule: "answer_any", question_selection_config: { count: 11 } });
    check("answer 11 of 10 is rejected", !tooMany.ok && tooMany.error.includes("THEORY_SELECTION_INVALID"), tooMany.error);

    const anyFour = await saveRule(db, ANY, 10, { year: 2020, question_selection_rule: "answer_any", question_selection_config: { count: 4 } });
    const anyReady = anyFour.ok ? await rpc(db, EDITOR, "admin_exam_paper_publication_check", [ANY], ["uuid"]) : anyFour;
    check("answer any 4 of 10 is publishable", anyReady.ok && anyReady.data.publishable === true, anyReady.error || JSON.stringify(anyReady.data));

    const anyTwo = await saveRule(db, FIVE, 5, { year: 2021, question_selection_rule: "answer_any", question_selection_config: { count: 2 } });
    const twoReady = anyTwo.ok ? await rpc(db, EDITOR, "admin_exam_paper_publication_check", [FIVE], ["uuid"]) : anyTwo;
    check("answer any 2 of 5 is publishable", twoReady.ok && twoReady.data.publishable === true, twoReady.error || JSON.stringify(twoReady.data));

    const onePlus = await saveRule(db, PAPER, 10, {
      question_selection_rule: "required_plus_any",
      question_selection_config: { requiredQuestionIds: [questions[0]], additionalCount: 1 },
    });
    const oneReady = onePlus.ok ? await rpc(db, EDITOR, "admin_exam_paper_publication_check", [PAPER], ["uuid"]) : onePlus;
    check("question 1 plus any other 1 is publishable", oneReady.ok && oneReady.data.publishable === true, oneReady.error || JSON.stringify(oneReady.data));

    const twoPlus = await saveRule(db, PAPER, 10, {
      question_selection_rule: "required_plus_any",
      question_selection_config: { requiredQuestionIds: [questions[0], questions[1]], additionalCount: 3 },
    });
    check("questions 1 and 2 plus any other 3 are stored", twoPlus.ok, twoPlus.error);
    const before = await db.query("select question_selection_rule, question_selection_config from public.exam_papers where id = $1", [PAPER]);
    const published = await rpc(db, EDITOR, "admin_publish_exam_paper", [PAPER, false], ["uuid", "boolean"]);
    check("required rule can be published", published.ok && published.data.ok === true, published.error || JSON.stringify(published.data));
    const removed = await rpc(db, EDITOR, "admin_remove_exam_paper_question", [PAPER, questions[1]], ["uuid", "uuid"]);
    const after = await db.query("select question_selection_rule, question_selection_config from public.exam_papers where id = $1", [PAPER]);
    const broken = await rpc(db, EDITOR, "admin_exam_paper_publication_check", [PAPER], ["uuid"]);
    const denied = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, "46000000-0000-4000-8000-000000000091"], ["uuid", "uuid"]);
    check(
      "removing a required question blocks delivery and leaves the rule unchanged",
      removed.ok
        && after.rows[0].question_selection_rule === before.rows[0].question_selection_rule
        && JSON.stringify(after.rows[0].question_selection_config) === JSON.stringify(before.rows[0].question_selection_config)
        && broken.ok && broken.data.paperIssues.includes("selection_required_missing")
        && !denied.ok && denied.error.includes("SELECTION_RULE"),
      removed.error || denied.error || JSON.stringify(broken.data?.paperIssues),
    );
    await rpc(db, EDITOR, "admin_add_exam_paper_questions", [PAPER, [questions[1]]], ["uuid", "uuid[]"]);
    await saveRule(db, PAPER, 10, {});

    const started = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, "46000000-0000-4000-8000-000000000092"], ["uuid", "uuid"]);
    const first = started.ok ? started.data.questions.find((item) => item.question.questionId === questions[0]) : null;
    const second = started.ok ? started.data.questions.find((item) => item.question.questionId === questions[1]) : null;
    const optional = started.ok ? started.data.questions.find((item) => item.question.questionId === questions[2]) : null;
    check(
      "the frozen instruction requires question 1 and 2 and starts them selected",
      started.ok
        && started.data.paper.questionSelectionRule === "required_plus_any"
        && started.data.paper.questionSelectionConfig.additionalCount === 3
        && first?.required === true && first?.included === true
        && second?.required === true && optional?.included === false,
      started.error || JSON.stringify(started.data?.paper),
    );
    await saveRule(db, PAPER, 10, { question_selection_rule: "answer_all" });
    const frozen = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, "46000000-0000-4000-8000-000000000092"], ["uuid", "uuid"]);
    check(
      "an active attempt keeps the rule from when it started",
      frozen.ok && frozen.data.paper.questionSelectionRule === "required_plus_any",
      frozen.error || frozen.data?.paper?.questionSelectionRule,
    );
    const locked = await rpc(db, STUDENT, "student_learning_set_theory_selection", [started.data.attemptId, first.attemptQuestionId, false], ["uuid", "uuid", "boolean"]);
    check("a required question cannot be deselected", !locked.ok && locked.error.includes("THEORY_SELECTION_REQUIRED"), locked.error);
    const picked = [];
    for (const item of started.data.questions.filter((question) => !question.required).slice(0, 3)) {
      picked.push(await rpc(db, STUDENT, "student_learning_set_theory_selection", [started.data.attemptId, item.attemptQuestionId, true], ["uuid", "uuid", "boolean"]));
    }
    const extra = started.data.questions.filter((question) => !question.required)[3];
    const over = await rpc(db, STUDENT, "student_learning_set_theory_selection", [started.data.attemptId, extra.attemptQuestionId, true], ["uuid", "uuid", "boolean"]);
    check("optional selection stops at the frozen additional number", picked.every((item) => item.ok) && !over.ok && over.error.includes("THEORY_SELECTION_LIMIT"), over.error);
    const typed = await rpc(db, STUDENT, "student_learning_save_theory_response", [started.data.attemptId, optional.attemptQuestionId, "", "Kept answer", 1], ["uuid", "uuid", "text", "text", "bigint"]);
    const cleared = await rpc(db, STUDENT, "student_learning_set_theory_selection", [started.data.attemptId, optional.attemptQuestionId, false], ["uuid", "uuid", "boolean"]);
    const reopened = await rpc(db, STUDENT, "student_start_past_paper", [PAPER, "46000000-0000-4000-8000-000000000092"], ["uuid", "uuid"]);
    const kept = reopened.ok ? reopened.data.questions.find((item) => item.attemptQuestionId === optional.attemptQuestionId) : null;
    check(
      "deselecting an optional question keeps the typed answer",
      typed.ok && cleared.ok && kept?.included === false && kept?.responses?.[""]?.text === "Kept answer",
      typed.error || cleared.error || JSON.stringify(kept),
    );
    const early = await rpc(db, STUDENT, "student_learning_submit", [started.data.attemptId], ["uuid"]);
    await rpc(db, STUDENT, "student_learning_set_theory_selection", [started.data.attemptId, optional.attemptQuestionId, true], ["uuid", "uuid", "boolean"]);
    const submitted = early.ok ? early : await rpc(db, STUDENT, "student_learning_submit", [started.data.attemptId], ["uuid"]);
    check("submission follows the frozen selection and creates no score", !early.ok && early.error.includes("THEORY_SELECTION_INCOMPLETE") && submitted.ok && submitted.data.percentage == null && submitted.data.objectiveScore == null && submitted.data.status === "submitted", early.error || submitted.error || JSON.stringify(submitted.data));

    const anyPublished = await rpc(db, EDITOR, "admin_publish_exam_paper", [ANY, false], ["uuid", "boolean"]);
    const anyStarted = anyPublished.ok ? await rpc(db, STUDENT, "student_start_past_paper", [ANY, "46000000-0000-4000-8000-000000000093"], ["uuid", "uuid"]) : anyPublished;
    check(
      "answer any 4 tells the student to choose four",
      anyStarted.ok && anyStarted.data.paper.questionSelectionRule === "answer_any" && anyStarted.data.paper.questionSelectionConfig.count === 4 && anyStarted.data.counts.selectionTarget === 4 && anyStarted.data.questions.every((item) => item.included === false),
      anyStarted.error || JSON.stringify(anyStarted.data?.paper),
    );
    await db.query("update public.exam_attempts set started_at = clock_timestamp() - interval '2 seconds', expires_at = clock_timestamp() - interval '1 second' where id = $1", [anyStarted.data.attemptId]);
    const expired = await rpc(db, STUDENT, "student_learning_submit", [anyStarted.data.attemptId], ["uuid"]);
    check("an expired theory attempt still submits with no percentage", expired.ok && expired.data.status === "auto_submitted" && expired.data.percentage == null, expired.error || JSON.stringify(expired.data));

    const one = await rpc(db, EDITOR, "admin_set_exam_paper_question_marks", [ANY, [questions[0]], false, 10, false], ["uuid", "uuid[]", "boolean", "numeric", "boolean"]);
    const silent = await rpc(db, EDITOR, "admin_set_exam_paper_question_marks", [ANY, questions.slice(0, 3), false, 10, false], ["uuid", "uuid[]", "boolean", "numeric", "boolean"]);
    const unchanged = await db.query("select count(*)::integer as marked from public.exam_paper_questions where paper_id = $1 and question_id = any($2::uuid[]) and marks = 10", [ANY, questions.slice(1, 3)]);
    const replaced = await rpc(db, EDITOR, "admin_set_exam_paper_question_marks", [ANY, questions.slice(0, 3), false, 10, true], ["uuid", "uuid[]", "boolean", "numeric", "boolean"]);
    const blank = await db.query("select marks from public.exam_paper_questions where paper_id = $1 and question_id = $2", [ANY, questions[3]]);
    const allMarks = await rpc(db, EDITOR, "admin_set_exam_paper_question_marks", [ANY, [], true, 10, true], ["uuid", "uuid[]", "boolean", "numeric", "boolean"]);
    const marked = await db.query("select count(*)::integer as marked from public.exam_paper_questions where paper_id = $1 and marks = 10", [ANY]);
    check("one question can be set to 10 marks", one.ok && one.data.ok === true, one.error || JSON.stringify(one.data));
    check("existing marks are not overwritten without confirmation", silent.ok && silent.data.needsOverwrite === true && unchanged.rows[0].marked === 0, silent.error || JSON.stringify(silent.data));
    check("confirmed marks update the selected questions and leave a blank question blank", replaced.ok && replaced.data.ok === true && blank.rows[0].marks == null, replaced.error);
    check("all paper questions can be set together", allMarks.ok && allMarks.data.ok === true && marked.rows[0].marked === 10, allMarks.error || JSON.stringify(marked.rows));

    const objectiveSaved = await rpc(db, EDITOR, "admin_save_exam_paper", [JSON.stringify({
      id: OBJECTIVE, subject_id: SUBJECT, year: 2024, paper_number: "1", paper_type: "objective",
      exam_body: "WAEC", examination: "WASSCE", country_code: "GH", duration_minutes: 30, expected_question_count: 1,
    })], ["jsonb"]);
    const objectivePublished = objectiveSaved.ok ? await rpc(db, EDITOR, "admin_publish_exam_paper", [OBJECTIVE, true], ["uuid", "boolean"]) : objectiveSaved;
    const objectiveStarted = objectivePublished.ok ? await rpc(db, STUDENT, "student_start_past_paper", [OBJECTIVE, "46000000-0000-4000-8000-000000000094"], ["uuid", "uuid"]) : objectivePublished;
    const objectiveQuestion = objectiveStarted.ok ? objectiveStarted.data.questions[0] : null;
    const objectiveAnswer = objectiveQuestion ? await rpc(db, STUDENT, "student_learning_save_answer", [objectiveStarted.data.attemptId, objectiveQuestion.attemptQuestionId, OPT_A, 1], ["uuid", "uuid", "uuid", "bigint"]) : objectiveStarted
    const objectiveSubmitted = objectiveAnswer.ok ? await rpc(db, STUDENT, "student_learning_submit", [objectiveStarted.data.attemptId], ["uuid"]) : objectiveAnswer;
    check("objective past papers still score after submission", objectiveSubmitted.ok && objectiveSubmitted.data.percentage === 100, objectiveSubmitted.error || JSON.stringify(objectiveSubmitted.data));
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
