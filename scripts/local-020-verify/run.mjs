/**
 * Isolated verification for migration 020 (optional topics, difficulty review, publication timestamps).
 * Replays every repository migration before 020 into a disposable embedded Postgres, seeds existing
 * questions and a practice attempt already in progress, applies 020 on top, then checks the rules.
 * The live Supabase project is never touched.
 *
 *   node scripts/local-020-verify/run.mjs
 *
 * Reuses the dependencies installed for scripts/local-016-ticket-reads-verify.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55453;
const TARGET = "_020_";

const pg = createRequire(path.join(depsDir, "package.json"))("pg");

const ID = {
  studentA: "a1111111-1111-4111-8111-111111111111",
  studentB: "b2222222-2222-4222-8222-222222222222",
  superAdmin: "10000000-0000-4000-8000-000000000001",
  editor: "10000000-0000-4000-8000-000000000002",
  viewer: "10000000-0000-4000-8000-000000000003",
  team: "60000000-0000-4000-8000-00000000000a",
  maths: "22222222-2222-4222-8222-222222222222",
  trialPlan: "55555555-5555-4555-8555-555555555555",
  algebra: "70000000-0000-4000-8000-000000000001",
  geometry: "70000000-0000-4000-8000-000000000002",
  physics: "70000000-0000-4000-8000-0000000000f1",
  physicsTopic: "70000000-0000-4000-8000-0000000000f2",
  biology: "70000000-0000-4000-8000-0000000000b1",
  cells: "70000000-0000-4000-8000-0000000000b2",
  oldTopic: "70000000-0000-4000-8000-0000000000b3",
};
const q = (n) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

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
    const { rows, rowCount } = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows, rowCount };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

const rpc = async (client, userId, fn, args, role) => {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const out = await as(client, userId, `select public.${fn}(${placeholders}) as r`, args, role);
  return out.ok ? { ok: true, data: out.rows[0].r } : out;
};

const row = async (db, id) => (await db.query(`select * from public.questions where id = $1`, [id])).rows[0];

function objectivePayload({ id = null, subject = ID.maths, topic, text, status = "draft", difficulty, reviewed, correct = 0 }) {
  const payload = {
    id,
    subject_id: subject,
    question_type: "objective",
    question_text: text,
    year: null,
    source: null,
    explanation: `Explanation for ${text}`,
    model_answer: null,
    status,
    options: ["A", "B", "C", "D"].map((letter, i) => ({ option_text: `${text} option ${letter}`, is_correct: i === correct, display_order: i + 1 })),
  };
  if (topic !== undefined) payload.topic_id = topic;
  if (difficulty !== undefined) payload.difficulty = difficulty;
  if (reviewed !== undefined) payload.difficulty_reviewed = reviewed;
  return payload;
}

const save = (db, userId, payload) => rpc(db, userId, "admin_save_question", [JSON.stringify(payload)]);

async function replay(client, { include020 }) {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const target = files.findIndex((f) => f.includes(TARGET));
  if (target < 0) throw new Error("migration 020 not found");
  const storageStub = path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql");
  const chosen = include020 ? [files[target]] : files.slice(0, target);
  for (const file of chosen) {
    if (file.includes("_013_")) await client.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
  return chosen.map((file) => file.slice(15, 18));
}

async function insertObjective(db, n, { subject, topic, status, correct = ["A"], difficulty }) {
  await db.query(
    `insert into public.questions (id, subject_id, topic_id, question_type, question_text, explanation, status, version${difficulty ? ", difficulty" : ""})
     values ($1, $2, $3, 'objective', $4, $5, $6, 1${difficulty ? ", $7" : ""})`,
    [q(n), subject, topic, `VERIFY-Q${n}`, `EXPLAIN-Q${n}-SECRET`, status, ...(difficulty ? [difficulty] : [])],
  );
  for (const [i, letter] of ["A", "B", "C", "D"].entries()) {
    await db.query(
      `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order) values ($1, $2, $3, $4, $5)`,
      [q(n), letter, `Option ${letter} of Q${n}`, correct.includes(letter), i],
    );
  }
}

async function seedBefore020(db) {
  await db.query(`
    insert into auth.users (id, email) values
      ('${ID.studentA}', 'student-a@example.test'),
      ('${ID.studentB}', 'student-b@example.test'),
      ('${ID.superAdmin}', 'super@tabtech.test'),
      ('${ID.editor}', 'editor@school.test'),
      ('${ID.viewer}', 'viewer@school.test');
    update public.profiles set role = 'student', is_active = true, country_code = 'GH' where id in ('${ID.studentA}', '${ID.studentB}');
    update public.profiles set role = 'admin' where id in ('${ID.superAdmin}', '${ID.editor}', '${ID.viewer}');
    insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
    select id, '${ID.trialPlan}', 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
    from public.profiles where id in ('${ID.studentA}', '${ID.studentB}');

    insert into public.admin_teams (id, name) values ('${ID.team}', 'Verify School');
    insert into public.topics (id, subject_id, name, slug, is_active) values
      ('${ID.algebra}', '${ID.maths}', 'Algebra (verify)', 'algebra-verify', true),
      ('${ID.geometry}', '${ID.maths}', 'Geometry (verify)', 'geometry-verify', false);
    insert into public.subjects (id, name, slug, is_core, is_active) values ('${ID.physics}', 'Physics (verify)', 'physics-verify', false, false);
    insert into public.topics (id, subject_id, name, slug, is_active) values ('${ID.physicsTopic}', '${ID.physics}', 'Motion (verify)', 'motion-verify', true);
  `);

  const svc = async (sql, params) => {
    const out = await as(db, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
  };
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.superAdmin]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [ID.editor, ID.team, ["content.view", "content.edit"], []]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [ID.viewer, ID.team, ["content.view"], []]);

  // Existing bank before 020. Difficulty defaults to 'medium' unless given.
  for (let n = 1; n <= 5; n += 1) await insertObjective(db, n, { subject: ID.maths, topic: ID.algebra, status: "published" });
  await insertObjective(db, 6, { subject: ID.maths, topic: ID.algebra, status: "published", difficulty: "easy" });
  await insertObjective(db, 7, { subject: ID.maths, topic: ID.algebra, status: "draft", difficulty: "hard" });
  await insertObjective(db, 8, { subject: ID.maths, topic: ID.geometry, status: "published" });
  await insertObjective(db, 9, { subject: ID.maths, topic: ID.algebra, status: "archived" });
  await insertObjective(db, 10, { subject: ID.maths, topic: ID.algebra, status: "draft" });
  await insertObjective(db, 11, { subject: ID.maths, topic: ID.algebra, status: "draft" });
}

const LEGACY_COLUMNS = "id, subject_id, topic_id, question_type, question_text, difficulty, status, version, explanation, created_at, updated_at";
const legacyChecksum = async (db) =>
  (await db.query(`select md5(string_agg(t::text, '|' order by t.id)) as h from (select ${LEGACY_COLUMNS} from public.questions) t`)).rows[0].h;
const snapshotChecksum = async (db, attemptId) =>
  (
    await db.query(
      `select md5(string_agg(aq.question_snapshot::text || k.answer_key_snapshot::text, '|' order by aq.display_order)) as h
       from public.attempt_questions aq join public.attempt_answer_keys k on k.attempt_question_id = aq.id where aq.attempt_id = $1`,
      [attemptId],
    )
  ).rows[0].h;

async function main() {
  console.log("Target: isolated embedded Postgres; migrations before 020, existing data, then 020. Live project untouched.");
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
  await admin.query(`create database eps_020 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();

  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_020" });
  await db.connect();
  try {
    await db.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    const before = await replay(db, { include020: false });
    console.log(`Applied before 020: ${before.join(", ")}`);
    await seedBefore020(db);
    await verify(db);
  } finally {
    await db.end().catch(() => {});
    await postgres.stop().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) process.exitCode = 1;
}

async function verify(db) {
  const rid = () => crypto.randomUUID();

  // ---------------------------------------------------------------- Before 020: an attempt in progress
  const legacyStart = await rpc(db, ID.studentA, "student_start_objective_practice", [ID.maths, null, 3, rid()]);
  if (!legacyStart.ok) throw new Error(`pre-020 start failed: ${legacyStart.error}`);
  const legacyAttempt = legacyStart.data.attemptId;
  const firstItem = legacyStart.data.questions[0];
  const firstKey = (await db.query(`select answer_key_snapshot from public.attempt_answer_keys where attempt_question_id = $1`, [firstItem.attemptQuestionId])).rows[0].answer_key_snapshot;
  const firstCheck = await rpc(db, ID.studentA, "student_check_objective_answer", [legacyAttempt, firstItem.attemptQuestionId, firstKey.correctOptionId]);
  if (!firstCheck.ok) throw new Error(`pre-020 check failed: ${firstCheck.error}`);
  const questionsBefore = await legacyChecksum(db);
  const snapshotsBefore = await snapshotChecksum(db, legacyAttempt);
  const availabilityBefore = (await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, null])).data.availableCount;

  // ---------------------------------------------------------------- Apply 020
  const applied = await replay(db, { include020: true }).then(
    (list) => ({ ok: true, list }),
    (error) => ({ ok: false, error: error.message }),
  );
  assert("migration 020 applies on top of existing data and attempts", applied.ok, applied.error);
  if (!applied.ok) return;

  // ---------------------------------------------------------------- Existing data is untouched
  assert("existing questions are unchanged (subject, topic, text, difficulty, status, version, timestamps)", (await legacyChecksum(db)) === questionsBefore);
  const legacyRows = (await db.query(`select id, difficulty, difficulty_reviewed_at, difficulty_reviewed_by, first_published_at, last_published_at, publication_history_known from public.questions order by id`)).rows;
  assert(
    "existing difficulty values are kept (medium default, easy and hard)",
    legacyRows.filter((r) => r.difficulty === "medium").length === 9 && legacyRows.find((r) => r.id === q(6)).difficulty === "easy" && legacyRows.find((r) => r.id === q(7)).difficulty === "hard",
  );
  assert("existing classifications are all unreviewed", legacyRows.every((r) => r.difficulty_reviewed_at === null && r.difficulty_reviewed_by === null));
  assert(
    "existing questions have unknown publication history and no invented dates",
    legacyRows.every((r) => r.publication_history_known === false && r.first_published_at === null && r.last_published_at === null),
  );
  const columnInfo = (await db.query(`select column_name, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'questions' and column_name in ('topic_id', 'difficulty', 'publication_history_known')`)).rows;
  const col = (name) => columnInfo.find((c) => c.column_name === name);
  assert("topic_id and difficulty are nullable; difficulty has no default", col("topic_id").is_nullable === "YES" && col("difficulty").is_nullable === "YES" && col("difficulty").column_default === null);
  assert("new rows default to known publication history", col("publication_history_known").column_default === "true");

  assert("existing attempt snapshots and answer keys are byte-identical", (await snapshotChecksum(db, legacyAttempt)) === snapshotsBefore);
  const resumed = await rpc(db, ID.studentA, "student_get_objective_practice", [legacyAttempt]);
  assert(
    "existing attempt resumes with its checked answer and no spurious content-changed flags",
    resumed.ok && resumed.data.questions.length === 3 && resumed.data.questions.filter((i) => i.feedback).length === 1 && resumed.data.questions.every((i) => !i.contentChanged),
    resumed.error,
  );
  const lockedSave = await rpc(db, ID.studentA, "student_save_objective_answer", [legacyAttempt, firstItem.attemptQuestionId, firstKey.correctOptionId, 99]);
  assert("checked answers in the existing attempt stay locked", !lockedSave.ok && lockedSave.error.includes("PRACTICE_ANSWER_LOCKED"), lockedSave.error);
  const second = resumed.data.questions[1];
  const secondCheck = await rpc(db, ID.studentA, "student_check_objective_answer", [legacyAttempt, second.attemptQuestionId, second.question.options[0].id]);
  assert("existing attempt can still check answers against its frozen key", secondCheck.ok && typeof secondCheck.data.feedback.isCorrect === "boolean", secondCheck.error);
  const legacySubmit = await rpc(db, ID.studentA, "student_submit_objective_practice", [legacyAttempt]);
  assert(
    "existing attempt submits with consistent totals",
    legacySubmit.ok && legacySubmit.data.counts.correct + legacySubmit.data.counts.incorrect + legacySubmit.data.counts.unanswered === 3 && legacySubmit.data.counts.unanswered === 1,
    legacySubmit.error ?? JSON.stringify(legacySubmit.data?.counts),
  );
  const mathsAfter = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, null]);
  const algebraAfter = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, ID.algebra]);
  assert("eligibility of existing questions is unchanged (6 before and after)", availabilityBefore === 6 && mathsAfter.data.availableCount === 6 && algebraAfter.data.availableCount === 6);

  // ---------------------------------------------------------------- Optional topic on save
  const noTopic = await save(db, ID.superAdmin, objectivePayload({ text: "NOTOPIC-1", status: "published" }));
  const noTopicRow = noTopic.ok ? await row(db, noTopic.data) : null;
  assert("an otherwise valid question saves and publishes without a topic", noTopic.ok && noTopicRow.topic_id === null && noTopicRow.status === "published", noTopic.error);
  const emptyTopic = await save(db, ID.superAdmin, objectivePayload({ text: "NOTOPIC-2", topic: "" }));
  assert("an empty topic_id is stored as no topic", emptyTopic.ok && (await row(db, emptyTopic.data)).topic_id === null, emptyTopic.error);
  const mathsWithTopicless = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, null]);
  const algebraWithTopicless = await rpc(db, ID.studentA, "student_objective_practice_availability", [ID.maths, ID.algebra]);
  assert("the published topicless question joins All topics (7) but not the algebra topic (6)", mathsWithTopicless.data.availableCount === 7 && algebraWithTopicless.data.availableCount === 6);

  const crossTopic = await save(db, ID.superAdmin, objectivePayload({ text: "CROSS", topic: ID.physicsTopic }));
  assert("a topic from another subject is rejected by the save function", !crossTopic.ok && crossTopic.error.includes("same subject"), crossTopic.error);
  const missingTopic = await save(db, ID.superAdmin, objectivePayload({ text: "MISSING", topic: crypto.randomUUID() }));
  assert("an unknown topic is rejected", !missingTopic.ok && missingTopic.error.includes("topic not found"), missingTopic.error);
  const noSubject = await save(db, ID.superAdmin, { ...objectivePayload({ text: "NOSUBJECT" }), subject_id: "" });
  assert("a subject is still required", !noSubject.ok && noSubject.error.includes("subject_id is required"), noSubject.error);
  const directCross = await as(db, ID.superAdmin, `update public.questions set topic_id = $1 where id = $2`, [ID.physicsTopic, emptyTopic.data]);
  assert("a direct update to another subject's topic is rejected by the trigger", !directCross.ok && directCross.error.includes("same subject"), directCross.error);
  const assign = await save(db, ID.superAdmin, objectivePayload({ id: emptyTopic.data, text: "NOTOPIC-2", topic: ID.algebra }));
  const unassign = await save(db, ID.superAdmin, objectivePayload({ id: emptyTopic.data, text: "NOTOPIC-2", topic: "" }));
  assert("a topic can be assigned later and removed again", assign.ok && unassign.ok && (await row(db, emptyTopic.data)).topic_id === null, assign.error ?? unassign.error);

  // ---------------------------------------------------------------- Difficulty
  const unclassified = await save(db, ID.editor, objectivePayload({ text: "DIFF-NONE" }));
  const unclassifiedRow = await row(db, unclassified.data);
  assert("a new question without a difficulty is Unclassified (NULL), not medium", unclassified.ok && unclassifiedRow.difficulty === null && unclassifiedRow.difficulty_reviewed_at === null, unclassified.error);
  const chosen = await save(db, ID.editor, objectivePayload({ text: "DIFF-HARD", difficulty: "hard" }));
  const chosenRow = await row(db, chosen.data);
  assert("a difficulty chosen on a new question is reviewed by that editor", chosenRow.difficulty === "hard" && chosenRow.difficulty_reviewed_at !== null && chosenRow.difficulty_reviewed_by === ID.editor);

  const keep = await save(db, ID.editor, objectivePayload({ id: q(7), topic: ID.algebra, text: "VERIFY-Q7 edited", difficulty: "hard" }));
  const keptRow = await row(db, q(7));
  assert("editing an existing question with the same difficulty leaves it unreviewed", keep.ok && keptRow.difficulty === "hard" && keptRow.difficulty_reviewed_at === null, keep.error);
  const omitted = await save(db, ID.editor, objectivePayload({ id: q(7), topic: ID.algebra, text: "VERIFY-Q7 edited again" }));
  assert("omitting difficulty on update keeps the stored value", omitted.ok && (await row(db, q(7))).difficulty === "hard");
  const confirm = await save(db, ID.editor, objectivePayload({ id: q(7), topic: ID.algebra, text: "VERIFY-Q7 edited again", difficulty: "hard", reviewed: true }));
  const confirmedRow = await row(db, q(7));
  assert("confirming an unchanged classification marks it reviewed by the editor", confirm.ok && confirmedRow.difficulty_reviewed_at !== null && confirmedRow.difficulty_reviewed_by === ID.editor, confirm.error);
  const confirmedAt = confirmedRow.difficulty_reviewed_at.getTime();
  await save(db, ID.editor, objectivePayload({ id: q(7), topic: ID.algebra, text: "VERIFY-Q7 third edit", difficulty: "hard", reviewed: true }));
  assert("re-confirming an already reviewed value keeps the original review time", (await row(db, q(7))).difficulty_reviewed_at.getTime() === confirmedAt);
  const changed = await save(db, ID.editor, objectivePayload({ id: q(10), topic: ID.algebra, text: "VERIFY-Q10", difficulty: "easy" }));
  const changedRow = await row(db, q(10));
  assert("changing a difficulty marks it reviewed", changed.ok && changedRow.difficulty === "easy" && changedRow.difficulty_reviewed_by === ID.editor);
  const cleared = await save(db, ID.editor, objectivePayload({ id: q(10), topic: ID.algebra, text: "VERIFY-Q10", difficulty: "" }));
  const clearedRow = await row(db, q(10));
  assert("setting Unclassified clears the value and its review", cleared.ok && clearedRow.difficulty === null && clearedRow.difficulty_reviewed_at === null && clearedRow.difficulty_reviewed_by === null);

  const forged = await as(db, ID.editor, `update public.questions set difficulty_reviewed_at = '2001-01-01', difficulty_reviewed_by = $1 where id = $2`, [ID.superAdmin, q(11)]);
  const forgedRow = await row(db, q(11));
  assert(
    "a direct confirm cannot supply its own date or reviewer",
    forged.ok && forgedRow.difficulty_reviewed_at.getUTCFullYear() > 2020 && forgedRow.difficulty_reviewed_by === ID.editor,
    forged.error ?? JSON.stringify(forgedRow.difficulty_reviewed_at),
  );
  const rewrite = await as(db, ID.editor, `update public.questions set difficulty_reviewed_at = '2001-01-01', difficulty_reviewed_by = $1 where id = $2`, [ID.superAdmin, q(11)]);
  const rewriteRow = await row(db, q(11));
  assert("an existing review cannot be rewritten", rewrite.ok && rewriteRow.difficulty_reviewed_at.getTime() === forgedRow.difficulty_reviewed_at.getTime() && rewriteRow.difficulty_reviewed_by === ID.editor);
  const viewerUpdate = await as(db, ID.viewer, `update public.questions set difficulty_reviewed_at = now() where id = $1`, [q(2)]);
  assert("an admin without content.edit cannot review (no rows updated)", viewerUpdate.ok && viewerUpdate.rowCount === 0 && (await row(db, q(2))).difficulty_reviewed_at === null);
  const viewerSave = await save(db, ID.viewer, objectivePayload({ id: q(7), topic: ID.algebra, text: "VIEWER", difficulty: "easy" }));
  assert("an admin without content.edit cannot save", !viewerSave.ok && viewerSave.error.includes("not authorized"));
  const serviceConfirm = await as(db, null, `update public.questions set difficulty_reviewed_at = now() where id = $1`, [q(2)], "service_role");
  assert("a confirm without an admin identity is refused (42501)", !serviceConfirm.ok && serviceConfirm.code === "42501", serviceConfirm.error);
  const serviceChange = await as(db, null, `update public.questions set difficulty = 'hard' where id = $1`, [q(4)], "service_role");
  const serviceRow = await row(db, q(4));
  assert("a difficulty changed without an admin identity is left unreviewed", serviceChange.ok && serviceRow.difficulty === "hard" && serviceRow.difficulty_reviewed_at === null);

  // ---------------------------------------------------------------- Publication timestamps
  const draft = await save(db, ID.superAdmin, objectivePayload({ text: "PUB-1", topic: ID.algebra }));
  const draftRow = await row(db, draft.data);
  assert("a new draft has no publication dates and known history", draftRow.first_published_at === null && draftRow.last_published_at === null && draftRow.publication_history_known === true);
  await save(db, ID.superAdmin, objectivePayload({ id: draft.data, text: "PUB-1", topic: ID.algebra, status: "published" }));
  const pub1 = await row(db, draft.data);
  assert("first publication sets first and last publication to the same time", pub1.first_published_at !== null && pub1.first_published_at.getTime() === pub1.last_published_at.getTime());
  await save(db, ID.superAdmin, objectivePayload({ id: draft.data, text: "PUB-1 edited while live", topic: ID.algebra, status: "published" }));
  const edited = await row(db, draft.data);
  assert(
    "editing a published question does not change its publication dates (version still increases)",
    edited.first_published_at.getTime() === pub1.first_published_at.getTime() && edited.last_published_at.getTime() === pub1.last_published_at.getTime() && edited.version === pub1.version + 1,
  );
  await as(db, ID.superAdmin, `update public.questions set status = 'draft' where id = $1`, [draft.data]);
  const unpublished = await row(db, draft.data);
  assert("unpublishing keeps the publication history", unpublished.first_published_at.getTime() === pub1.first_published_at.getTime() && unpublished.last_published_at.getTime() === pub1.last_published_at.getTime());
  assert("a status-only change does not bump the version", unpublished.version === edited.version);
  await db.query(`select pg_sleep(0.02)`);
  await save(db, ID.superAdmin, objectivePayload({ id: draft.data, text: "PUB-1 edited while live", topic: ID.algebra, status: "published" }));
  const republished = await row(db, draft.data);
  assert(
    "republishing keeps the first publication and moves the last publication forward",
    republished.first_published_at.getTime() === pub1.first_published_at.getTime() && republished.last_published_at > pub1.last_published_at,
  );
  await as(db, ID.superAdmin, `update public.questions set status = 'archived' where id = $1`, [draft.data]);
  const archived = await row(db, draft.data);
  assert("archiving keeps the publication history", archived.first_published_at.getTime() === pub1.first_published_at.getTime() && archived.last_published_at.getTime() === republished.last_published_at.getTime());

  await as(db, ID.superAdmin, `update public.questions set status = 'draft' where id = $1`, [q(1)]);
  await save(db, ID.superAdmin, objectivePayload({ id: q(1), topic: ID.algebra, text: "VERIFY-Q1", status: "published" }));
  const legacyRepublished = await row(db, q(1));
  assert("a question published before 020 keeps an unknown first date after republishing", legacyRepublished.first_published_at === null && legacyRepublished.last_published_at !== null);
  await save(db, ID.superAdmin, objectivePayload({ id: q(9), topic: ID.algebra, text: "VERIFY-Q9", status: "published" }));
  assert("an existing unpublished question published after 020 still has an unknown first date", (await row(db, q(9))).first_published_at === null);

  const forgedDates = await as(db, ID.superAdmin, `update public.questions set first_published_at = '2000-01-01', last_published_at = '2000-01-01', publication_history_known = true where id = $1`, [q(2)]);
  const q2 = await row(db, q(2));
  assert("callers cannot supply publication dates or history flags on update", forgedDates.ok && q2.first_published_at === null && q2.last_published_at === null && q2.publication_history_known === false);
  const insertForged = await as(
    db,
    ID.superAdmin,
    `insert into public.questions (subject_id, question_type, question_text, status, first_published_at, last_published_at, publication_history_known, difficulty, difficulty_reviewed_at, difficulty_reviewed_by)
     values ($1, 'theory', 'INSERT-FORGED', 'draft', '2000-01-01', '2000-01-01', false, 'easy', '2000-01-01', $2) returning *`,
    [ID.maths, ID.viewer],
  );
  const inserted = insertForged.ok ? insertForged.rows[0] : null;
  assert(
    "callers cannot supply publication or review values on insert",
    inserted && inserted.first_published_at === null && inserted.last_published_at === null && inserted.publication_history_known === true && inserted.difficulty_reviewed_by === ID.superAdmin && inserted.difficulty_reviewed_at.getUTCFullYear() > 2020,
    insertForged.error,
  );

  // ---------------------------------------------------------------- Permissions kept
  const editorPublish = await save(db, ID.editor, objectivePayload({ text: "EDITOR-PUBLISH", status: "published" }));
  assert("publishing still needs content.publish", !editorPublish.ok && editorPublish.code === "42501", editorPublish.error);
  const editorDirectPublish = await as(db, ID.editor, `update public.questions set status = 'published' where id = $1`, [unclassified.data]);
  assert("a direct publish by an editor is still blocked by row-level security", editorDirectPublish.ok ? editorDirectPublish.rowCount === 0 : true);
  const coreDirect = await as(db, ID.superAdmin, `select public.admin_save_question_core($1::jsonb)`, [JSON.stringify(objectivePayload({ text: "CORE" }))]);
  assert("the core save function is still not callable directly (42501)", !coreDirect.ok && coreDirect.code === "42501", coreDirect.error);
  const studentSave = await save(db, ID.studentA, objectivePayload({ text: "STUDENT" }));
  assert("students cannot save questions", !studentSave.ok);
  const studentRead = await as(db, ID.studentA, `select count(*)::int as n from public.questions`);
  assert("students still cannot read the questions table", studentRead.ok && studentRead.rows[0].n === 0);
  const anonAvail = await as(db, null, `select public.student_objective_practice_availability($1, null)`, [ID.maths], "anon");
  assert("anonymous callers cannot check availability (42501)", !anonAvail.ok && anonAvail.code === "42501");
  const dashboard = await rpc(db, ID.superAdmin, "admin_dashboard_summary", []);
  assert("the admin dashboard summary still runs", dashboard.ok, dashboard.error);

  // ---------------------------------------------------------------- Practice eligibility (clean subject)
  await db.query(`
    insert into public.subjects (id, name, slug, is_core, is_active) values ('${ID.biology}', 'Biology (verify)', 'biology-verify', false, true);
    insert into public.topics (id, subject_id, name, slug, is_active) values
      ('${ID.cells}', '${ID.biology}', 'Cells (verify)', 'cells-verify', true),
      ('${ID.oldTopic}', '${ID.biology}', 'Retired (verify)', 'retired-verify', false);
  `);
  await insertObjective(db, 101, { subject: ID.biology, topic: null, status: "published" });
  await insertObjective(db, 102, { subject: ID.biology, topic: null, status: "published" });
  await insertObjective(db, 103, { subject: ID.biology, topic: null, status: "draft" });
  await insertObjective(db, 104, { subject: ID.biology, topic: null, status: "published", correct: ["A", "B"] });
  await insertObjective(db, 105, { subject: ID.biology, topic: ID.cells, status: "published" });
  await insertObjective(db, 106, { subject: ID.biology, topic: ID.oldTopic, status: "published" });
  await db.query(`insert into public.questions (id, subject_id, topic_id, question_type, question_text, status) values ($1, $2, null, 'theory', 'VERIFY-THEORY', 'published')`, [q(107), ID.biology]);
  await insertObjective(db, 108, { subject: ID.physics, topic: null, status: "published" });

  const all = await rpc(db, ID.studentB, "student_objective_practice_availability", [ID.biology, null]);
  assert("general practice counts eligible topicless questions plus active-topic ones (3)", all.ok && all.data.availableCount === 3, JSON.stringify(all.data ?? all.error));
  const cells = await rpc(db, ID.studentB, "student_objective_practice_availability", [ID.biology, ID.cells]);
  assert("topic practice excludes questions without a topic (1)", cells.ok && cells.data.availableCount === 1);
  const retired = await rpc(db, ID.studentB, "student_objective_practice_availability", [ID.biology, ID.oldTopic]);
  const retiredStart = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.biology, ID.oldTopic, 5, rid()]);
  assert("an inactive topic offers nothing and cannot be started", retired.data.availableCount === 0 && !retiredStart.ok && retiredStart.error.includes("PRACTICE_TOPIC_UNAVAILABLE"));
  const physics = await rpc(db, ID.studentB, "student_objective_practice_availability", [ID.physics, null]);
  const physicsStart = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.physics, null, 5, rid()]);
  assert("an inactive subject stays excluded even with topicless questions", physics.data.availableCount === 0 && !physicsStart.ok && physicsStart.error.includes("PRACTICE_SUBJECT_UNAVAILABLE"));

  const start = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.biology, null, 20, rid()]);
  const ids = start.ok ? start.data.questions.map((i) => i.question.questionId).sort() : [];
  assert("a general session holds the two topicless questions and the active-topic one only", JSON.stringify(ids) === JSON.stringify([q(101), q(102), q(105)].sort()), start.error ?? JSON.stringify(ids));
  const topicless = start.data.questions.filter((i) => i.question.topicId === null);
  assert("topicless snapshots carry null topic id and name", topicless.length === 2 && topicless.every((i) => i.question.topicName === null));
  const startJson = JSON.stringify(start.data);
  assert("the start payload still hides explanations and correct answers", !startJson.includes("EXPLAIN-") && !/correctOptionId|correctLabel|isCorrect|is_correct/.test(startJson));
  const topicStart = await rpc(db, ID.studentB, "student_start_objective_practice", [ID.biology, ID.cells, 20, rid()]);
  assert("a topic session holds no topicless questions", topicStart.ok && topicStart.data.questions.length === 1 && topicStart.data.questions[0].question.questionId === q(105));
  const item = topicless[0];
  const key = (await db.query(`select answer_key_snapshot from public.attempt_answer_keys where attempt_question_id = $1`, [item.attemptQuestionId])).rows[0].answer_key_snapshot;
  const check = await rpc(db, ID.studentB, "student_check_objective_answer", [start.data.attemptId, item.attemptQuestionId, key.correctOptionId]);
  assert("a topicless question is checked with its frozen key and explanation", check.ok && check.data.feedback.isCorrect === true && check.data.feedback.explanation.startsWith("EXPLAIN-Q10"));
  const submit = await rpc(db, ID.studentB, "student_submit_objective_practice", [start.data.attemptId]);
  assert("a session with topicless questions submits normally", submit.ok && submit.data.counts.correct === 1 && submit.data.counts.unanswered === 2, submit.error);

  const counts = await as(db, ID.studentB, `select * from public.student_published_subject_counts() where subject_id = $1`, [ID.biology]);
  const c = counts.rows?.[0];
  assert(
    "subject counts include topicless questions and exclude inactive topics (topics 1, objective 4, theory 1)",
    c && Number(c.topic_count) === 1 && Number(c.objective_count) === 4 && Number(c.theory_count) === 1,
    JSON.stringify(c ?? counts.error),
  );
  const topicCounts = await as(db, ID.studentB, `select * from public.student_published_topic_counts($1)`, [ID.biology]);
  assert("per-topic counts list active topics only and ignore topicless questions", topicCounts.ok && topicCounts.rows.length === 1 && Number(topicCounts.rows[0].objective_count) === 1);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
