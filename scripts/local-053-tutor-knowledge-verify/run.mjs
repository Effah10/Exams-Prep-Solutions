/**
 * Isolated proof for tutor knowledge storage and retrieval (migration 053).
 * Replays local migrations on disposable Postgres. No remote database and no paid calls.
 *
 *   node scripts/local-053-tutor-knowledge-verify/run.mjs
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
const port = 55473;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const PUBLISHER = "53000000-0000-4000-8000-000000000001";
const EDITOR = "53000000-0000-4000-8000-000000000002";
const VIEWER = "53000000-0000-4000-8000-000000000003";
const ADA = "53000000-0000-4000-8000-000000000004";
const KOFI = "53000000-0000-4000-8000-000000000005";
const INACTIVE = "53000000-0000-4000-8000-000000000006";
const EDITOR2 = "53000000-0000-4000-8000-000000000007";
const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const PLAN = "55555555-5555-4555-8555-555555555555";
const INACTIVE_SUBJECT = "53000000-0000-4000-8000-000000000099";
const QUESTION = "53000000-0000-4000-8000-000000000201";
const OPTION = "53000000-0000-4000-8000-000000000202";
const ATTEMPT = "53000000-0000-4000-8000-000000000203";
const ATTEMPT_QUESTION = "53000000-0000-4000-8000-000000000204";
const PROVENANCE = "Synthetic client note, not a downloaded curriculum";
const STAFF_NOTE = "STAFF_ONLY_NOTE_SHOULD_STAY_HIDDEN";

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

function sections(items) {
  return JSON.stringify(items);
}

function save(db, user, sourceId, country, curriculum, subject, level, language, title, kind, items, note = null, expected = null, uri = "https://example.com/tutor-source") {
  return rpc(
    db,
    user,
    "admin_save_tutor_knowledge_draft",
    [sourceId, country, curriculum, subject, level, language, title, kind, PROVENANCE, note, uri, sections(items), expected],
    ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
  );
}

function approve(db, user, versionId, revision) {
  return rpc(db, user, "admin_approve_tutor_knowledge_version", [versionId, revision], ["uuid", "text"]);
}

function retrieve(db, user, country, curriculum, subject, level, language, query, version = null) {
  return rpc(
    db,
    user,
    "tutor_retrieve_knowledge",
    [country, curriculum, subject, level, language, query, version],
    ["text", "text", "uuid", "text", "text", "text", "integer"],
  );
}

function joined(data) {
  return JSON.stringify(data ?? {});
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entrypoint = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entrypoint).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
  });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_053 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_053" });
  const dbLock = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_053" });
  await db.connect();
  await dbLock.connect();

  try {
    await replay(db);
    for (const [id, email, name, role] of [
      [PUBLISHER, "publisher053@test.local", "Publisher Admin", "admin"],
      [EDITOR, "editor053@test.local", "Editor Admin", "admin"],
      [VIEWER, "viewer053@test.local", "Viewer Admin", "admin"],
      [ADA, "ada053@test.local", "Ada Mensah", "student"],
      [KOFI, "kofi053@test.local", "Kofi Boateng", "student"],
      [INACTIVE, "inactive053@test.local", "Inactive Student", "student"],
      [EDITOR2, "editor2-053@test.local", "Second Editor", "admin"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
      await db.query("update public.profiles set role = $3, is_active = true, country_code = 'GH', full_name = $2 where id = $1", [id, name, role]);
    }
    await db.query("update public.profiles set is_active = false where id = $1", [INACTIVE]);
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'super_admin', 'active', '{}', '{}', $1)`,
      [PUBLISHER],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit'], '{}', $1)`,
      [EDITOR],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit'], '{}', $1)`,
      [EDITOR2],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view'], '{}', $1)`,
      [VIEWER],
    );
    for (const id of [ADA, INACTIVE]) {
      await db.query(
        `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
         values ($1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days')`,
        [id, PLAN],
      );
    }

    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, explanation)
       values ($1, $2, 'theory', 'Synthetic private question', 'SECRET_ANSWER_KEY_ORANGE', 'PRIVATE_EXPLANATION_SHOULD_NOT_LEAK')`,
      [QUESTION, MATHS],
    );
    await db.query(
      `insert into public.question_options (id, question_id, option_label, option_text, is_correct)
       values ($1, $2, 'A', 'SECRET_ANSWER_KEY_ORANGE', true)`,
      [OPTION, QUESTION],
    );
    await db.query(
      `insert into public.theory_marking_points (question_id, point_text, marks)
       values ($1, 'PRIVATE_MARKING_GUIDE_VIOLET', 2)`,
      [QUESTION],
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.theory_suggested_solutions (question_id, stable_key, extracted_content, working_content)
       values ($1, '', '{"text":"UNAPPROVED_SUGGESTION_AMBER"}'::jsonb, '{"text":"UNAPPROVED_SUGGESTION_AMBER"}'::jsonb)`,
      [QUESTION],
    );
    await db.query("commit");
    await db.query(
      `insert into public.exam_attempts (id, student_id, subject_id, mode, learning_mode, status)
       values ($1, $2, $3, 'practice', 'learn', 'in_progress')`,
      [ATTEMPT, ADA, MATHS],
    );
    await db.query(
      `insert into public.attempt_questions (id, attempt_id, question_id, display_order, question_snapshot, maximum_marks)
       values ($1, $2, $3, 0, '{"text":"private"}'::jsonb, 1)`,
      [ATTEMPT_QUESTION, ATTEMPT, QUESTION],
    );
    await db.query(
      `insert into public.attempt_answer_keys (attempt_question_id, answer_key_snapshot)
       values ($1, '{"correct":"SECRET_ANSWER_KEY_ORANGE"}'::jsonb)`,
      [ATTEMPT_QUESTION],
    );
    await db.query(
      `insert into public.theory_ai_marking_runs (
         attempt_id, attempt_question_id, status, provider, model, assessment_revision,
         authority, authority_hash, input_hash, decision, result, completed_at
       ) values (
         $1, $2, 'succeeded', 'fake', 'fake-theory-v1', 0,
         '{"points":[]}'::jsonb, repeat('a', 64), repeat('b', 64),
         'needs_manual_review', '{"note":"UNAPPROVED_SUGGESTION_AMBER"}'::jsonb, now()
       )`,
      [ATTEMPT, ATTEMPT_QUESTION],
    );
    await db.query(
      `insert into public.subjects (id, name, slug, is_core, is_active, display_order)
       values ($1, 'Synthetic Inactive', 'synthetic-inactive', true, false, 90)`,
      [INACTIVE_SUBJECT],
    );

    const links = await db.query(
      `select count(*)::int as n
       from pg_constraint c
       join pg_class rel on rel.oid = c.conrelid
       join pg_namespace ns on ns.oid = rel.relnamespace
       join pg_class frel on frel.oid = c.confrelid
       where ns.nspname = 'public'
         and rel.relname like 'tutor_knowledge%'
         and frel.relname in (
           'questions', 'question_options', 'theory_marking_points', 'theory_suggested_solutions',
           'theory_ai_marking_runs', 'attempt_answer_keys', 'attempt_answers', 'ai_usage_logs'
         )`,
    );
    check("tutor tables do not reference assessment or usage tables", links.rows[0].n === 0, String(links.rows[0].n));

    const privileges = await db.query(
      `select
         has_table_privilege('authenticated', 'public.tutor_knowledge_sections', 'SELECT') as student_select,
         has_table_privilege('anon', 'public.tutor_knowledge_sources', 'SELECT') as anon_select,
         has_table_privilege('service_role', 'public.tutor_knowledge_versions', 'SELECT') as service_select`,
    );
    check(
      "browser and service roles have no table grant on tutor knowledge",
      privileges.rows[0].student_select === false &&
        privileges.rows[0].anon_select === false &&
        privileges.rows[0].service_select === false,
      JSON.stringify(privileges.rows[0]),
    );

    const draft = await save(db, EDITOR, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", [
      { sectionLabel: "Leaves", pageStart: 2, pageEnd: 3, bodyText: "Plants make food using light in their leaves. ALPHAMARKER is a synthetic marker." },
    ], STAFF_NOTE);
    check("editor can save a draft", draft.ok && draft.data.status === "draft" && draft.data.versionNumber === 1, JSON.stringify(draft.data || draft.error));
    const sourceId = draft.data?.sourceId;
    const versionId = draft.data?.versionId;

    const before = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "ALPHAMARKER");
    check(
      "draft text is not retrieved",
      before.ok && before.data.reason === "no_approved_match" && before.data.passages.length === 0,
      JSON.stringify(before.data || before.error),
    );

    const plantRevision = draft.data?.contentSha256;
    const editorApprove = await approve(db, EDITOR, versionId, plantRevision);
    check("editor without publish cannot approve", !editorApprove.ok && String(editorApprove.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(editorApprove));
    const viewerSave = await save(db, VIEWER, null, "GH", "wassce", MATHS, "shs", "en", "Viewer must not save", "teaching_explanation", [
      { sectionLabel: "No", pageStart: 1, pageEnd: 1, bodyText: "This draft must not be stored." },
    ]);
    check("viewer cannot save a source", !viewerSave.ok && String(viewerSave.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(viewerSave));
    const viewerRead = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [versionId], ["uuid"]);
    check(
      "viewer can read the draft, including the staff note and pages",
      viewerRead.ok && viewerRead.data.status === "draft" && viewerRead.data.provenanceNote === STAFF_NOTE && viewerRead.data.sections[0].pageStart === 2,
      JSON.stringify(viewerRead.data || viewerRead.error),
    );
    const studentRead = await rpc(db, ADA, "admin_read_tutor_knowledge_version", [versionId], ["uuid"]);
    const studentApprove = await approve(db, ADA, versionId, plantRevision);
    check(
      "student cannot read or approve a source",
      !studentRead.ok && String(studentRead.error).includes("TUTOR_FORBIDDEN") && !studentApprove.ok && String(studentApprove.error).includes("TUTOR_FORBIDDEN"),
      JSON.stringify({ studentRead, studentApprove }),
    );
    const studentTable = await as(db, ADA, "select count(*)::int as n from public.tutor_knowledge_sections");
    check("student select on tutor sections is denied", !studentTable.ok, JSON.stringify(studentTable));

    const concurrentSection = (body) => [{ sectionLabel: "Lock", pageStart: 1, pageEnd: 1, bodyText: body }];
    const concurrentTitle = "Synthetic concurrency note";
    const originalBody = "Concurrent draft sentence CONCURRENTONE stays until a matching revision is saved.";
    const first = await save(db, EDITOR, null, "GH", "wassce", MATHS, "shs", "en", concurrentTitle, "teaching_explanation", concurrentSection(originalBody), "First concurrent staff note");
    check(
      "a concurrent draft stores a revision of its sections and provenance",
      first.ok && /^[a-f0-9]{64}$/.test(first.data?.contentSha256),
      JSON.stringify(first.data || first.error),
    );
    const concurrentSource = first.data?.sourceId;
    const concurrentVersion = first.data?.versionId;
    const hash1 = first.data?.contentSha256;

    await dbLock.query("begin");
    await dbLock.query("select id from public.tutor_knowledge_versions where id = $1 for update", [concurrentVersion]);
    const waitingApproval = approve(db, PUBLISHER, concurrentVersion, hash1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const waitingLocks = await dbLock.query(
      `select c.relname, l.locktype, l.mode, l.granted
       from pg_locks l
       join pg_class c on c.oid = l.relation
       where l.pid in (
         select a.pid from pg_stat_activity a
         where a.datname = current_database()
           and a.pid <> pg_backend_pid()
           and a.wait_event_type = 'Lock'
       )
         and c.relname in ('tutor_knowledge_sources', 'tutor_knowledge_versions')`,
    );
    check(
      "approval locks the source before it waits for the version",
      waitingLocks.rows.some((row) => row.relname === "tutor_knowledge_sources" && row.granted === true && row.mode !== "AccessShareLock"),
      JSON.stringify(waitingLocks.rows),
    );
    const orderApprove = await waitingApproval;
    await dbLock.query("rollback");
    check(
      "approval waiting behind the version lock returns TUTOR_BUSY",
      !orderApprove.ok && orderApprove.code === "P0001" && String(orderApprove.error).includes("TUTOR_BUSY") && !String(orderApprove.error).includes("40P01"),
      JSON.stringify(orderApprove),
    );

    async function holdConcurrent() {
      await dbLock.query("begin");
      await dbLock.query("select id from public.tutor_knowledge_sources where id = $1 for update", [concurrentSource]);
      await dbLock.query("select id from public.tutor_knowledge_versions where id = $1 for update", [concurrentVersion]);
    }
    await holdConcurrent();
    const busySaveStarted = Date.now();
    const busySave = await save(
      db,
      EDITOR2,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection("This save must not land while the source is locked. CONCURRENTBLOCKED"),
      "First concurrent staff note",
      hash1,
    );
    const busySaveMs = Date.now() - busySaveStarted;
    await dbLock.query("rollback");
    check(
      "a save blocked by approval locks returns TUTOR_BUSY",
      !busySave.ok && busySave.code === "P0001" && String(busySave.error).includes("TUTOR_BUSY") && busySaveMs < 8000,
      JSON.stringify({ busySave, busySaveMs }),
    );

    await holdConcurrent();
    const busyApproveStarted = Date.now();
    const busyApprove = await approve(db, PUBLISHER, concurrentVersion, hash1);
    const busyApproveMs = Date.now() - busyApproveStarted;
    await dbLock.query("rollback");
    check(
      "an approval blocked by the source lock returns TUTOR_BUSY",
      !busyApprove.ok && busyApprove.code === "P0001" && String(busyApprove.error).includes("TUTOR_BUSY") && busyApproveMs < 8000,
      JSON.stringify({ busyApprove, busyApproveMs }),
    );
    const unchanged = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [concurrentVersion], ["uuid"]);
    check(
      "a busy save or approval leaves the reviewed draft unchanged",
      unchanged.ok &&
        unchanged.data.status === "draft" &&
        unchanged.data.contentSha256 === hash1 &&
        unchanged.data.sections[0].bodyText.includes("CONCURRENTONE") &&
        !unchanged.data.sections[0].bodyText.includes("CONCURRENTBLOCKED"),
      JSON.stringify(unchanged.data || unchanged.error),
    );

    const replacedBody = "Editor two replaced the draft. CONCURRENTTWO is the visible text.";
    const editorTwo = await save(
      db,
      EDITOR2,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection(replacedBody),
      "Second concurrent staff note",
      hash1,
    );
    check(
      "a second editor can save when they hold the current revision",
      editorTwo.ok && editorTwo.data.versionId === concurrentVersion && editorTwo.data.contentSha256 !== hash1,
      JSON.stringify(editorTwo.data || editorTwo.error),
    );
    const staleSave = await save(
      db,
      EDITOR,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection("Editor one stale overwrite STALEWRITE must not land."),
      "First concurrent staff note",
      hash1,
    );
    const nullSave = await save(
      db,
      EDITOR,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection("A missing revision must not replace the draft. NULLWRITE"),
      "First concurrent staff note",
      null,
    );
    check(
      "two editors cannot save over a stale or missing revision",
      !staleSave.ok && staleSave.code === "P0001" && String(staleSave.error).includes("TUTOR_STALE") &&
        !nullSave.ok && nullSave.code === "P0001" && String(nullSave.error).includes("TUTOR_STALE"),
      JSON.stringify({ staleSave, nullSave }),
    );
    const missing = await save(
      db,
      EDITOR,
      null,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      "Synthetic missing draft",
      "teaching_explanation",
      concurrentSection("A revision cannot create a draft that is not there."),
      null,
      hash1,
    );
    const missingCount = await db.query("select count(*)::int as n from public.tutor_knowledge_sources where document_title = 'Synthetic missing draft'");
    check(
      "a revision for a draft that does not exist is refused and stores nothing",
      !missing.ok && String(missing.error).includes("TUTOR_STALE") && missingCount.rows[0].n === 0,
      JSON.stringify({ missing, count: missingCount.rows[0].n }),
    );
    const afterStale = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [concurrentVersion], ["uuid"]);
    check(
      "stale saves leave the second editor's sections and staff note",
      afterStale.ok &&
        afterStale.data.contentSha256 === editorTwo.data.contentSha256 &&
        afterStale.data.provenanceNote === "Second concurrent staff note" &&
        afterStale.data.sections[0].bodyText.includes("CONCURRENTTWO") &&
        !afterStale.data.sections[0].bodyText.includes("STALEWRITE") &&
        !afterStale.data.sections[0].bodyText.includes("NULLWRITE"),
      JSON.stringify(afterStale.data || afterStale.error),
    );
    const staleApprove = await approve(db, PUBLISHER, concurrentVersion, hash1);
    const stillDraft = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [concurrentVersion], ["uuid"]);
    check(
      "approval after the draft changes is refused and does not approve",
      !staleApprove.ok && staleApprove.code === "P0001" && String(staleApprove.error).includes("TUTOR_STALE") &&
        stillDraft.ok && stillDraft.data.status === "draft" && stillDraft.data.sections[0].bodyText.includes("CONCURRENTTWO"),
      JSON.stringify({ staleApprove, stillDraft: stillDraft.data || stillDraft.error }),
    );

    const noteOnly = await save(
      db,
      EDITOR2,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection(replacedBody),
      "Third concurrent staff note",
      editorTwo.data.contentSha256,
    );
    const staleNote = await approve(db, PUBLISHER, concurrentVersion, editorTwo.data.contentSha256);
    check(
      "a staff-note change is a new revision and the previous revision cannot be approved",
      noteOnly.ok && noteOnly.data.contentSha256 !== editorTwo.data.contentSha256 &&
        !staleNote.ok && String(staleNote.error).includes("TUTOR_STALE"),
      JSON.stringify({ noteOnly: noteOnly.data || noteOnly.error, staleNote }),
    );
    const uriOnly = await save(
      db,
      EDITOR2,
      concurrentSource,
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      concurrentTitle,
      "teaching_explanation",
      concurrentSection(replacedBody),
      "Third concurrent staff note",
      noteOnly.data.contentSha256,
      "https://example.com/tutor-source-revised",
    );
    const staleUri = await approve(db, PUBLISHER, concurrentVersion, noteOnly.data.contentSha256);
    const beforeExact = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [concurrentVersion], ["uuid"]);
    check(
      "a source-address change is a new revision and is not approved unseen",
      uriOnly.ok && uriOnly.data.contentSha256 !== noteOnly.data.contentSha256 &&
        !staleUri.ok && String(staleUri.error).includes("TUTOR_STALE") &&
        beforeExact.ok && beforeExact.data.status === "draft" && beforeExact.data.sourceUri === "https://example.com/tutor-source-revised",
      JSON.stringify({ uriOnly: uriOnly.data || uriOnly.error, staleUri, beforeExact: beforeExact.data || beforeExact.error }),
    );
    const exact = await approve(db, PUBLISHER, concurrentVersion, uriOnly.data.contentSha256);
    const rewritten = await db.query(
      "update public.tutor_knowledge_sections set body_text = 'rewritten after the concurrent approval' where version_id = $1",
      [concurrentVersion],
    ).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check(
      "the exact reviewed revision can be approved and then stays immutable",
      exact.ok && exact.data.status === "approved" && exact.data.contentSha256 === uriOnly.data.contentSha256 &&
        !rewritten.ok && rewritten.error.includes("TUTOR_IMMUTABLE"),
      JSON.stringify({ exact: exact.data || exact.error, rewritten }),
    );
    await holdConcurrent();
    const busyWithdraw = await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [concurrentVersion, "Busy withdrawal must not land"], ["uuid", "text"]);
    await dbLock.query("rollback");
    const stillApproved = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [concurrentVersion], ["uuid"]);
    check(
      "withdrawal uses the same lock and a busy withdrawal leaves the approved text",
      !busyWithdraw.ok && busyWithdraw.code === "P0001" && String(busyWithdraw.error).includes("TUTOR_BUSY") &&
        stillApproved.ok && stillApproved.data.status === "approved" && stillApproved.data.sections[0].bodyText.includes("CONCURRENTTWO"),
      JSON.stringify({ busyWithdraw, stillApproved: stillApproved.data || stillApproved.error }),
    );
    const withdrawnConcurrent = await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [concurrentVersion, "Concurrency fixture is finished"], ["uuid", "text"]);
    const concurrentGone = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "CONCURRENTTWO");
    check(
      "the concurrency source can be withdrawn and then leaves retrieval",
      withdrawnConcurrent.ok && withdrawnConcurrent.data.status === "withdrawn" && concurrentGone.ok && concurrentGone.data.passages.length === 0,
      JSON.stringify({ withdrawnConcurrent: withdrawnConcurrent.data || withdrawnConcurrent.error, concurrentGone: concurrentGone.data || concurrentGone.error }),
    );

    const approved = await approve(db, PUBLISHER, versionId, plantRevision);
    check("publisher can approve the draft", approved.ok && approved.data.status === "approved", JSON.stringify(approved.data || approved.error));

    const hit = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "plants food light");
    const hitText = joined(hit.data);
    check(
      "approved retrieval returns the section, pages and provenance",
      hit.ok &&
        hit.data.method === "lexical_overlap_v1" &&
        hit.data.semanticSearch === false &&
        hit.data.passages.length === 1 &&
        hit.data.passages[0].role === "reference" &&
        hit.data.passages[0].pageStart === 2 &&
        hit.data.passages[0].pageEnd === 3 &&
        hit.data.passages[0].sectionLabel === "Leaves" &&
        hit.data.passages[0].documentTitle === "Synthetic plant note" &&
        hit.data.passages[0].provenanceLabel === PROVENANCE &&
        hit.data.passages[0].versionNumber === 1 &&
        hit.data.passages[0].text.includes("ALPHAMARKER"),
      hitText,
    );
    check(
      "retrieval does not include staff notes, identity or assessment secrets",
      !hitText.includes(STAFF_NOTE) &&
        !hitText.includes("example.com") &&
        !hitText.includes("ada053") &&
        !hitText.includes("Mensah") &&
        !hitText.includes("SECRET_ANSWER_KEY_ORANGE") &&
        !hitText.includes("PRIVATE_MARKING_GUIDE_VIOLET") &&
        !hitText.includes("UNAPPROVED_SUGGESTION_AMBER") &&
        !hitText.includes("PRIVATE_EXPLANATION_SHOULD_NOT_LEAK"),
      hitText,
    );

    const paraphrase = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "chlorophyll");
    check("a word that is not in the section does not match", paraphrase.ok && paraphrase.data.reason === "no_approved_match", JSON.stringify(paraphrase.data));
    const empty = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "the and for");
    check(
      "stop words alone do not return every section",
      empty.ok && empty.data.reason === "empty_query" && empty.data.passages.length === 0 && !joined(empty.data).includes("ALPHAMARKER"),
      JSON.stringify(empty.data),
    );
    const tooLong = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "plants ".repeat(120));
    check("an over-long query is rejected", !tooLong.ok && String(tooLong.error).includes("TUTOR_QUERY_TOO_LONG"), JSON.stringify(tooLong));

    const unentitled = await retrieve(db, KOFI, "GH", "wassce", MATHS, "shs", "en", "plants food light");
    check(
      "a student without an entitlement receives no passages",
      unentitled.ok && unentitled.data.entitled === false && unentitled.data.passages.length === 0 && !joined(unentitled.data).includes("ALPHAMARKER"),
      JSON.stringify(unentitled.data),
    );
    const inactive = await retrieve(db, INACTIVE, "GH", "wassce", MATHS, "shs", "en", "plants");
    check("an inactive student cannot retrieve", !inactive.ok && String(inactive.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(inactive));

    await db.query("begin");
    await db.query("set local role anon");
    let anonDenied = false;
    try {
      await db.query("select public.tutor_retrieve_knowledge('GH', 'wassce', $1, 'shs', 'en', 'plants', null)", [MATHS]);
    } catch (error) {
      anonDenied = /permission denied/i.test(error.message);
    }
    await db.query("rollback");
    check("anonymous role cannot execute retrieval", anonDenied);

    await db.query("begin");
    await db.query("set local role service_role");
    let serviceDenied = false;
    try {
      await db.query("select count(*) from public.tutor_knowledge_sections");
    } catch (error) {
      serviceDenied = /permission denied/i.test(error.message);
    }
    await db.query("rollback");
    check("service role cannot select tutor sections", serviceDenied);

    const directApproved = await db.query(
      `insert into public.tutor_knowledge_versions (
         source_id, version_number, status, provenance_label, content_sha256, approved_by, approved_at
       ) values ($1, 9, 'approved', $2, repeat('c', 64), $3, now())`,
      [sourceId, PROVENANCE, PUBLISHER],
    ).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("a direct insert cannot create an approved version", !directApproved.ok && directApproved.error.includes("TUTOR_INVALID"), JSON.stringify(directApproved));

    const directEdit = await db.query(
      "update public.tutor_knowledge_sections set body_text = 'rewritten after approval' where version_id = $1",
      [versionId],
    ).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("approved section text cannot be rewritten", !directEdit.ok && directEdit.error.includes("TUTOR_IMMUTABLE"), JSON.stringify(directEdit));

    const second = await save(db, EDITOR, sourceId, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", [
      { sectionLabel: "Roots", pageStart: 8, pageEnd: 9, bodyText: "Roots take in water from soil. BETAMARKER is the later synthetic marker." },
    ]);
    check("a later save creates version 2 as a draft", second.ok && second.data.versionNumber === 2, JSON.stringify(second.data || second.error));
    const blocked = await approve(db, PUBLISHER, second.data.versionId, second.data.contentSha256);
    check("a second approved version is refused while the first remains approved", !blocked.ok && String(blocked.error).includes("TUTOR_APPROVED_EXISTS"), JSON.stringify(blocked));
    const betaEarly = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "BETAMARKER");
    check("the unapproved later version is not retrieved", betaEarly.ok && betaEarly.data.passages.length === 0, JSON.stringify(betaEarly.data));

    const withdrawn = await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [versionId, "Replaced by a later checked version"], ["uuid", "text"]);
    check("publisher can withdraw the approved version", withdrawn.ok && withdrawn.data.status === "withdrawn", JSON.stringify(withdrawn.data || withdrawn.error));
    const afterWithdraw = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "ALPHAMARKER");
    check("withdrawal removes that version from retrieval", afterWithdraw.ok && afterWithdraw.data.passages.length === 0, JSON.stringify(afterWithdraw.data));
    const approvedTwo = await approve(db, PUBLISHER, second.data.versionId, second.data.contentSha256);
    check("version 2 can be approved after version 1 is withdrawn", approvedTwo.ok && approvedTwo.data.status === "approved", JSON.stringify(approvedTwo.data || approvedTwo.error));
    const current = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "BETAMARKER");
    const oldVersion = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "plants", 1);
    const newVersion = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "BETAMARKER", 2);
    check(
      "retrieval follows the approved version and does not fall back",
      current.ok && current.data.passages.length === 1 && current.data.passages[0].versionNumber === 2 && current.data.passages[0].pageStart === 8 &&
        oldVersion.ok && oldVersion.data.passages.length === 0 &&
        newVersion.ok && newVersion.data.passages[0].text.includes("BETAMARKER") && !newVersion.data.passages[0].text.includes("ALPHAMARKER"),
      JSON.stringify({ current: current.data, oldVersion: oldVersion.data, newVersion: newVersion.data }),
    );

    async function isolated(title, kind, country, curriculum, subject, level, language, body, query, expectCountry = country) {
      const stored = await save(db, PUBLISHER, null, country, curriculum, subject, level, language, title, kind, [
        { sectionLabel: "Section", pageStart: 5, pageEnd: 6, bodyText: body },
      ]);
      if (!stored.ok) return stored;
      const published = await approve(db, PUBLISHER, stored.data.versionId, stored.data.contentSha256);
      if (!published.ok) return published;
      const wrong = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", query);
      const right = await retrieve(db, ADA, expectCountry, curriculum, subject, level, language, query);
      return { stored, published, wrong, right };
    }

    const syllabus = await isolated(
      "Synthetic plant objective",
      "syllabus_objective",
      "GH",
      "wassce",
      MATHS,
      "shs",
      "en",
      "Learners should describe how plants make food. This objective is not an explanation.",
      "objective",
    );
    check(
      "a syllabus objective is stored and cited with its own kind and pages",
      syllabus.right?.ok &&
        syllabus.right.data.passages.length === 1 &&
        syllabus.right.data.passages[0].resourceKind === "syllabus_objective" &&
        syllabus.right.data.passages[0].pageStart === 5 &&
        syllabus.right.data.passages[0].pageEnd === 6,
      JSON.stringify(syllabus.right?.data || syllabus.error || syllabus),
    );

    const nigeria = await isolated("Synthetic Nigeria fractions", "teaching_explanation", "NG", "wassce", MATHS, "shs", "en", "Nigerian synthetic fractions sit on a number line.", "fractions", "NG");
    check(
      "Ghana retrieval does not return a Nigeria source",
      nigeria.wrong?.ok && nigeria.wrong.data.passages.length === 0 && nigeria.right?.data.passages.length === 1 && nigeria.right.data.passages[0].countryCode === "NG",
      JSON.stringify({ wrong: nigeria.wrong?.data, right: nigeria.right?.data }),
    );
    const english = await isolated("Synthetic english comprehension", "teaching_explanation", "GH", "wassce", ENGLISH, "shs", "en", "Synthetic comprehension passage about market letters.", "comprehension");
    check(
      "mathematics retrieval does not return an English source",
      english.wrong?.ok && english.wrong.data.passages.length === 0 && english.right?.data.passages[0].subjectId === ENGLISH,
      JSON.stringify({ wrong: english.wrong?.data, right: english.right?.data }),
    );
    const bece = await isolated("Synthetic BECE numbers", "teaching_explanation", "GH", "bece", MATHS, "shs", "en", "BECE synthetic counting uses bundles of ten.", "bundles");
    check(
      "WASSCE retrieval does not return a BECE source",
      bece.wrong?.ok && bece.wrong.data.passages.length === 0 && bece.right?.data.passages[0].curriculumCode === "bece",
      JSON.stringify({ wrong: bece.wrong?.data, right: bece.right?.data }),
    );
    const jhs = await isolated("Synthetic JHS integers", "teaching_explanation", "GH", "wassce", MATHS, "jhs", "en", "JHS synthetic integers include negative values.", "integers");
    check(
      "SHS retrieval does not return a JHS source",
      jhs.wrong?.ok && jhs.wrong.data.passages.length === 0 && jhs.right?.data.passages[0].levelCode === "jhs",
      JSON.stringify({ wrong: jhs.wrong?.data, right: jhs.right?.data }),
    );
    const french = await isolated("Note synthetique plantes", "teaching_explanation", "GH", "wassce", MATHS, "shs", "fr", "Les plantes produisent la nourriture avec la lumiere dans les feuilles.", "plantes");
    check(
      "English retrieval does not return a French source",
      french.wrong?.ok && french.wrong.data.passages.length === 0 && french.right?.data.passages[0].languageCode === "fr",
      JSON.stringify({ wrong: french.wrong?.data, right: french.right?.data }),
    );

    const overlap = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic overlap note", "teaching_explanation",
      [0, 1, 2, 3, 4].map((index) => ({
        sectionLabel: `Part ${index + 1}`,
        pageStart: index + 1,
        pageEnd: index + 1,
        bodyText: index === 4 ? "Sharedtoken OMITTED_MARKER discusses rainfall." : `Sharedtoken section ${index} discusses rainfall patterns.`,
      })),
    );
    await approve(db, PUBLISHER, overlap.data.versionId, overlap.data.contentSha256);
    const capped = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "sharedtoken");
    check(
      "retrieval keeps four passages and says more matches were omitted",
      capped.ok && capped.data.matchesOmitted === true && capped.data.passages.length === 4 && !joined(capped.data).includes("OMITTED_MARKER"),
      JSON.stringify(capped.data),
    );

    const long = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic long note", "teaching_explanation", [
      { sectionLabel: "Long", pageStart: 12, pageEnd: 14, bodyText: `Longtoken ${"a".repeat(800)}` },
    ]);
    await approve(db, PUBLISHER, long.data.versionId, long.data.contentSha256);
    const clipped = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "longtoken");
    check(
      "a long section is clipped without changing its page reference",
      clipped.ok && clipped.data.passages[0].truncated === true && clipped.data.passages[0].text.length === 700 && clipped.data.passages[0].pageStart === 12 && clipped.data.passages[0].pageEnd === 14,
      JSON.stringify({ length: clipped.data?.passages?.[0]?.text?.length, page: clipped.data?.passages?.[0] }),
    );

    const tokens = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic token cap", "teaching_explanation", [
      { sectionLabel: "Apple", pageStart: 1, pageEnd: 1, bodyText: "apple grows on a synthetic tree." },
      { sectionLabel: "Zebra", pageStart: 2, pageEnd: 2, bodyText: "zebra grazes on a synthetic plain." },
    ]);
    await approve(db, PUBLISHER, tokens.data.versionId, tokens.data.contentSha256);
    const truncated = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "apple banana cherry delta echo foxtrot golf hotel india juliet kilo lima zebra");
    check(
      "a long query keeps the longest words, so apple and zebra both match",
      truncated.ok && truncated.data.queryTruncated === true && truncated.data.passages.length === 2 &&
        truncated.data.passages.map((passage) => passage.sectionLabel).sort().join(",") === "Apple,Zebra",
      JSON.stringify(truncated.data),
    );

    const late = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic late quadratic", "teaching_explanation", [
      { sectionLabel: "Formula", pageStart: 41, pageEnd: 42, bodyText: `${"padding ".repeat(120)}QUADRATIC_MARKER sits under the square root.` },
    ]);
    await approve(db, PUBLISHER, late.data.versionId, late.data.contentSha256);
    const lateHit = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "quadratic");
    check(
      "an excerpt is taken around the matched words and keeps the stored page",
      lateHit.ok && lateHit.data.passages.some((passage) => passage.text.includes("QUADRATIC_MARKER") && passage.pageStart === 41 && passage.pageEnd === 42),
      JSON.stringify(lateHit.data || lateHit.error),
    );

    const math = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic math identity", "teaching_explanation", [
      { sectionLabel: "Identity", pageStart: 7, pageEnd: 8, bodyText: "The identity uses x^2 and pi in this synthetic note." },
    ]);
    await approve(db, PUBLISHER, math.data.versionId, math.data.contentSha256);
    const pi = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "pi");
    const power = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "x^2");
    check(
      "short mathematical forms pi and x^2 match the stored wording",
      pi.ok && pi.data.passages.some((passage) => passage.text.includes("pi") && passage.pageStart === 7) &&
        power.ok && power.data.passages.some((passage) => passage.text.includes("x^2") && passage.pageStart === 7),
      JSON.stringify({ pi: pi.data || pi.error, power: power.data || power.error }),
    );

    const decoyPad = "padding ".repeat(120);
    const excerptOf = async (body, query) => {
      const out = await db.query(
        "select public.tutor_knowledge_excerpt($1, public.tutor_knowledge_tokens($2)) as value",
        [body, query],
      );
      return out.rows[0].value;
    };
    const piWindow = await excerptOf(`TOPIC_DECOY topic begins this section. ${decoyPad}REAL_PI uses pi here.`, "pi");
    const powerWindow = await excerptOf(`X20_DECOY x20 begins this section. ${decoyPad}REAL_POWER shows x^2 now.`, "x^2");
    const superWindow = await excerptOf(`X20_DECOY x20 begins this section. ${decoyPad}REAL_SUPER shows x² now.`, "x²");
    const pluralWindow = await excerptOf(`PLANTATION_DECOY plantation begins this section. ${decoyPad}REAL_PLURAL many plants grow.`, "plant");
    const headingWindow = await excerptOf(`OPENING_FILLER ${decoyPad}LATE_SHOULD_STAY_OUT`, "discriminant");
    check(
      "pi, x^2, x² and a plural use the complete token beyond the opening decoy",
      piWindow.text.includes("REAL_PI") && piWindow.text.includes(" pi ") && !piWindow.text.includes("TOPIC_DECOY") && piWindow.text.length <= 700 &&
        powerWindow.text.includes("x^2") && powerWindow.text.includes("REAL_POWER") && !powerWindow.text.includes("X20_DECOY") && powerWindow.text.length <= 700 &&
        superWindow.text.includes("x²") && superWindow.text.includes("REAL_SUPER") && !superWindow.text.includes("X20_DECOY") &&
        pluralWindow.text.includes("plants") && pluralWindow.text.includes("REAL_PLURAL") && !pluralWindow.text.includes("PLANTATION_DECOY") &&
        headingWindow.text.startsWith("OPENING_FILLER") && !headingWindow.text.includes("LATE_SHOULD_STAY_OUT") && headingWindow.text.length === 700 && headingWindow.truncated === true,
      JSON.stringify({ piWindow, powerWindow, superWindow, pluralWindow, headingWindow }),
    );
    const piSource = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic pi window", "teaching_explanation", [
      { sectionLabel: "Constant", pageStart: 23, pageEnd: 24, bodyText: `TOPIC_DECOY topic begins this section. ${decoyPad}REAL_PI uses pi here.` },
    ]);
    await approve(db, PUBLISHER, piSource.data.versionId, piSource.data.contentSha256);
    const piPage = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "pi");
    check(
      "the pi excerpt keeps the stored page and skips the earlier topic",
      piPage.ok && piPage.data.passages.some((passage) => passage.pageStart === 23 && passage.pageEnd === 24 && passage.text.includes("REAL_PI") && !passage.text.includes("TOPIC_DECOY") && passage.text.length <= 700),
      JSON.stringify(piPage.data || piPage.error),
    );

    const plural = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "plant");
    check(
      "a trailing s still finds the stored word plants",
      plural.ok && plural.data.passages.some((passage) => /plants/i.test(passage.text)),
      JSON.stringify(plural.data || plural.error),
    );
    const sunshine = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "green organisms generate nutrients from sunshine");
    check(
      "a paraphrase with no shared words still does not match",
      sunshine.ok && sunshine.data.reason === "no_approved_match" && sunshine.data.passages.length === 0,
      JSON.stringify(sunshine.data || sunshine.error),
    );

    const withdrawnQuality = await save(db, PUBLISHER, null, "GH", "wassce", MATHS, "shs", "en", "Synthetic withdrawn quality", "teaching_explanation", [
      { sectionLabel: "Hidden", pageStart: 9, pageEnd: 9, bodyText: "WITHDRAWNQUALITY must stay out of retrieval." },
    ]);
    await approve(db, PUBLISHER, withdrawnQuality.data.versionId, withdrawnQuality.data.contentSha256);
    await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [withdrawnQuality.data.versionId, "Quality fixture is withdrawn"], ["uuid", "text"]);
    const afterQualityWithdraw = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "withdrawnquality");
    check(
      "a withdrawn source is absent after the quality rules",
      afterQualityWithdraw.ok && afterQualityWithdraw.data.passages.length === 0 && !joined(afterQualityWithdraw.data).includes("WITHDRAWNQUALITY"),
      JSON.stringify(afterQualityWithdraw.data || afterQualityWithdraw.error),
    );

    const otherCountry = await save(db, PUBLISHER, null, "NG", "wassce", MATHS, "shs", "en", "Synthetic nigeria quality", "teaching_explanation", [
      { sectionLabel: "Hidden", pageStart: 3, pageEnd: 3, bodyText: "NIGERIAQUALITY must stay in its own country." },
    ]);
    await approve(db, PUBLISHER, otherCountry.data.versionId, otherCountry.data.contentSha256);
    const wrongCountry = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", "nigeriaquality");
    check(
      "another country is not retrieved for the requested scope",
      wrongCountry.ok && wrongCountry.data.passages.length === 0 && !joined(wrongCountry.data).includes("NIGERIAQUALITY"),
      JSON.stringify(wrongCountry.data || wrongCountry.error),
    );

    const inactiveSource = await save(db, PUBLISHER, null, "GH", "wassce", INACTIVE_SUBJECT, "shs", "en", "Synthetic inactive subject", "teaching_explanation", [
      { sectionLabel: "Hidden", pageStart: 1, pageEnd: 1, bodyText: "Inactivetoken should not be retrieved." },
    ]);
    await approve(db, PUBLISHER, inactiveSource.data.versionId, inactiveSource.data.contentSha256);
    const hiddenSubject = await retrieve(db, ADA, "GH", "wassce", INACTIVE_SUBJECT, "shs", "en", "inactivetoken");
    check(
      "an inactive subject returns no passages",
      hiddenSubject.ok && hiddenSubject.data.reason === "subject_unavailable" && hiddenSubject.data.passages.length === 0,
      JSON.stringify(hiddenSubject.data),
    );

    for (const secret of ["SECRET_ANSWER_KEY_ORANGE", "PRIVATE_MARKING_GUIDE_VIOLET", "UNAPPROVED_SUGGESTION_AMBER", "Mensah"]) {
      const found = await retrieve(db, ADA, "GH", "wassce", MATHS, "shs", "en", secret);
      check(
        `retrieval does not search private material for ${secret}`,
        found.ok && found.data.passages.length === 0 && !joined(found.data).includes(secret),
        JSON.stringify(found.data || found.error),
      );
    }

    const usage = await db.query("select count(*)::int as n from public.ai_usage_logs");
    check("retrieval does not write an AI usage row", usage.rows[0].n === 0, String(usage.rows[0].n));

    const audits = await db.query(
      `select action, metadata::text as metadata
       from public.admin_audit_logs
       where action in ('save_tutor_knowledge_draft', 'approve_tutor_knowledge_version', 'withdraw_tutor_knowledge_version')
       order by created_at`,
    );
    const actions = new Set(audits.rows.map((row) => row.action));
    check(
      "save, approval and withdrawal are audited without the section text",
      actions.has("save_tutor_knowledge_draft") &&
        actions.has("approve_tutor_knowledge_version") &&
        actions.has("withdraw_tutor_knowledge_version") &&
        audits.rows.every((row) => !row.metadata.includes("ALPHAMARKER") && !row.metadata.includes("BETAMARKER") && !row.metadata.includes(STAFF_NOTE)),
      JSON.stringify(audits.rows.map((row) => row.action)),
    );

    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await dbLock.query("rollback").catch(() => undefined);
    await dbLock.end().catch(() => undefined);
    await db.end().catch(() => undefined);
    await postgres.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
