/**
 * Isolated verification for migration 022 (simpler Exam Papers).
 * Replays the repository migrations, including 021 and 022, on embedded Postgres.
 * The live Supabase project is never touched.
 *
 *   node scripts/local-022-verify/run.mjs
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
const port = 55455;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const ID = {
  super: "22000000-0000-4000-8000-000000000001",
  editor: "22000000-0000-4000-8000-000000000002",
  student: "22000000-0000-4000-8000-000000000005",
  team: "22000000-0000-4000-8000-000000000004",
  subject: "22000000-0000-4000-8000-000000000010",
  topic: "22000000-0000-4000-8000-000000000020",
  q1: "22000000-0000-4000-8000-000000000101",
  q2: "22000000-0000-4000-8000-000000000102",
  q3: "22000000-0000-4000-8000-000000000103",
  exam: "22000000-0000-4000-8000-000000000201",
  attempt: "22000000-0000-4000-8000-000000000202",
};

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(db, userId, sql, params = [], role = "authenticated") {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    await db.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
    await db.query(`set local role ${role}`);
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, ...out };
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
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await db.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

async function objective(db, id) {
  await db.query(
    `insert into public.questions (id, subject_id, topic_id, question_type, question_text, explanation, status)
     values ($1, $2, $3, 'objective', $4, 'Synthetic explanation.', 'published')`,
    [id, ID.subject, ID.topic, `Synthetic question ${id.slice(-3)}`],
  );
  await db.query(
    `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
     values ($1, 'A', 'Alpha', true, 1), ($1, 'B', 'Beta', false, 2)`,
    [id],
  );
}

async function main() {
  console.log("Target: isolated embedded Postgres; migrations through 022. Live project untouched.");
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
  await admin.query(`create database eps_022 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_022" });
  await db.connect();
  try {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    await replay(db);
    await seed(db);
    await verify(db);
  } finally {
    await db.end().catch(() => {});
    await postgres.stop().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
}

async function seed(db) {
  await db.query(`
    insert into auth.users (id, email) values
      ('${ID.super}', 'super022@example.test'),
      ('${ID.editor}', 'editor022@example.test'),
      ('${ID.student}', 'student022@example.test');
    update public.profiles set role = 'admin' where id in ('${ID.super}', '${ID.editor}');
    insert into public.admin_teams (id, name) values ('${ID.team}', 'Paper Simplify School');
    insert into public.subjects (id, name, slug, is_active) values ('${ID.subject}', 'Simplify Subject', 'simplify-subject-022', true);
    insert into public.topics (id, subject_id, name, slug, is_active) values ('${ID.topic}', '${ID.subject}', 'Governance', 'governance-022', true);
  `);
  const svc = async (sql, params) => {
    const out = await as(db, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
  };
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.super]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [ID.editor, ID.team, ["content.view", "content.edit"], []]);
  await objective(db, ID.q1);
  await objective(db, ID.q2);
  await objective(db, ID.q3);
  await db.query(
    `insert into public.exams (id, subject_id, title, mode) values ($1, $2, 'Historical delivery exam', 'practice')`,
    [ID.exam, ID.subject],
  );
  await db.query(
    `insert into public.exam_attempts (id, student_id, exam_id, subject_id, mode) values ($1, $2, $3, $4, 'practice')`,
    [ID.attempt, ID.student, ID.exam, ID.subject],
  );
}

async function verify(db) {
  const grants = await db.query(
    `select privilege_type from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'exam_papers' and grantee = 'authenticated'`,
  );
  check("authenticated exam paper access stays select-only", grants.rows.length === 1 && grants.rows[0].privilege_type === "SELECT", JSON.stringify(grants.rows));
  const direct = await as(db, ID.editor, `delete from public.exam_papers where subject_id = $1`, [ID.subject]);
  check("direct table deletion is denied", !direct.ok && direct.code === "42501", direct.error);

  const sourced = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({
    subject_id: ID.subject, exam_body: "WAEC", examination: "WASSCE", year: 2022,
    paper_type: "objective", duration_minutes: 50, expected_question_count: 50, country_code: "GH",
  })], ["jsonb"]);
  check("a paper with a known source total can be saved", sourced.ok, sourced.error);
  if (!sourced.ok) return;
  const kept = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({
    id: sourced.data, subject_id: ID.subject, exam_body: "WAEC", examination: "WASSCE",
    year: 2022, paper_type: "objective", duration_minutes: 50,
  })], ["jsonb"]);
  const stored = (await db.query(`select title, expected_question_count, country_code from public.exam_papers where id = $1`, [sourced.data])).rows[0];
  check("an ordinary save preserves the known source total and title", kept.ok && stored.expected_question_count === 50 && stored.title === null, JSON.stringify(stored));

  const added = await rpc(db, ID.editor, "admin_add_exam_paper_questions", [sourced.data, [ID.q1, ID.q2]], ["uuid", "uuid[]"]);
  check("several questions are added together", added.ok && added.data === 2, JSON.stringify(added));
  const orders = (await db.query(
    `select question_id, source_number, display_order from public.exam_paper_questions where paper_id = $1 order by display_order`,
    [sourced.data],
  )).rows;
  check("display order is assigned and original numbers stay empty", orders.map((row) => row.display_order).join() === "1,2" && orders.every((row) => row.source_number === null));
  const moved = await rpc(db, ID.editor, "admin_move_exam_paper_question", [sourced.data, orders[0].question_id, "down"], ["uuid", "uuid", "text"]);
  const afterMove = (await db.query(
    `select question_id from public.exam_paper_questions where paper_id = $1 order by display_order`,
    [sourced.data],
  )).rows.map((row) => row.question_id);
  check("moving two questions swaps their order atomically", moved.ok && afterMove[0] === orders[1].question_id && afterMove[1] === orders[0].question_id, afterMove.join());

  const mismatch = await rpc(db, ID.super, "admin_set_exam_paper_status", [sourced.data, "published", true], ["uuid", "public.question_status", "boolean"]);
  check("a known source total is not replaced by the current question count", !mismatch.ok && mismatch.error.includes("question_count_mismatch"), mismatch.error);
  const stillFifty = (await db.query(`select expected_question_count from public.exam_papers where id = $1`, [sourced.data])).rows[0].expected_question_count;
  check("the failed publication leaves the source total at 50", stillFifty === 50);

  const manual = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({
    subject_id: ID.subject, exam_body: "WAEC", examination: "WASSCE", year: 2023, paper_type: "objective", duration_minutes: 45,
  })], ["jsonb"]);
  check("a paper without optional country or source total can be saved", manual.ok, manual.error);
  if (!manual.ok) return;
  await rpc(db, ID.editor, "admin_add_exam_paper_questions", [manual.data, [ID.q3]], ["uuid", "uuid[]"]);
  const unconfirmed = await rpc(db, ID.super, "admin_set_exam_paper_status", [manual.data, "published", false], ["uuid", "public.question_status", "boolean"]);
  check("publishing without a source total asks for confirmation", !unconfirmed.ok && unconfirmed.error.includes("confirm_questions"), unconfirmed.error);
  const confirmed = await rpc(db, ID.super, "admin_set_exam_paper_status", [manual.data, "published", true], ["uuid", "public.question_status", "boolean"]);
  check("confirmation publishes a paper that has no known source total", confirmed.ok, confirmed.error);
  const liveDelete = await rpc(db, ID.super, "admin_delete_exam_paper", [manual.data], ["uuid"]);
  check("a published paper must be withdrawn before deletion", !liveDelete.ok && liveDelete.error.includes("PAPER_WITHDRAW_FIRST"), liveDelete.error);
  const withdrawn = await rpc(db, ID.super, "admin_set_exam_paper_status", [manual.data, "draft"], ["uuid", "public.question_status"]);
  check("a published paper can be withdrawn", withdrawn.ok, withdrawn.error);
  const editorDeleteHistory = await rpc(db, ID.editor, "admin_delete_exam_paper", [manual.data], ["uuid"]);
  check("publication history requires content.publish before deletion", !editorDeleteHistory.ok && editorDeleteHistory.code === "42501", editorDeleteHistory.error);

  await db.query(`create table public.exam_paper_hold (paper_id uuid not null references public.exam_papers(id))`);
  await db.query(`insert into public.exam_paper_hold (paper_id) values ($1)`, [manual.data]);
  const referenced = await rpc(db, ID.super, "admin_delete_exam_paper", [manual.data], ["uuid"]);
  check("a referenced paper is kept", !referenced.ok && referenced.error.includes("PAPER_REFERENCED"), referenced.error);
  await db.query(`drop table public.exam_paper_hold`);

  const questionsBefore = (await db.query(`select count(*)::int n from public.questions`)).rows[0].n;
  const attemptsBefore = (await db.query(`select count(*)::int n from public.exam_attempts`)).rows[0].n;
  const deleted = await rpc(db, ID.super, "admin_delete_exam_paper", [manual.data], ["uuid"]);
  const questionsAfter = (await db.query(`select count(*)::int n from public.questions`)).rows[0].n;
  const attemptsAfter = (await db.query(`select count(*)::int n from public.exam_attempts where id = $1`, [ID.attempt])).rows[0].n;
  const audit = (await db.query(
    `select metadata from public.admin_audit_logs where action = 'delete_exam_paper' and entity_id = $1`,
    [manual.data],
  )).rows[0];
  check(
    "deleting a withdrawn draft keeps questions, attempts and an identifying audit row",
    deleted.ok && questionsAfter === questionsBefore && attemptsAfter === 1 && attemptsBefore === 1 && audit.metadata.year === 2023 && Array.isArray(audit.metadata.questionIds),
    JSON.stringify(audit?.metadata ?? deleted),
  );

  const fresh = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({ subject_id: ID.subject, exam_body: "WAEC", examination: "WASSCE" })], ["jsonb"]);
  const freshDelete = await rpc(db, ID.editor, "admin_delete_exam_paper", [fresh.data], ["uuid"]);
  check("content.edit can delete an unused draft that was never published", fresh.ok && freshDelete.ok, freshDelete.error);
  const removed = await rpc(db, ID.editor, "admin_remove_exam_paper_question", [sourced.data, orders[1].question_id], ["uuid", "uuid"]);
  const remaining = (await db.query(`select display_order, question_id from public.exam_paper_questions where paper_id = $1`, [sourced.data])).rows;
  const bank = (await db.query(`select count(*)::int n from public.questions where id = $1`, [orders[1].question_id])).rows[0].n;
  check("removing a question compacts order and leaves the bank question", removed.ok && remaining.length === 1 && remaining[0].display_order === 1 && bank === 1, JSON.stringify(remaining));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  if (process.exitCode) setTimeout(() => process.exit(process.exitCode), 20);
});
