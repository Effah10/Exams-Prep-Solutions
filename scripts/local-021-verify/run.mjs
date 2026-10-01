/**
 * Isolated verification for migration 021 (Admin Exam Papers).
 * Replays 001-020, applies 021, and exercises permissions, membership, readiness, status,
 * publication history, audit and non-destructive withdrawal/archive behavior.
 * The live Supabase project is never touched.
 *
 *   node scripts/local-021-verify/run.mjs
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
const port = 55454;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const ID = {
  super: "21000000-0000-4000-8000-000000000001",
  editor: "21000000-0000-4000-8000-000000000002",
  viewer: "21000000-0000-4000-8000-000000000003",
  student: "21000000-0000-4000-8000-000000000005",
  team: "21000000-0000-4000-8000-000000000004",
  subject: "21000000-0000-4000-8000-000000000010",
  otherSubject: "21000000-0000-4000-8000-000000000011",
  topic: "21000000-0000-4000-8000-000000000020",
  inactiveTopic: "21000000-0000-4000-8000-000000000021",
  objective1: "21000000-0000-4000-8000-000000000101",
  objective2: "21000000-0000-4000-8000-000000000102",
  objectiveDraft: "21000000-0000-4000-8000-000000000103",
  objectiveInactive: "21000000-0000-4000-8000-000000000104",
  otherQuestion: "21000000-0000-4000-8000-000000000105",
  theory: "21000000-0000-4000-8000-000000000106",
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
  const placeholders = args.map((_, i) => `$${i + 1}${casts[i] ? `::${casts[i]}` : ""}`).join(", ");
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

async function objective(db, id, subject, topic, status = "published") {
  await db.query(
    `insert into public.questions
       (id, subject_id, topic_id, question_type, question_text, explanation, status)
     values ($1, $2, $3, 'objective', $4, $5, $6)`,
    [id, subject, topic, `Synthetic question ${id.slice(-3)}`, "Synthetic explanation.", status],
  );
  await db.query(
    `insert into public.question_options
       (question_id, option_label, option_text, is_correct, display_order)
     values ($1, 'A', 'Alpha', true, 1), ($1, 'B', 'Beta', false, 2)`,
    [id],
  );
}

function paper(overrides = {}) {
  return {
    subject_id: ID.subject,
    title: "Synthetic WASSCE paper",
    exam_body: "WAEC",
    examination: "WASSCE",
    year: 2022,
    paper_number: "1",
    paper_type: "objective",
    session: null,
    country_code: "GH",
    duration_minutes: 60,
    instructions: "Answer all questions.",
    expected_question_count: 2,
    ...overrides,
  };
}

async function main() {
  console.log("Target: isolated embedded Postgres; repository migrations including 021 and later. Live project untouched.");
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
  await admin.query(`create database eps_021 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();

  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_021" });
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
      ('${ID.super}', 'super021@example.test'),
      ('${ID.editor}', 'editor021@example.test'),
      ('${ID.viewer}', 'viewer021@example.test'),
      ('${ID.student}', 'student021@example.test');
    update public.profiles set role = 'admin' where id in ('${ID.super}', '${ID.editor}', '${ID.viewer}');
    insert into public.admin_teams (id, name) values ('${ID.team}', 'Paper Verify School');
    insert into public.subjects (id, name, slug, is_active) values
      ('${ID.subject}', 'Paper Subject', 'paper-subject', true),
      ('${ID.otherSubject}', 'Other Paper Subject', 'other-paper-subject', true);
    insert into public.topics (id, subject_id, name, slug, is_active) values
      ('${ID.topic}', '${ID.subject}', 'Active topic', 'active-topic', true),
      ('${ID.inactiveTopic}', '${ID.subject}', 'Inactive topic', 'inactive-topic', false);
  `);
  const svc = async (sql, params) => {
    const out = await as(db, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
  };
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.super]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [ID.editor, ID.team, ["content.view", "content.edit"], []]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [ID.viewer, ID.team, ["content.view"], []]);

  await objective(db, ID.objective1, ID.subject, ID.topic);
  await objective(db, ID.objective2, ID.subject, null);
  await objective(db, ID.objectiveDraft, ID.subject, ID.topic, "draft");
  await objective(db, ID.objectiveInactive, ID.subject, ID.inactiveTopic);
  await objective(db, ID.otherQuestion, ID.otherSubject, null);
  await db.query(
    `insert into public.questions
       (id, subject_id, topic_id, question_type, question_text, model_answer, status)
     values ($1, $2, null, 'theory', 'Synthetic theory question', 'Synthetic model answer', 'published')`,
    [ID.theory, ID.subject],
  );
  await db.query(
    `insert into public.theory_marking_points (question_id, point_text, marks, display_order)
     values ($1, 'Synthetic point', 2, 1)`,
    [ID.theory],
  );
}

async function verify(db) {
  const direct = await as(db, ID.editor, `insert into public.exam_papers (subject_id) values ($1)`, [ID.subject]);
  check("authenticated admins cannot bypass audited write functions", !direct.ok && direct.code === "42501", direct.error);
  const anon = await as(db, null, `select public.admin_save_exam_paper($1::jsonb)`, [JSON.stringify(paper())], "anon");
  check("anon cannot execute paper functions", !anon.ok && anon.code === "42501", anon.error);
  const viewerCreate = await rpc(db, ID.viewer, "admin_save_exam_paper", [JSON.stringify(paper())], ["jsonb"]);
  check("content.view cannot create a paper", !viewerCreate.ok && viewerCreate.code === "42501", viewerCreate.error);
  const incomplete1 = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({ subject_id: ID.subject, title: "Incomplete draft A" })], ["jsonb"]);
  const incomplete2 = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify({ subject_id: ID.subject, title: "Incomplete draft B" })], ["jsonb"]);
  check("multiple incomplete drafts can be saved before identity is known", incomplete1.ok && incomplete2.ok);

  const created = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify(paper())], ["jsonb"]);
  check("content.edit creates an incomplete draft through the audited RPC", created.ok, created.error);
  if (!created.ok) return;
  const paperId = created.data;
  const saved = (await db.query(`select * from public.exam_papers where id = $1`, [paperId])).rows[0];
  check("new paper starts draft with known empty publication history", saved.status === "draft" && saved.publication_history_known && saved.first_published_at === null);
  const studentPaperRead = await as(db, ID.student, `select id from public.exam_papers where id = $1`, [paperId]);
  check("students cannot read admin paper rows", studentPaperRead.ok && studentPaperRead.rowCount === 0, studentPaperRead.error);
  const studentReady = await rpc(db, ID.student, "admin_exam_paper_readiness", [paperId], ["uuid"]);
  check("students cannot call admin paper readiness", !studentReady.ok && studentReady.code === "42501", studentReady.error);

  const duplicate = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify(paper())], ["jsonb"]);
  check("paper identity rejects a duplicate including an unspecified session", !duplicate.ok && duplicate.code === "23505", duplicate.error);

  const add = (user, question, n, order = n) =>
    rpc(
      db,
      user,
      "admin_save_exam_paper_question",
      [JSON.stringify({ paper_id: paperId, question_id: question, source_number: n, display_order: order })],
      ["jsonb"],
    );
  check("first master question is linked without copying it", (await add(ID.editor, ID.objective1, 1)).ok);
  check("topicless master question is linked without copying it", (await add(ID.editor, ID.objective2, 2)).ok);
  check("cross-subject membership is rejected", !(await add(ID.editor, ID.otherQuestion, 3)).ok);
  check("incompatible question type is rejected", !(await add(ID.editor, ID.theory, 3)).ok);
  check("duplicate source number is rejected", !(await add(ID.editor, ID.objectiveDraft, 2, 3)).ok);
  check("duplicate display order is rejected", !(await add(ID.editor, ID.objectiveDraft, 3, 2)).ok);

  const ready = await rpc(db, ID.viewer, "admin_exam_paper_readiness", [paperId], ["uuid"]);
  check("content.view can read a complete paper's live readiness", ready.ok && ready.data.ready === true, JSON.stringify(ready.data ?? ready.error));
  const editorPublish = await rpc(db, ID.editor, "admin_set_exam_paper_status", [paperId, "published"], ["uuid", "public.question_status"]);
  check("content.edit without content.publish cannot publish", !editorPublish.ok && editorPublish.code === "42501", editorPublish.error);
  const published = await rpc(db, ID.super, "admin_set_exam_paper_status", [paperId, "published"], ["uuid", "public.question_status"]);
  check("publisher publishes a ready paper", published.ok, published.error);
  const dates1 = (await db.query(`select first_published_at, last_published_at from public.exam_papers where id = $1`, [paperId])).rows[0];
  check("first publication sets both database-controlled dates", dates1.first_published_at && dates1.last_published_at);

  await db.query(`update public.questions set status = 'draft' where id = $1`, [ID.objective2]);
  const broken = await rpc(db, ID.viewer, "admin_exam_paper_readiness", [paperId], ["uuid"]);
  check("published paper becomes unavailable when linked content becomes ineligible", broken.ok && broken.data.ready === false && broken.data.issues.includes("ineligible_questions"));
  check("question publication is independent; paper publication did not change it", (await db.query(`select status from public.questions where id = $1`, [ID.objective1])).rows[0].status === "published");

  const withdrawn = await rpc(db, ID.super, "admin_set_exam_paper_status", [paperId, "draft"], ["uuid", "public.question_status"]);
  check("publisher can withdraw without deleting membership or questions", withdrawn.ok);
  const counts = (await db.query(
    `select
       (select count(*) from public.exam_paper_questions where paper_id = $1)::int as members,
       (select count(*) from public.questions where id in ($2, $3))::int as questions`,
    [paperId, ID.objective1, ID.objective2],
  )).rows[0];
  check("withdrawal preserves master questions and membership", counts.members === 2 && counts.questions === 2);

  await db.query(`update public.questions set status = 'published' where id = $1`, [ID.objective2]);
  const republished = await rpc(db, ID.super, "admin_set_exam_paper_status", [paperId, "published"], ["uuid", "public.question_status"]);
  check("paper can be republished after readiness is restored", republished.ok);
  const datesAfterRepublish = (await db.query(`select first_published_at, last_published_at from public.exam_papers where id = $1`, [paperId])).rows[0];
  const liveEdit = await rpc(db, ID.super, "admin_save_exam_paper", [JSON.stringify(paper({ id: paperId, title: "Edited live title" }))], ["jsonb"]);
  const dates2 = (await db.query(`select first_published_at, last_published_at from public.exam_papers where id = $1`, [paperId])).rows[0];
  check(
    "live metadata edits do not look like a new publication",
    liveEdit.ok &&
      +dates2.last_published_at === +datesAfterRepublish.last_published_at &&
      +dates2.first_published_at === +dates1.first_published_at,
  );

  const archived = await rpc(db, ID.super, "admin_set_exam_paper_status", [paperId, "archived"], ["uuid", "public.question_status"]);
  check("archive keeps the paper and master questions", archived.ok && (await db.query(`select count(*)::int n from public.questions where id in ($1,$2)`, [ID.objective1, ID.objective2])).rows[0].n === 2);
  const archivedEdit = await rpc(db, ID.editor, "admin_save_exam_paper", [JSON.stringify(paper({ id: paperId, title: "Should not save" }))], ["jsonb"]);
  check("archived paper details stay read-only until restore", !archivedEdit.ok && archivedEdit.code === "55000", archivedEdit.error);
  const archivedMemberEdit = await add(ID.editor, ID.objective1, 1);
  check("archived paper membership stays read-only until restore", !archivedMemberEdit.ok && archivedMemberEdit.code === "55000", archivedMemberEdit.error);
  const restored = await rpc(db, ID.editor, "admin_set_exam_paper_status", [paperId, "draft"], ["uuid", "public.question_status"]);
  check("content.edit can restore an archived paper to draft", restored.ok);

  const audit = (await db.query(
    `select action from public.admin_audit_logs where entity_id = $1 order by created_at, action`,
    [paperId],
  )).rows.map((row) => row.action);
  check(
    "create, membership, publish, withdraw, update, archive and restore are audited",
    ["create_exam_paper", "add_exam_paper_question", "publish_exam_paper", "withdraw_exam_paper", "update_exam_paper", "archive_exam_paper", "restore_exam_paper"]
      .every((action) => audit.includes(action)),
    audit.join(", "),
  );

  const noAnswerLeak = JSON.stringify(
    (await as(db, ID.viewer, `select epq.*, q.question_text, q.status from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id where epq.paper_id = $1`, [paperId])).rows,
  );
  check("paper membership reads contain no answer keys", !/is_correct|correct_option|explanation|model_answer/i.test(noAnswerLeak));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
