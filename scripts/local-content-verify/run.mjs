/**
 * Isolated verification for subject, topic and question management.
 * Replays the repository migrations into a disposable embedded Postgres and runs the exact rows the
 * admin actions build (from src/lib/content/manage-rules.ts) and the question save/status flows
 * (src/lib/content/question-flows.ts) under each admin's database role.
 * The live Supabase project is never touched.
 *
 *   node --experimental-strip-types scripts/local-content-verify/run.mjs
 *
 * Reuses the dependencies installed for scripts/local-016-ticket-reads-verify.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  catalogueEntry,
  subjectCreateSchema,
  subjectInsertRow,
  subjectUpdateRow,
  subjectUpdateSchema,
  topicCreateSchema,
  topicInsertRow,
  topicUpdateRow,
  topicUpdateSchema,
} from "../../src/lib/content/manage-rules.ts";
import { questionStatusFlow, saveQuestionFlow } from "../../src/lib/content/question-flows.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55441;

const pg = createRequire(path.join(depsDir, "package.json"))("pg");

const ID = {
  super: "10000000-0000-4000-8000-000000000001",
  editor: "20000000-0000-4000-8000-00000000000e",
  viewer: "30000000-0000-4000-8000-0000000000a1",
  support: "30000000-0000-4000-8000-0000000000f1",
  student: "50000000-0000-4000-8000-000000000001",
  team: "60000000-0000-4000-8000-00000000000a",
  english: "11111111-1111-4111-8111-111111111111",
  maths: "22222222-2222-4222-8222-222222222222",
};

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

function insertSql(table, row) {
  const keys = Object.keys(row);
  return {
    sql: `insert into public.${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
    params: Object.values(row),
  };
}

function updateSql(table, id, row) {
  const keys = Object.keys(row);
  return {
    sql: `update public.${table} set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1 returning id`,
    params: [id, ...Object.values(row)],
  };
}

async function replayMigrations(client) {
  await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await client.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const storageStub = path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql");
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await client.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

async function seed(client) {
  await client.query(`
    insert into auth.users (id, email) values
      ('${ID.super}', 'super@tabtech.test'),
      ('${ID.editor}', 'editor@school.test'),
      ('${ID.viewer}', 'viewer@school.test'),
      ('${ID.support}', 'support@tabtech.test'),
      ('${ID.student}', 'student@example.test');
    update public.profiles set role = 'admin', full_name = 'Admin ' || left(id::text, 8)
      where id in ('${ID.super}', '${ID.editor}', '${ID.viewer}', '${ID.support}');
    insert into public.admin_teams (id, name) values ('${ID.team}', 'Alpha Academy');
  `);
  const svc = async (sql, params) => {
    const out = await as(client, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
  };
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.super]);
  await svc(`select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`, [
    ID.editor,
    ID.team,
    ["content.view", "content.edit", "team.manage"],
    ["content.view"],
  ]);
  await svc(`select public.admin_bootstrap_membership($1, 'sub_admin', $2, $3, $4)`, [ID.viewer, ID.team, ID.editor, ["content.view"]]);
  await svc(`select public.admin_bootstrap_membership($1, 'sub_admin', null, null, $2)`, [ID.support, ["support.view"]]);
}

function form(values) {
  return { description: "", syllabusReference: "", displayOrder: "", isActive: "on", ...values };
}

async function verify(db) {
  const core = (await db.query(`select id, slug from public.subjects order by display_order`)).rows;
  assert(
    "approved core subjects keep their seeded ids and slugs",
    JSON.stringify(core.map((r) => r.slug)) === JSON.stringify(["english-language", "mathematics", "integrated-science", "social-studies"]) &&
      core[1].id === ID.maths,
  );

  // Student pins a subject by slug before any admin edits.
  const pin = await as(db, ID.student, `select public.student_pin_subject('mathematics') as slugs`);
  assert("student pins Mathematics by catalogue slug", pin.ok && pin.rows[0].slugs.includes("mathematics"), pin.error);

  // --- Editor (content.edit) ------------------------------------------------------------------
  const biologyInput = subjectCreateSchema.parse(form({ catalogueSlug: "biology", name: "", isActive: "" }));
  const biologyRow = subjectInsertRow(biologyInput, catalogueEntry("biology"), 5);
  const created = await as(db, ID.editor, insertSql("subjects", biologyRow).sql, insertSql("subjects", biologyRow).params);
  assert("editor creates a catalogue subject", created.ok, created.error);
  const biologyId = created.rows?.[0]?.id;
  const biology = (await db.query(`select name, slug, is_core, is_active, display_order from public.subjects where id = $1`, [biologyId])).rows[0];
  assert(
    "created subject uses catalogue slug and core flag, inactive as chosen",
    biology?.slug === "biology" && biology.is_core === false && biology.is_active === false && biology.name === "Biology" && biology.display_order === 5,
    JSON.stringify(biology),
  );

  const renameInput = subjectUpdateSchema.parse(form({ id: ID.maths, name: "Core Mathematics", description: "Renamed in admin" }));
  const renameRow = subjectUpdateRow(renameInput, 2);
  assert("subject update row never carries slug or core flag", !("slug" in renameRow) && !("is_core" in renameRow));
  const renamed = await as(db, ID.editor, updateSql("subjects", ID.maths, renameRow).sql, updateSql("subjects", ID.maths, renameRow).params);
  assert("editor renames Mathematics", renamed.ok && renamed.rows.length === 1, renamed.error);
  const maths = (await db.query(`select id, name, slug from public.subjects where id = $1`, [ID.maths])).rows[0];
  assert("rename keeps id and slug", maths.id === ID.maths && maths.slug === "mathematics" && maths.name === "Core Mathematics");
  const pinsAfter = await as(db, ID.student, `select public.student_list_pinned_subjects() as slugs`);
  const pinnedSubject = (await db.query(`select id from public.subjects where slug = any($1::text[])`, [pinsAfter.rows?.[0]?.slugs ?? []])).rows;
  assert("student pin still resolves to the same subject after rename", pinnedSubject.length === 1 && pinnedSubject[0].id === ID.maths);

  const dupRow = { ...subjectInsertRow(subjectCreateSchema.parse(form({ catalogueSlug: "physics", name: "Core Mathematics" })), catalogueEntry("physics"), 6) };
  const dup = await as(db, ID.editor, insertSql("subjects", dupRow).sql, insertSql("subjects", dupRow).params);
  assert("duplicate subject name is rejected by the database (23505)", !dup.ok && dup.code === "23505", dup.error);

  const topicInput = topicCreateSchema.parse(form({ subjectId: ID.maths, name: "Algebra", syllabusReference: "CM 2" }));
  const topicRow = topicInsertRow(topicInput, [], 1);
  const topic = await as(db, ID.editor, insertSql("topics", topicRow).sql, insertSql("topics", topicRow).params);
  assert("editor creates a topic in a subject", topic.ok, topic.error);
  const topicId = topic.rows?.[0]?.id;

  const question = await as(
    db,
    ID.editor,
    `insert into public.questions (subject_id, topic_id, question_type, question_text, status) values ($1, $2, 'objective', 'Solve 2x = 4 for x.', 'draft') returning id`,
    [ID.maths, topicId],
  );
  assert("editor adds a draft question to the topic", question.ok, question.error);

  const topicEdit = topicUpdateRow(topicUpdateSchema.parse(form({ id: topicId, name: "Algebraic processes", syllabusReference: "", displayOrder: "4", isActive: "" })), 1);
  assert("topic update row never carries subject or slug", !("subject_id" in topicEdit) && !("slug" in topicEdit));
  const topicUpdated = await as(db, ID.editor, updateSql("topics", topicId, topicEdit).sql, updateSql("topics", topicId, topicEdit).params);
  assert("editor edits the topic", topicUpdated.ok && topicUpdated.rows.length === 1, topicUpdated.error);
  const topicAfter = (await db.query(`select subject_id, slug, name, display_order, is_active, syllabus_reference from public.topics where id = $1`, [topicId])).rows[0];
  assert(
    "topic keeps its subject and slug; other fields updated",
    topicAfter.subject_id === ID.maths && topicAfter.slug === "algebra" && topicAfter.name === "Algebraic processes" &&
      topicAfter.display_order === 4 && topicAfter.is_active === false && topicAfter.syllabus_reference === null,
    JSON.stringify(topicAfter),
  );
  const linked = (await db.query(`select count(*)::int as n from public.questions where topic_id = $1 and subject_id = $2`, [topicId, ID.maths])).rows[0].n;
  assert("question stays linked to the topic and subject", linked === 1);

  const deleteTopic = await as(db, ID.editor, `delete from public.topics where id = $1`, [topicId]);
  assert("a topic with questions cannot be deleted (linked content protected)", !deleteTopic.ok && ["23001", "23503"].includes(deleteTopic.code), deleteTopic.error);

  const dupTopic = await as(db, ID.editor, insertSql("topics", topicInsertRow(topicCreateSchema.parse(form({ subjectId: ID.maths, name: "Algebraic processes" })), [], 2)).sql,
    insertSql("topics", topicInsertRow(topicCreateSchema.parse(form({ subjectId: ID.maths, name: "Algebraic processes" })), [], 2)).params);
  assert("duplicate topic name in a subject is rejected (23505)", !dupTopic.ok && dupTopic.code === "23505", dupTopic.error);

  // --- Viewer (content.view only) ----------------------------------------------------------------
  const viewerSees = await as(db, ID.viewer, `select id from public.subjects where id = $1`, [biologyId]);
  assert("viewer can read inactive subjects", viewerSees.ok && viewerSees.rows.length === 1, viewerSees.error);
  const viewerQuestions = await as(db, ID.viewer, `select count(*)::int as n from public.questions where topic_id = $1`, [topicId]);
  assert("viewer can count questions (accurate counts in the view)", viewerQuestions.ok && viewerQuestions.rows[0].n === 1, viewerQuestions.error);
  const viewerInsert = await as(db, ID.viewer, insertSql("subjects", subjectInsertRow(subjectCreateSchema.parse(form({ catalogueSlug: "chemistry", name: "" })), catalogueEntry("chemistry"), 7)).sql,
    insertSql("subjects", subjectInsertRow(subjectCreateSchema.parse(form({ catalogueSlug: "chemistry", name: "" })), catalogueEntry("chemistry"), 7)).params);
  assert("viewer cannot create subjects (42501)", !viewerInsert.ok && viewerInsert.code === "42501", viewerInsert.error);
  const viewerUpdate = await as(db, ID.viewer, `update public.subjects set is_active = false where id = $1 returning id`, [ID.english]);
  assert("viewer cannot change subject status (0 rows)", viewerUpdate.ok && viewerUpdate.rows.length === 0, viewerUpdate.error);
  const viewerTopic = await as(db, ID.viewer, `update public.topics set name = 'Hijack' where id = $1 returning id`, [topicId]);
  assert("viewer cannot edit topics (0 rows)", viewerTopic.ok && viewerTopic.rows.length === 0, viewerTopic.error);
  const viewerTopicInsert = await as(db, ID.viewer, insertSql("topics", topicInsertRow(topicCreateSchema.parse(form({ subjectId: ID.english, name: "Oral English" })), [], 1)).sql,
    insertSql("topics", topicInsertRow(topicCreateSchema.parse(form({ subjectId: ID.english, name: "Oral English" })), [], 1)).params);
  assert("viewer cannot create topics (42501)", !viewerTopicInsert.ok && viewerTopicInsert.code === "42501", viewerTopicInsert.error);

  // --- Support agent (no content permission) ----------------------------------------------------
  const supportInactive = await as(db, ID.support, `select id from public.subjects where id = $1`, [biologyId]);
  assert("support agent cannot see inactive subjects", supportInactive.ok && supportInactive.rows.length === 0);
  const supportQuestions = await as(db, ID.support, `select count(*)::int as n from public.questions`);
  assert("support agent cannot read questions", supportQuestions.ok && supportQuestions.rows[0].n === 0);
  const supportUpdate = await as(db, ID.support, `update public.subjects set name = 'X' where id = $1 returning id`, [ID.english]);
  assert("support agent cannot edit subjects", supportUpdate.ok && supportUpdate.rows.length === 0);

  // --- Audit and suspension ---------------------------------------------------------------------
  const directAudit = await as(db, ID.editor, `insert into public.admin_audit_logs (admin_id, action, entity_type) values ($1, 'update_subject', 'subjects')`, [ID.editor]);
  assert("admins cannot write audit rows directly", !directAudit.ok);
  const serviceAudit = await as(db, null, `insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata) values ($1, 'update_subject', 'subjects', $2, '{"changed":["name"]}') returning id`, [ID.editor, ID.maths], "service_role");
  assert("server audit write (service role) is accepted", serviceAudit.ok, serviceAudit.error);

  const at = (await db.query(`select updated_at::text as t from public.admin_memberships where user_id = $1`, [ID.editor])).rows[0].t;
  const suspend = await as(db, ID.super, `select public.admin_set_member_status($1, 'suspended', $2)`, [ID.editor, at]);
  assert("super admin suspends the editor", suspend.ok, suspend.error);
  const suspendedWrite = await as(db, ID.editor, `update public.subjects set description = 'after suspension' where id = $1 returning id`, [ID.english]);
  assert("suspended editor can no longer change subjects", suspendedWrite.ok && suspendedWrite.rows.length === 0, suspendedWrite.error);
}

/* ------------------------------------------------------------------------------------------------ */
/* Questions: the app's save/status flows over a store that talks to this database as the admin.    */
/* ------------------------------------------------------------------------------------------------ */

function pgQuestionStore(db, userId) {
  return {
    async questionRef(id) {
      const r = await as(db, userId, `select id, status, question_type from public.questions where id = $1`, [id]);
      if (!r.ok) {
        if (r.code === "22P02") return null;
        throw new Error(r.error);
      }
      const row = r.rows[0];
      return row ? { id: row.id, status: row.status, questionType: row.question_type } : null;
    },
    async topicSubject(topicId) {
      const r = await as(db, userId, `select subject_id from public.topics where id = $1`, [topicId]);
      if (!r.ok) throw new Error(r.error);
      return r.rows[0]?.subject_id ?? null;
    },
    async save(payload) {
      const r = await as(db, userId, `select public.admin_save_question($1::jsonb) as id`, [JSON.stringify(payload)]);
      if (!r.ok) return { ok: false, reason: r.code === "42501" ? "permission" : "failed" };
      return { ok: true, id: r.rows[0].id };
    },
    async setStatus(id, from, to) {
      const r = await as(db, userId, `update public.questions set status = $3 where id = $1 and status = $2 returning id`, [id, from, to]);
      if (!r.ok) return { ok: false, reason: r.code === "42501" ? "permission" : "failed" };
      return r.rows.length ? { ok: true, id: r.rows[0].id } : { ok: false, reason: "notFound" };
    },
    async audit(entry) {
      const r = await as(
        db,
        null,
        `insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata) values ($1, $2, $3, $4, $5)`,
        [userId, entry.action, entry.entityType, entry.entityId, entry.metadata],
        "service_role",
      );
      if (!r.ok) throw new Error(r.error);
    },
  };
}

function questionForm(values) {
  const fd = new FormData();
  const { options, correct, points, ...rest } = values;
  for (const [key, value] of Object.entries({ difficulty: "medium", year: "", source: "", explanation: "", modelAnswer: "", intent: "draft", ...rest })) {
    fd.set(key, String(value));
  }
  const opts = options ?? [];
  fd.set("optionCount", String(opts.length));
  opts.forEach((text, i) => fd.set(`option-${i}`, text));
  if (correct !== undefined) fd.set("correctOption", String(correct));
  const pts = points ?? [];
  fd.set("pointCount", String(pts.length));
  pts.forEach(([text, marks], i) => {
    fd.set(`pointText-${i}`, text);
    fd.set(`pointMarks-${i}`, String(marks));
  });
  return fd;
}

const EDITOR_PERMS = { edit: true, publish: false };
const PUBLISHER_PERMS = { edit: true, publish: true };

async function optionsOf(db, id) {
  return (await db.query(`select option_label, option_text, is_correct from public.question_options where question_id = $1 order by display_order`, [id])).rows;
}

async function verifyQuestions(db) {
  const algebra = (await db.query(`insert into public.topics (subject_id, name, slug, display_order) values ($1, 'Algebra Q', 'algebra-q', 10) returning id`, [ID.maths])).rows[0].id;
  const comprehension = (await db.query(`insert into public.topics (subject_id, name, slug, display_order) values ($1, 'Comprehension Q', 'comprehension-q', 10) returning id`, [ID.english])).rows[0].id;
  const editor = pgQuestionStore(db, ID.editor);
  const publisher = pgQuestionStore(db, ID.super);
  const objective = (extra = {}) =>
    questionForm({
      questionType: "objective",
      subjectId: ID.maths,
      topicId: algebra,
      questionText: "Solve \\(2x + 5 = 17\\).",
      options: ["6", "11", "7", "12"],
      correct: 0,
      ...extra,
    });

  // Draft by an editor without content.publish
  const draft = await saveQuestionFlow(editor, objective({ explanation: "" }), EDITOR_PERMS);
  assert("editor saves an incomplete objective draft (no explanation)", draft.ok && draft.status === "draft", JSON.stringify(draft));
  const qid = draft.id;
  const opts = await optionsOf(db, qid);
  assert("draft options stored A–D with exactly one correct", opts.map((o) => o.option_label).join("") === "ABCD" && opts.filter((o) => o.is_correct).length === 1);

  const appPublish = await saveQuestionFlow(editor, objective({ id: qid, explanation: "x = 6", intent: "publish" }), EDITOR_PERMS);
  assert("app refuses publish for an editor without content.publish", !appPublish.ok && appPublish.state.error === "publishPermission");
  const forged = await saveQuestionFlow(editor, objective({ id: qid, explanation: "x = 6", intent: "publish" }), PUBLISHER_PERMS);
  assert("database refuses publish even if the app permission check is bypassed", !forged.ok && forged.state.error === "publishPermission", JSON.stringify(forged));
  const directPublish = await as(db, ID.editor, `update public.questions set status = 'published' where id = $1 returning id`, [qid]);
  assert("editor cannot publish by updating the row directly (RLS 42501)", !directPublish.ok && directPublish.code === "42501", directPublish.error);
  assert("question is still a draft", (await db.query(`select status from public.questions where id = $1`, [qid])).rows[0].status === "draft");

  const incompletePublish = await saveQuestionFlow(publisher, objective({ id: qid, intent: "publish" }), PUBLISHER_PERMS);
  assert("publishing validates required content (explanation)", !incompletePublish.ok && incompletePublish.state.fieldErrors?.explanation === "explanationRequired");

  const published = await saveQuestionFlow(publisher, objective({ id: qid, explanation: "Subtract 5, then divide by 2.", intent: "publish" }), PUBLISHER_PERMS);
  assert("publisher publishes the question", published.ok && published.notice === "questionPublished", JSON.stringify(published));
  const pubRow = (await db.query(`select status, version from public.questions where id = $1`, [qid])).rows[0];
  assert("published question version bumped", pubRow.status === "published" && pubRow.version === 2, JSON.stringify(pubRow));

  // Editing a published question needs content.publish everywhere
  const editLive = await saveQuestionFlow(editor, objective({ id: qid, questionText: "Changed by editor", explanation: "e" }), EDITOR_PERMS);
  assert("app refuses an editor saving a published question as a draft", !editLive.ok && editLive.state.error === "publishPermission");
  const editLiveRpc = await as(db, ID.editor, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ id: qid, subject_id: ID.maths, topic_id: algebra, question_type: "objective", question_text: "Hijack", status: "draft", options: [{ option_text: "a", is_correct: true }, { option_text: "b", is_correct: false }] }),
  ]);
  assert("database refuses an editor rewriting a published question via the save function (42501)", !editLiveRpc.ok && editLiveRpc.code === "42501", editLiveRpc.error);
  const editLiveRow = await as(db, ID.editor, `update public.questions set question_text = 'Hijack' where id = $1 returning id`, [qid]);
  assert("editor cannot update a published row directly (0 rows)", editLiveRow.ok && editLiveRow.rows.length === 0, editLiveRow.error);
  const optionHijack = await as(db, ID.editor, `update public.question_options set is_correct = not is_correct where question_id = $1 returning id`, [qid]);
  assert("editor cannot change options of a published question (0 rows)", optionHijack.ok && optionHijack.rows.length === 0, optionHijack.error);
  const optionInsert = await as(db, ID.editor, `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order) values ($1, 'E', 'extra', false, 5)`, [qid]);
  assert("editor cannot add options to a published question", !optionInsert.ok, optionInsert.error);
  const unpublishEditor = await questionStatusFlow(editor, (() => { const f = new FormData(); f.set("id", qid); f.set("status", "draft"); return f; })(), EDITOR_PERMS);
  assert("editor cannot unpublish (needs content.publish)", !unpublishEditor.ok && unpublishEditor.error === "publishPermission");
  const unpublishDirect = await as(db, ID.editor, `update public.questions set status = 'draft' where id = $1 returning id`, [qid]);
  assert("editor cannot unpublish by direct update (0 rows)", unpublishDirect.ok && unpublishDirect.rows.length === 0);

  // Atomic replacement of options
  const replaced = await saveQuestionFlow(publisher, objective({ id: qid, options: ["6", "7", "8"], correct: 0, explanation: "Subtract 5, then divide by 2.", intent: "publish" }), PUBLISHER_PERMS);
  assert("live edit by publisher replaces options", replaced.ok && replaced.notice === "questionUpdatedLive" && (await optionsOf(db, qid)).map((o) => o.option_label).join("") === "ABC");
  const before = JSON.stringify(await optionsOf(db, qid));
  const beforeText = (await db.query(`select question_text from public.questions where id = $1`, [qid])).rows[0].question_text;
  const broken = await as(db, ID.super, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ id: qid, subject_id: ID.maths, topic_id: algebra, question_type: "objective", question_text: "Partially saved?", status: "published", options: [{ option_text: "fine", is_correct: true }, { option_text: "   ", is_correct: false }] }),
  ]);
  assert("save with an invalid option fails", !broken.ok, "expected failure");
  assert("failed save leaves question text and options untouched (atomic)", JSON.stringify(await optionsOf(db, qid)) === before && (await db.query(`select question_text from public.questions where id = $1`, [qid])).rows[0].question_text === beforeText);
  const zeroCorrect = await as(db, ID.super, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ id: qid, subject_id: ID.maths, topic_id: algebra, question_type: "objective", question_text: "x", status: "published", options: [{ option_text: "a", is_correct: false }, { option_text: "b", is_correct: false }] }),
  ]);
  assert("database requires exactly one correct option", !zeroCorrect.ok && /exactly one correct/.test(zeroCorrect.error));

  // Topic must belong to the subject; type is fixed
  const mismatchApp = await saveQuestionFlow(editor, objective({ topicId: comprehension, explanation: "e" }), EDITOR_PERMS);
  assert("app rejects a topic from another subject", !mismatchApp.ok && mismatchApp.state.fieldErrors?.topicId === "topicMismatch");
  const mismatchDb = await as(db, ID.editor, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ subject_id: ID.maths, topic_id: comprehension, question_type: "objective", question_text: "x", status: "draft", options: [{ option_text: "a", is_correct: true }, { option_text: "b", is_correct: false }] }),
  ]);
  assert("database rejects a topic from another subject", !mismatchDb.ok && /same subject/.test(mismatchDb.error));
  const typeChange = await saveQuestionFlow(publisher, questionForm({ id: qid, questionType: "theory", subjectId: ID.maths, topicId: algebra, questionText: "t", modelAnswer: "m", points: [["p", 1]], intent: "publish" }), PUBLISHER_PERMS);
  assert("question type cannot be changed", !typeChange.ok && typeChange.state.error === "typeLocked");

  // Theory draft with decimal marks
  const theory = await saveQuestionFlow(
    editor,
    questionForm({ questionType: "theory", subjectId: ID.maths, topicId: algebra, questionText: "Factorise \\(x^2 - 5x + 6\\).", points: [["Correct factors", "2"], ["Both roots", "1.5"]] }),
    EDITOR_PERMS,
  );
  assert("editor saves a theory draft without a model answer", theory.ok, JSON.stringify(theory));
  const points = (await db.query(`select point_text, marks::text as marks from public.theory_marking_points where question_id = $1 order by display_order`, [theory.id])).rows;
  assert("marking points stored with decimal marks", points.length === 2 && points[0].marks === "2.00" && points[1].marks === "1.50", JSON.stringify(points));
  const badMarks = await saveQuestionFlow(editor, questionForm({ questionType: "theory", subjectId: ID.maths, topicId: algebra, questionText: "t", points: [["p", "0"]] }), EDITOR_PERMS);
  assert("zero marks rejected before saving", !badMarks.ok && badMarks.state.fieldErrors?.["pointMarks-0"] === "marksInvalid");

  // Status changes on drafts by an editor; archived is read-only
  const statusForm = (id, status) => { const f = new FormData(); f.set("id", id); f.set("status", status); return f; };
  const archived = await questionStatusFlow(editor, statusForm(theory.id, "archived"), EDITOR_PERMS);
  assert("editor archives a draft", archived.ok && archived.notice === "questionArchived");
  const editArchived = await saveQuestionFlow(editor, questionForm({ id: theory.id, questionType: "theory", subjectId: ID.maths, topicId: algebra, questionText: "t", points: [["p", 1]] }), EDITOR_PERMS);
  assert("archived question cannot be edited until restored", !editArchived.ok && editArchived.state.error === "archived");
  const restored = await questionStatusFlow(editor, statusForm(theory.id, "draft"), EDITOR_PERMS);
  assert("editor restores it to draft", restored.ok && restored.notice === "questionRestored");
  assert("options/points survive archive and restore", (await db.query(`select count(*)::int as n from public.theory_marking_points where question_id = $1`, [theory.id])).rows[0].n === 2);

  // No permanent deletion outside super admin
  const del = await as(db, ID.editor, `delete from public.questions where id = $1 returning id`, [theory.id]);
  assert("editor cannot delete questions (0 rows)", del.ok && del.rows.length === 0, del.error);

  // Viewer, support, student
  const viewerSave = await as(db, ID.viewer, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ subject_id: ID.maths, topic_id: algebra, question_type: "objective", question_text: "v", status: "draft", options: [{ option_text: "a", is_correct: true }, { option_text: "b", is_correct: false }] }),
  ]);
  assert("viewer cannot save questions (42501)", !viewerSave.ok && viewerSave.code === "42501", viewerSave.error);
  const viewerRead = await as(db, ID.viewer, `select count(*)::int as n from public.questions where id = any($1::uuid[])`, [[qid, theory.id]]);
  assert("viewer can read drafts and published questions", viewerRead.ok && viewerRead.rows[0].n === 2);
  const supportRead = await as(db, ID.support, `select count(*)::int as n from public.questions where id = any($1::uuid[])`, [[qid, theory.id]]);
  assert("support agent cannot read questions", supportRead.ok && supportRead.rows[0].n === 0);
  const supportSave = await as(db, ID.support, `select public.admin_save_question($1::jsonb)`, [JSON.stringify({ subject_id: ID.maths, topic_id: algebra, question_type: "objective", question_text: "s", status: "draft", options: [] })]);
  assert("support agent cannot save questions (42501)", !supportSave.ok && supportSave.code === "42501");
  const studentRead = await as(db, ID.student, `select id from public.questions where id = any($1::uuid[])`, [[qid, theory.id]]);
  assert("students cannot read the questions table directly (practice RPCs serve published items only)", studentRead.ok && studentRead.rows.length === 0, JSON.stringify(studentRead.rows ?? studentRead.error));
  const studentOptions = await as(db, ID.student, `select count(*)::int as n from public.question_options where question_id = $1`, [qid]);
  assert("students cannot read answer options directly", studentOptions.ok && studentOptions.rows[0].n === 0);

  // Audit trail
  const audit = (await db.query(`select action from public.admin_audit_logs where entity_type = 'questions' order by created_at, id`)).rows.map((r) => r.action);
  const expected = ["create_question", "update_question", "publish_question", "update_question", "archive_question", "draft_question"];
  assert("audit records create, publish, live update, archive and restore", expected.every((action) => audit.includes(action)) && audit.includes("create_question"), audit.join(","));
  const refused = (await db.query(`select count(*)::int as n from public.admin_audit_logs where entity_type = 'questions' and admin_id = $1 and action = 'publish_question'`, [ID.editor])).rows[0].n;
  assert("refused publish attempts leave no publish audit entry", refused === 0);
}

async function main() {
  console.log("Target: isolated embedded Postgres (auth stub + repository migrations replayed unchanged)");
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
  await admin.query(`create database eps_content with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();

  const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_content" });
  await client.connect();
  try {
    await replayMigrations(client);
    await seed(client);
    await verifyQuestions(client);
    await verify(client);
  } finally {
    await client.end().catch(() => {});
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
