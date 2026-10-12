/**
 * Isolated proof for theory Past Paper delivery.
 * Replays local migrations on disposable Postgres. Synthetic rows only.
 *
 *   node scripts/local-044-theory-delivery-verify/run.mjs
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
const port = 55465;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "45000000-0000-4000-8000-000000000001";
const STUDENT = "45000000-0000-4000-8000-000000000002";
const OTHER = "45000000-0000-4000-8000-000000000003";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const THEORY = "45000000-0000-4000-8000-000000000010";
const DRAFT = "45000000-0000-4000-8000-000000000011";
const OBJECTIVE = "45000000-0000-4000-8000-000000000012";
const Q1 = "45000000-0000-4000-8000-000000000021";
const Q2 = "45000000-0000-4000-8000-000000000022";
const QOBJ = "45000000-0000-4000-8000-000000000023";
const OPT_A = "45000000-0000-4000-8000-000000000031";
const OPT_B = "45000000-0000-4000-8000-000000000032";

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
  await admin.query("create database eps_044 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_044" });
  await db.connect();

  try {
    await replay(db);
    for (const [id, email] of [[EDITOR, "editor044@test"], [STUDENT, "student044@test"], [OTHER, "other044@test"]]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin' where id = $1", [EDITOR]);
    await db.query("update public.profiles set role = 'student', is_active = true, country_code = 'GH' where id = any($1::uuid[])", [[STUDENT, OTHER]]);
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [EDITOR]);
    await db.query("commit");
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       select id, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
       from public.profiles where id = any($1::uuid[])`,
      [[STUDENT, OTHER], PLAN],
    );

    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, status, difficulty)
       values
       ($1, $4, 'theory', 'Discuss five ways by which an individual can promote development.', 'draft', null),
       ($2, $4, 'theory', 'Explain national identity.', 'draft', null),
       ($3, $4, 'objective', 'Which duty belongs to a citizen?', 'draft', null)`,
      [Q1, Q2, QOBJ, SUBJECT],
    );
    await db.query("update public.questions set explanation = 'Citizenship includes lawful duties.', model_answer = null where id = $1", [QOBJ]);
    await db.query("update public.questions set model_answer = 'SECRET_MODEL_XYZ' where id = $1", [Q1]);
    await db.query(
      `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order)
       values ($1, $3, 'A', 'Obey the law', true, 1), ($2, $3, 'B', 'Ignore the law', false, 2)`,
      [OPT_A, OPT_B, QOBJ],
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
       values ($1, null, 'a', 'a', 'Explain these features.', 1, null)`,
      [Q2],
    );
    const parent = (await db.query("select id from public.theory_question_parts where question_id = $1 and stable_key = 'a'", [Q2])).rows[0].id;
    await db.query(
      `insert into public.theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
       values
       ($1, $2, 'a/i', 'i', 'State one feature of national identity.', 1, 2),
       ($1, $2, 'a/ii', 'ii', 'Give one example.', 2, 2),
       ($1, null, 'b', 'b', 'State two duties of a citizen.', 2, null)`,
      [Q2, parent],
    );
    const leaf = (await db.query("select id from public.theory_question_parts where stable_key = 'a/i' and question_id = $1", [Q2])).rows[0].id;
    await db.query(
      `insert into public.theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content)
       values ($1, $2, 'a/i', '{"blocks":[{"text":"SECRET_SUGGESTION_XYZ"}]}'::jsonb, '{"blocks":[{"text":"SECRET_SUGGESTION_XYZ"}]}'::jsonb)`,
      [Q2, leaf],
    );
    await db.query("commit");
    await db.query(
      `insert into public.theory_marking_points (question_id, point_text, marks, display_order)
       values ($1, 'SECRET_RUBRIC_XYZ', 1, 1)`,
      [Q1],
    );

    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
         duration_minutes, expected_question_count, status, created_by, updated_by
       ) values
       ($1, $4, 'Theory paper', 'WAEC', 'WASSCE', 2022, '2', 'theory', 'GH', 90, 2, 'draft', $5, $5),
       ($2, $4, 'Draft theory', 'WAEC', 'WASSCE', 2021, '2', 'theory', 'GH', 90, 1, 'draft', $5, $5),
       ($3, $4, 'Objective paper', 'WAEC', 'WASSCE', 2024, '1', 'objective', 'GH', 30, 1, 'draft', $5, $5)`,
      [THEORY, DRAFT, OBJECTIVE, SUBJECT, EDITOR],
    );
    await db.query(
      `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
       values
       ($1, $3, 1, 1, 10, $5),
       ($1, $4, 2, 2, null, $5),
       ($2, $6, 1, 1, 1, $5)`,
      [THEORY, OBJECTIVE, Q1, Q2, EDITOR, QOBJ],
    );

    const blocked = await rpc(db, EDITOR, "admin_exam_paper_publication_check", [THEORY], ["uuid"]);
    const missing = blocked.ok ? blocked.data.missingDetails : [];
    check(
      "theory publication stays blocked until the selection rule is explicit",
      blocked.ok && blocked.data.publishable === false && missing.includes("question_selection_rule"),
      blocked.error || JSON.stringify(missing),
    );

    const saved = await rpc(db, EDITOR, "admin_save_exam_paper", [JSON.stringify({
      id: THEORY,
      subject_id: SUBJECT,
      year: 2022,
      paper_number: "2",
      paper_type: "theory",
      exam_body: "WAEC",
      examination: "WASSCE",
      country_code: "GH",
      duration_minutes: 90,
      expected_question_count: 2,
      question_selection_rule: "answer_all",
    })], ["jsonb"]);
    const ready = saved.ok ? await rpc(db, EDITOR, "admin_exam_paper_publication_check", [THEORY], ["uuid"]) : saved;
    check(
      "a theory paper with duration, expected count, answer-all and usable prompts is publishable without a model answer",
      ready.ok && ready.data.publishable === true && ready.data.problems.length === 0,
      ready.error || JSON.stringify(ready.data),
    );

    const published = ready.ok ? await rpc(db, EDITOR, "admin_publish_exam_paper", [THEORY, false], ["uuid", "boolean"]) : ready;
    check("authorised publish promotes the theory paper", published.ok && published.data.ok === true, published.error || JSON.stringify(published.data));

    const catalogue = await rpc(db, STUDENT, "student_exams_catalogue", []);
    const papers = catalogue.ok ? catalogue.data.papers : [];
    const theoryCard = papers.find((paper) => paper.id === THEORY);
    check(
      "students discover the published theory paper and not the draft",
      catalogue.ok && theoryCard?.paperType === "theory" && theoryCard.startable === true && !papers.some((paper) => paper.id === DRAFT),
      catalogue.error || JSON.stringify(papers.map((paper) => [paper.id, paper.paperType, paper.startable])),
    );

    const started = await rpc(db, STUDENT, "student_start_past_paper", [THEORY, "45000000-0000-4000-8000-000000000041"], ["uuid", "uuid"]);
    const payload = started.ok ? JSON.stringify(started.data) : "";
    const first = started.ok ? started.data.questions[0] : null;
    const second = started.ok ? started.data.questions[1] : null;
    const answerable = second ? second.question.nodes.filter((node) => node.answerable).map((node) => node.key) : [];
    check(
      "starting freezes prompts, parts and explicit marks without private review material",
      started.ok
        && started.data.paper.durationMinutes === 90
        && started.data.paper.questionSelectionRule === "answer_all"
        && first.question.marks === 10
        && second.question.nodes.some((node) => node.key === "a" && node.answerable === false)
        && answerable.join(",") === "a/i,a/ii,b"
        && !payload.includes("SECRET_MODEL_XYZ")
        && !payload.includes("SECRET_SUGGESTION_XYZ")
        && !payload.includes("SECRET_RUBRIC_XYZ")
        && started.data.percentage == null,
      started.error || payload.slice(0, 400),
    );

    const attemptId = started.ok ? started.data.attemptId : null;
    const q2id = second ? second.attemptQuestionId : null;
    const saveOne = attemptId ? await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, q2id, "a/i", "Shared values.", 1], ["uuid", "uuid", "text", "text", "bigint"]) : started;
    const saveTwo = saveOne.ok ? await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, q2id, "a/i", "Shared values and symbols.", 2], ["uuid", "uuid", "text", "text", "bigint"]) : saveOne;
    const stale = saveTwo.ok ? await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, q2id, "a/i", "older text", 1], ["uuid", "uuid", "text", "text", "bigint"]) : saveTwo;
    const rows = await db.query(
      `select count(*)::int as answers from public.attempt_answers aa
       join public.attempt_questions aq on aq.id = aa.attempt_question_id
       where aq.attempt_id = $1 and aq.id = $2`,
      [attemptId, q2id],
    );
    const reopened = await rpc(db, STUDENT, "student_open_learning_attempt", [attemptId], ["uuid"]);
    check(
      "autosave keeps one response row, ignores a stale revision and survives reopen",
      saveTwo.ok && saveTwo.data.text === "Shared values and symbols."
        && stale.ok && stale.data.ignoredStale === true
        && rows.rows[0].answers === 1
        && reopened.ok
        && reopened.data.questions[1].responses["a/i"].text === "Shared values and symbols.",
      saveTwo.error || stale.error || reopened.error,
    );

    const intruder = await rpc(db, OTHER, "student_open_learning_attempt", [attemptId], ["uuid"]);
    check("another student cannot open the attempt", !intruder.ok && intruder.error.includes("PRACTICE_NOT_FOUND"), intruder.error);

    const submitted = await rpc(db, STUDENT, "student_learning_submit", [attemptId], ["uuid"]);
    check(
      "manual submission freezes an unmarked theory attempt",
      submitted.ok
        && submitted.data.status === "submitted"
        && submitted.data.percentage == null
        && submitted.data.objectiveScore == null
        && submitted.data.counts.answered === 0
        && submitted.data.counts.unanswered === 2
        && submitted.data.review == null
        && !JSON.stringify(submitted.data).includes("SECRET_"),
      submitted.error || JSON.stringify(submitted.data?.counts),
    );
    const after = await rpc(db, STUDENT, "student_learning_save_theory_response", [attemptId, q2id, "a/i", "changed after submit", 3], ["uuid", "uuid", "text", "text", "bigint"]);
    const stored = await db.query("select theory_responses -> 'a/i' ->> 'text' as text from public.attempt_answers aa join public.attempt_questions aq on aq.id = aa.attempt_question_id where aq.id = $1", [q2id]);
    check(
      "submitted theory answers stay unchanged",
      after.ok && after.data.closed === true && stored.rows[0].text === "Shared values and symbols.",
      after.error || stored.rows[0]?.text,
    );

    const secondStart = await rpc(db, STUDENT, "student_start_past_paper", [THEORY, "45000000-0000-4000-8000-000000000042"], ["uuid", "uuid"]);
    if (secondStart.ok) {
      await db.query("update public.exam_attempts set started_at = clock_timestamp() - interval '2 seconds', expires_at = clock_timestamp() - interval '1 second' where id = $1", [secondStart.data.attemptId]);
    }
    const expired = secondStart.ok ? await rpc(db, STUDENT, "student_open_learning_attempt", [secondStart.data.attemptId], ["uuid"]) : secondStart;
    check(
      "timer expiry auto-submits without inventing a score",
      expired.ok && expired.data.status === "auto_submitted" && expired.data.percentage == null && expired.data.objectiveScore == null,
      expired.error || expired.data?.status,
    );

    const objectiveReady = await rpc(db, EDITOR, "admin_publish_exam_paper", [OBJECTIVE, false], ["uuid", "boolean"]);
    const objectiveStart = objectiveReady.ok && objectiveReady.data.ok
      ? await rpc(db, OTHER, "student_start_past_paper", [OBJECTIVE, "45000000-0000-4000-8000-000000000043"], ["uuid", "uuid"])
      : objectiveReady;
    const hidden = objectiveStart.ok ? JSON.stringify(objectiveStart.data) : "";
    const optionId = objectiveStart.ok ? objectiveStart.data.questions[0].question.options[0].id : null;
    const objectiveSave = objectiveStart.ok
      ? await rpc(db, OTHER, "student_learning_save_answer", [objectiveStart.data.attemptId, objectiveStart.data.questions[0].attemptQuestionId, optionId, 1], ["uuid", "uuid", "uuid", "bigint"])
      : objectiveStart;
    const objectiveSubmit = objectiveSave.ok
      ? await rpc(db, OTHER, "student_learning_submit", [objectiveStart.data.attemptId], ["uuid"])
      : objectiveSave;
    check(
      "objective past papers still hide the key until submission and then score the selected option",
      objectiveStart.ok
        && !hidden.includes("Citizenship includes lawful duties")
        && objectiveSubmit.ok
        && Number(objectiveSubmit.data.percentage) === 100
        && objectiveSubmit.data.review?.[0]?.explanation === "Citizenship includes lawful duties.",
      objectiveReady.error || objectiveStart.error || objectiveSave.error || objectiveSubmit.error || JSON.stringify(objectiveSubmit.data?.percentage),
    );

    const failed = results.filter((item) => !item).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await db.end();
    await postgres.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
