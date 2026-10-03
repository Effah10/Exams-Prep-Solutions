/**
 * Isolated verification for migration 023 (Import Centre staging).
 *   node scripts/local-023-verify/run.mjs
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
const port = 55456;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const ID = {
  editor: "23000000-0000-4000-8000-000000000002",
  editorB: "23000000-0000-4000-8000-000000000004",
  student: "23000000-0000-4000-8000-000000000005",
  subject: "23000000-0000-4000-8000-000000000010",
  topic: "23000000-0000-4000-8000-000000000020",
  paper: "23000000-0000-4000-8000-000000000030",
  batch: "23000000-0000-4000-8000-000000000040",
  batchB: "23000000-0000-4000-8000-000000000045",
  resetBatch: "23000000-0000-4000-8000-000000000046",
  item: "23000000-0000-4000-8000-000000000041",
  existingQ: "23000000-0000-4000-8000-000000000050",
  linkItem: "23000000-0000-4000-8000-000000000051",
};

const SHA = "a".repeat(64);

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};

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

function bulkCount(value) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "count" in value) return Number(value.count);
  return Number(value);
}

async function replay(db) {
  const storageStub = path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql");
  for (const file of fs.readdirSync(migrations).filter((n) => n.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await db.query(fs.readFileSync(storageStub, "utf8"));
    await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
  }
}

function workingJson() {
  return {
    questionText: "Sample?",
    options: [
      { label: "A", text: "One" },
      { label: "B", text: "Two" },
    ],
    correctOptionLabel: "B",
    explanation: "Because B.",
    topicId: null,
    difficulty: null,
    sourceLabel: "1.",
  };
}

function extractedCandidate() {
  return {
    sequence: 1,
    sourceNumber: 1,
    questionText: "Sample?",
    reviewStatus: "needs_confirmation",
    answer: { status: "candidate", label: "B", optionIndex: 1 },
    options: [
      { label: "A", text: "One" },
      { label: "B", text: "Two" },
    ],
  };
}

async function insertItemInternal(db, row) {
  await db.query("begin");
  try {
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    await db.query(
      `insert into public.import_batch_items (
        id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, duplicate_matches, warnings
      ) values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, coalesce($9::jsonb, '[]'::jsonb), coalesce($10::jsonb, '[]'::jsonb))`,
      [
        row.id,
        row.batchId,
        row.sequence,
        row.sourceNumber,
        JSON.stringify(row.extracted ?? {}),
        JSON.stringify(row.working ?? workingJson()),
        row.answerConfirmed ?? false,
        row.reviewState ?? "pending",
        row.duplicateMatches ? JSON.stringify(row.duplicateMatches) : null,
        row.warnings ? JSON.stringify(row.warnings) : null,
      ],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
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
  await admin.query(`create database eps_023 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_023" });
  await db.connect();
  await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await db.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  await replay(db);

  const svc = async (sql, params = []) => {
    const out = await as(db, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
    return out;
  };
  await db.query(
    `insert into auth.users (id, email) values ($1, 'editor023@test'), ($2, 'editor023b@test'), ($3, 'student023@test') on conflict do nothing`,
    [ID.editor, ID.editorB, ID.student],
  );
  await db.query(`update public.profiles set role = 'admin' where id = any($1::uuid[])`, [[ID.editor, ID.editorB]]);
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.editor]);
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.editorB]);
  await db.query(
    `insert into public.subjects (id, name, slug, is_core, is_active, display_order)
     values ($1, 'Import Subject', 'import-subject', true, true, 1)`,
    [ID.subject],
  );
  await db.query(
    `insert into public.topics (id, subject_id, name, slug, is_active, display_order)
     values ($1, $2, 'Governance', 'governance', true, 1)`,
    [ID.topic, ID.subject],
  );
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number, paper_type, expected_question_count, duration_minutes, status, created_by, updated_by)
     values ($1, $2, 'Import Subject · 2022 · Objective', 'WAEC', 'WASSCE', 2022, '1', 'objective', 50, 60, 'draft', $3, $3)`,
    [ID.paper, ID.subject, ID.editor],
  );

  const extracted = extractedCandidate();
  const working = workingJson();
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'sample.docx', 1200, $4, $3, '{}'::jsonb)`,
    [ID.batch, ID.editor, ID.paper, SHA],
  );
  check(
    "trusted insert RPC seeds items",
    (await rpc(db, ID.editor, "admin_insert_import_batch_items", [
      ID.batch,
      JSON.stringify([{
        sequence: 1,
        source_number: 1,
        extracted,
        working,
        answer_candidate: extracted.answer,
        warnings: [],
      }]),
    ], ["uuid", "jsonb"])).ok,
  );
  const seeded = await db.query(`select id from public.import_batch_items where batch_id = $1 and sequence = 1`, [ID.batch]);
  const itemId = seeded.rows[0]?.id;
  const forgedInsert = await as(
    db,
    ID.editor,
    `insert into public.import_batch_items (batch_id, sequence, extracted, working, saved_question_id, review_state, answer_confirmed)
     values ($1, 99, '{}'::jsonb, '{}'::jsonb, gen_random_uuid(), 'saved', true) returning id`,
    [ID.batch],
  );
  check("fabricated item insert blocked", !forgedInsert.ok || forgedInsert.rowCount === 0);

  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    itemId,
    (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [itemId])).rows[0].stamp,
    JSON.stringify(working),
    "approved",
    null,
    null,
    true,
    "approved",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);

  const reg = await db.query(`select to_regclass('public.import_batches') as batches, to_regclass('public.import_batch_items') as items`);
  check("import tables exist", Boolean(reg.rows[0]?.batches && reg.rows[0]?.items));
  const studentRead = await as(db, ID.student, `select id from public.import_batches`);
  check("student cannot read import_batches", studentRead.ok && studentRead.rows.length === 0);
  check("editor can select own batch", (await as(db, ID.editor, `select id from public.import_batches where id = $1`, [ID.batch])).rows?.length === 1);

  const directUpdate = await as(
    db,
    ID.editor,
    `update public.import_batch_items set extracted = '{"tampered":true}'::jsonb where id = $1 returning id`,
    [itemId],
  );
  check("direct item update blocked", !directUpdate.ok || directUpdate.rowCount === 0);
  const tampered = await db.query(`select extracted from public.import_batch_items where id = $1`, [itemId]);
  check("extracted json stays immutable", !tampered.rows[0]?.extracted?.tampered);

  const stampRow = await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [itemId]);
  const stamp = stampRow.rows[0].stamp;
  const updated = await rpc(db, ID.editor, "admin_update_import_batch_item", [
    itemId,
    stamp,
    JSON.stringify({ ...working, questionText: "Edited once" }),
    "approved",
    null,
    null,
    true,
    "correction",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check("controlled item update returns new timestamp", updated.ok && updated.data);
  const history = await db.query(`select review_history from public.import_batch_items where id = $1`, [itemId]);
  const last = history.rows[0]?.review_history?.at(-1);
  check("review history actor generated server-side", last?.by === ID.editor && last?.kind === "correction");
  const stale = await rpc(db, ID.editor, "admin_update_import_batch_item", [
    itemId,
    stamp,
    JSON.stringify({ ...working, questionText: "Stale edit" }),
    "approved",
    null,
    null,
    true,
    null,
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check("stale expectedUpdatedAt rejected", !stale.ok);
  check(
    "stale update conflict is non-retryable P0001 IMPORT_CONFLICT (not 40001)",
    stale.code === "P0001" && String(stale.error).includes("IMPORT_CONFLICT"),
  );
  const staleResolve = await rpc(db, ID.editor, "admin_resolve_import_item_warning", [
    itemId,
    stamp,
    "manual_fix",
    null,
  ], ["uuid", "timestamptz", "text", "text"]);
  check(
    "stale warning resolve conflict is P0001 IMPORT_CONFLICT (not 40001)",
    staleResolve.code === "P0001" && String(staleResolve.error).includes("IMPORT_CONFLICT"),
  );
  const retryable = await db.query(
    `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosrc ~ '40001|40P01|serialization_failure|deadlock_detected'`,
  );
  check("no public function raises a retryable SQLSTATE", retryable.rows.length === 0);
  const lockTimeouts = await db.query(
    `select p.proname, coalesce(p.proconfig, '{}') as config from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any($1)`,
    [[
      "admin_reset_import_batch_items",
      "admin_refresh_import_batch_duplicates",
      "admin_update_import_batch_item",
      "admin_resolve_import_item_warning",
      "admin_bulk_confirm_import_answers",
      "admin_save_import_batch_item",
      "admin_remove_import_item",
      "admin_remove_import_batch",
    ]],
  );
  check(
    "row-locking import RPCs carry lock_timeout=5s",
    lockTimeouts.rows.length === 8 && lockTimeouts.rows.every((row) => row.config.includes("lock_timeout=5s")),
    JSON.stringify(lockTimeouts.rows),
  );
  {
    const blocker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_023" });
    await blocker.connect();
    await blocker.query("begin");
    await blocker.query("select 1 from public.import_batch_items where id = $1 for update", [itemId]);
    const fresh = (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [itemId])).rows[0].stamp;
    const started = Date.now();
    const blocked = await rpc(db, ID.editor, "admin_update_import_batch_item", [
      itemId,
      fresh,
      JSON.stringify(working),
      "pending",
      null,
      null,
      false,
      null,
      null,
    ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
    const waited = Date.now() - started;
    await blocker.query("rollback");
    await blocker.end();
    check(
      "update behind a held row lock fails fast with non-retryable 55P03",
      !blocked.ok && blocked.code === "55P03" && waited < 7000,
      `${blocked.code} after ${waited}ms`,
    );
  }

  const forgedDup = await db.query(
    `select to_regprocedure('public.admin_set_import_item_duplicate_matches(uuid,jsonb)') as fn`,
  );
  check("legacy duplicate setter RPC removed", !forgedDup.rows[0]?.fn);

  const editedWorking = { ...working, questionText: "Edited once" };
  const confirmStamp = (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [itemId])).rows[0].stamp;
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    itemId,
    confirmStamp,
    JSON.stringify(editedWorking),
    "approved",
    null,
    null,
    true,
    "answer_confirmed",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  const first = await rpc(db, ID.editor, "admin_save_import_batch_item", [itemId], ["uuid"]);
  check("save import item creates draft question", first.ok && first.data);
  const second = await rpc(db, ID.editor, "admin_save_import_batch_item", [itemId], ["uuid"]);
  check("save import item is idempotent", second.ok && second.data === first.data);

  const savedBeforeReset = await db.query(
    `select saved_question_id, review_history from public.import_batch_items where id = $1`,
    [itemId],
  );
  const blockedReset = await rpc(
    db,
    ID.editor,
    "admin_reset_import_batch_items",
    [ID.batch],
    ["uuid"],
  );
  check("re-extraction reset refuses a batch with saved items", !blockedReset.ok);
  const savedAfterReset = await db.query(
    `select saved_question_id, review_history from public.import_batch_items where id = $1`,
    [itemId],
  );
  check(
    "blocked reset preserves saved link and review history",
    savedAfterReset.rows[0]?.saved_question_id === savedBeforeReset.rows[0]?.saved_question_id &&
      JSON.stringify(savedAfterReset.rows[0]?.review_history) ===
        JSON.stringify(savedBeforeReset.rows[0]?.review_history),
  );

  await db.query(
    `insert into public.import_batches (
      id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary
    ) values ($1, $2, 'in_review', 'resettable.docx', 1200, repeat('c', 64), $3, '{}'::jsonb)`,
    [ID.resetBatch, ID.editor, ID.paper],
  );
  check(
    "reset fixture uses trusted insert RPC",
    (await rpc(db, ID.editor, "admin_insert_import_batch_items", [
      ID.resetBatch,
      JSON.stringify([{
        sequence: 1,
        source_number: 1,
        extracted,
        working,
        answer_candidate: extracted.answer,
        warnings: [],
      }]),
    ], ["uuid", "jsonb"])).ok,
  );
  check(
    "reset succeeds while no item is saved",
    (await rpc(db, ID.editor, "admin_reset_import_batch_items", [ID.resetBatch], ["uuid"])).ok,
  );
  const resetOutcome = await db.query(
    `select
       (select count(*)::integer from public.import_batch_items where batch_id = $1) as item_count,
       exists (
         select 1 from public.admin_audit_logs
         where action = 'import_reset_items'
           and entity_type = 'import_batches'
           and entity_id = $1
           and metadata ->> 'deletedItemCount' = '1'
       ) as audited`,
    [ID.resetBatch],
  );
  check(
    "permitted reset deletes unsaved items and is audited",
    resetOutcome.rows[0]?.item_count === 0 && resetOutcome.rows[0]?.audited === true,
  );

  const membership = await db.query(`select source_number, display_order from public.exam_paper_questions where paper_id = $1`, [ID.paper]);
  check("paper membership stores source number", membership.rows[0]?.source_number === 1);

  await insertItemInternal(db, {
    id: "23000000-0000-4000-8000-000000000052",
    batchId: ID.batch,
    sequence: 2,
    sourceNumber: 2,
    reviewState: "approved",
    answerConfirmed: false,
  });
  check(
    "unconfirmed item rejected",
    !(await rpc(db, ID.editor, "admin_save_import_batch_item", ["23000000-0000-4000-8000-000000000052"], ["uuid"])).ok,
  );

  await insertItemInternal(db, {
    id: "23000000-0000-4000-8000-000000000053",
    batchId: ID.batch,
    sequence: 3,
    sourceNumber: 3,
    working,
    reviewState: "approved",
    answerConfirmed: true,
    duplicateMatches: [{ questionId: ID.existingQ, preview: "Dup", kind: "exact" }],
  });
  check(
    "duplicate match without decision rejected",
    !(await rpc(db, ID.editor, "admin_save_import_batch_item", ["23000000-0000-4000-8000-000000000053"], ["uuid"])).ok,
  );

  await insertItemInternal(db, {
    id: "23000000-0000-4000-8000-000000000054",
    batchId: ID.batch,
    sequence: 4,
    sourceNumber: 4,
    working,
    reviewState: "approved",
    answerConfirmed: true,
    warnings: [{ code: "manual_fix", severity: "error", message: "blocked" }],
  });
  check(
    "blocking warning rejected on save",
    !(await rpc(db, ID.editor, "admin_save_import_batch_item", ["23000000-0000-4000-8000-000000000054"], ["uuid"])).ok,
  );
  const warnStamp = (await db.query(
    `select updated_at::text as stamp from public.import_batch_items where id = $1`,
    ["23000000-0000-4000-8000-000000000054"],
  )).rows[0].stamp;
  check(
    "resolve warning RPC succeeds",
    (await rpc(db, ID.editor, "admin_resolve_import_item_warning", [
      "23000000-0000-4000-8000-000000000054",
      warnStamp,
      "manual_fix",
      "Corrected in review",
    ], ["uuid", "timestamptz", "text", "text"])).ok,
  );
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    "23000000-0000-4000-8000-000000000054",
    (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, ["23000000-0000-4000-8000-000000000054"])).rows[0].stamp,
    JSON.stringify(working),
    "approved",
    null,
    null,
    true,
    "approved",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check(
    "resolved warning allows save",
    (await rpc(db, ID.editor, "admin_save_import_batch_item", ["23000000-0000-4000-8000-000000000054"], ["uuid"])).ok,
  );

  await db.query(
    `insert into public.questions (id, subject_id, topic_id, question_type, question_text, status)
     values ($1, $2, $3, 'objective', 'Sample?', 'draft')`,
    [ID.existingQ, ID.subject, ID.topic],
  );
  await db.query(
    `insert into public.question_options (
       question_id, option_label, option_text, is_correct, display_order
     ) values
       ($1, 'A', 'One', false, 1),
       ($1, 'B', 'Two', true, 2)`,
    [ID.existingQ],
  );
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, added_by)
     values ($1, $2, 17, 9, $3)`,
    [ID.paper, ID.existingQ, ID.editor],
  );
  await insertItemInternal(db, {
    id: ID.linkItem,
    batchId: ID.batch,
    sequence: 5,
    sourceNumber: 99,
    working,
    reviewState: "approved",
    answerConfirmed: true,
    duplicateMatches: [],
  });
  check(
    "duplicate refresh uses the actual RPC",
    (await rpc(db, ID.editor, "admin_refresh_import_batch_duplicates", [ID.batch], ["uuid"])).ok,
  );
  const refreshedMatches = await db.query(
    `select duplicate_matches from public.import_batch_items where id = $1`,
    [ID.linkItem],
  );
  const duplicateMatches = refreshedMatches.rows[0]?.duplicate_matches ?? [];
  const bankMatch = duplicateMatches.find(
    (match) => match.targetType === "bank_question" && match.questionId === ID.existingQ,
  );
  const peerMatch = duplicateMatches.find((match) => match.targetType === "import_item");
  check(
    "bank duplicate carries a real Question Bank id",
    Boolean(bankMatch && !bankMatch.itemId),
  );
  check(
    "pending batch duplicate carries itemId, not questionId",
    Boolean(peerMatch?.itemId && !peerMatch?.questionId && peerMatch.kind === "batch_exact"),
  );
  if (peerMatch) {
    const badPeerLink = await rpc(db, ID.editor, "admin_update_import_batch_item", [
      ID.linkItem,
      (await db.query(
        `select updated_at::text as stamp from public.import_batch_items where id = $1`,
        [ID.linkItem],
      )).rows[0].stamp,
      JSON.stringify(working),
      "approved",
      "link_existing",
      peerMatch.itemId,
      true,
      "duplicate_decision",
      peerMatch.itemId,
    ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
    check("pending duplicate cannot be linked as a bank question", !badPeerLink.ok);
  }
  check(
    "unsaved duplicate can be handled explicitly as a new question",
    (await rpc(db, ID.editor, "admin_update_import_batch_item", [
      ID.linkItem,
      (await db.query(
        `select updated_at::text as stamp from public.import_batch_items where id = $1`,
        [ID.linkItem],
      )).rows[0].stamp,
      JSON.stringify(working),
      "approved",
      "new",
      null,
      true,
      "duplicate_decision",
      "new",
    ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"])).ok,
  );
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    ID.linkItem,
    (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [ID.linkItem])).rows[0].stamp,
    JSON.stringify(working),
    "approved",
    "link_existing",
    ID.existingQ,
    true,
    "duplicate_decision",
    ID.existingQ,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);

  await rpc(db, ID.editor, "admin_insert_import_batch_items", [
    ID.batch,
    JSON.stringify([{
      sequence: 6,
      source_number: 6,
      extracted: extractedCandidate(),
      working,
      answer_candidate: extractedCandidate().answer,
      warnings: [],
    }]),
  ], ["uuid", "jsonb"]);
  const bulkId = (await db.query(`select id from public.import_batch_items where batch_id = $1 and sequence = 6`, [ID.batch])).rows[0].id;
  const bulkWorking = { ...working, options: [{ label: "A", text: "One" }, { label: "B", text: "Changed" }] };
  const bulkStamp = (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [bulkId])).rows[0].stamp;
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    bulkId,
    bulkStamp,
    JSON.stringify(bulkWorking),
    "pending",
    null,
    null,
    false,
    "correction",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check(
    "bulk confirm skips working mismatch",
    bulkCount((await rpc(db, ID.editor, "admin_bulk_confirm_import_answers", [ID.batch], ["uuid"])).data) === 0,
  );
  const bulkStamp2 = (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [bulkId])).rows[0].stamp;
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    bulkId,
    bulkStamp2,
    JSON.stringify(working),
    "pending",
    null,
    null,
    false,
    "correction",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check(
    "bulk confirm approves matching working copy",
    bulkCount((await rpc(db, ID.editor, "admin_bulk_confirm_import_answers", [ID.batch], ["uuid"])).data) >= 1,
  );

  await rpc(db, ID.editor, "admin_insert_import_batch_items", [
    ID.batch,
    JSON.stringify([{
      sequence: 7,
      source_number: 7,
      extracted: {
        ...extractedCandidate(),
        sequence: 7,
        sourceNumber: 7,
        questionText: "Which statement is true?",
      },
      working: {
        ...working,
        questionText: "Which statement is true?",
      },
      answer_candidate: extractedCandidate().answer,
      warnings: [],
    }]),
  ], ["uuid", "jsonb"]);
  const wordingId = (await db.query(
    `select id from public.import_batch_items where batch_id = $1 and sequence = 7`,
    [ID.batch],
  )).rows[0].id;
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    wordingId,
    (await db.query(
      `select updated_at::text as stamp from public.import_batch_items where id = $1`,
      [wordingId],
    )).rows[0].stamp,
    JSON.stringify({ ...working, questionText: "Which statement is not true?" }),
    "pending",
    null,
    null,
    false,
    "correction",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check(
    "bulk confirm rejects changed question wording",
    bulkCount((await rpc(db, ID.editor, "admin_bulk_confirm_import_answers", [ID.batch], ["uuid"])).data) === 0,
  );

  const mathExtracted = {
    ...extractedCandidate(),
    sequence: 8,
    sourceNumber: 8,
    questionText: "What is 2 + 2?",
  };
  const mathWorking = { ...working, questionText: "What is 2 + 2?" };
  await rpc(db, ID.editor, "admin_insert_import_batch_items", [
    ID.batch,
    JSON.stringify([{
      sequence: 8,
      source_number: 8,
      extracted: mathExtracted,
      working: mathWorking,
      answer_candidate: mathExtracted.answer,
      warnings: [],
    }]),
  ], ["uuid", "jsonb"]);
  const mathId = (await db.query(
    `select id from public.import_batch_items where batch_id = $1 and sequence = 8`,
    [ID.batch],
  )).rows[0].id;
  await rpc(db, ID.editor, "admin_update_import_batch_item", [
    mathId,
    (await db.query(
      `select updated_at::text as stamp from public.import_batch_items where id = $1`,
      [mathId],
    )).rows[0].stamp,
    JSON.stringify({ ...mathWorking, questionText: "What is 2 − 2?" }),
    "pending",
    null,
    null,
    false,
    "correction",
    null,
  ], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  check(
    "bulk confirm preserves meaningful + versus − punctuation",
    bulkCount((await rpc(db, ID.editor, "admin_bulk_confirm_import_answers", [ID.batch], ["uuid"])).data) === 0,
  );

  check(
    "link existing already on paper succeeds",
    (await rpc(db, ID.editor, "admin_save_import_batch_item", [ID.linkItem], ["uuid"])).ok,
  );
  const preserved = await db.query(
    `select source_number, display_order from public.exam_paper_questions where paper_id = $1 and question_id = $2`,
    [ID.paper, ID.existingQ],
  );
  check("link existing preserves paper numbering", preserved.rows[0]?.source_number === 17 && preserved.rows[0]?.display_order === 9);

  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'sample-b.docx', 1200, $3, $4, '{}'::jsonb)`,
    [ID.batchB, ID.editorB, SHA, ID.paper],
  );
  check(
    "second admin can open batch with same file hash",
    (await as(db, ID.editorB, `select id from public.import_batches where id = $1`, [ID.batchB])).rows?.length === 1,
  );
  check(
    "editors only see their own batches",
    (await as(db, ID.editorB, `select id from public.import_batches where id = $1`, [ID.batch])).rows?.length === 0,
  );

  const flowBatch = "23000000-0000-4000-8000-000000000070";
  const flowItem = "23000000-0000-4000-8000-000000000071";
  const skipItem = "23000000-0000-4000-8000-000000000072";
  const linkOnly = "23000000-0000-4000-8000-000000000073";
  const flowSha = "b".repeat(64);
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'flow.docx', 800, $3, $4, '{}'::jsonb)`,
    [flowBatch, ID.editor, flowSha, ID.paper],
  );
  const warn = [{ code: "missing_explanation", severity: "warning", message: "No explanation follows this question." }];
  await insertItemInternal(db, {
    id: flowItem,
    batchId: flowBatch,
    sequence: 40,
    sourceNumber: 40,
    extracted: extractedCandidate(),
    working: { ...workingJson(), explanation: null },
    warnings: warn,
  });
  await insertItemInternal(db, {
    id: skipItem,
    batchId: flowBatch,
    sequence: 41,
    sourceNumber: 41,
    extracted: extractedCandidate(),
    working: { ...workingJson(), explanation: null, questionText: "Skip me?" },
    warnings: warn,
  });
  await insertItemInternal(db, {
    id: linkOnly,
    batchId: flowBatch,
    sequence: 42,
    sourceNumber: 42,
    extracted: extractedCandidate(),
    working: workingJson(),
    reviewState: "saved",
    answerConfirmed: true,
    warnings: [],
  });
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `update public.import_batch_items set duplicate_decision = 'link_existing', linked_question_id = $2, saved_question_id = $2, review_state = 'saved' where id = $1`,
    [linkOnly, ID.existingQ],
  );
  await db.query("commit");
  const stampOf = async (id) => (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [id])).rows[0].stamp;
  const casts = ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"];
  const saveWorking = async (id, working, state, confirmed, event) => rpc(db, ID.editor, "admin_update_import_batch_item", [
    id, await stampOf(id), JSON.stringify(working), state, null, null, confirmed, event, null,
  ], casts);
  const explained = await saveWorking(flowItem, { ...workingJson(), explanation: "First explanation." }, "pending", false, "correction");
  const reexplained = await saveWorking(flowItem, { ...workingJson(), explanation: "Second explanation." }, "pending", false, "correction");
  check("explanation can be saved twice with the returned timestamp", explained.ok && reexplained.ok);
  const confirmedRow = await saveWorking(flowItem, { ...workingJson(), explanation: "Second explanation." }, "pending", true, "answer_confirmed");
  const afterConfirm = await db.query(`select answer_confirmed, working ->> 'explanation' as explanation from public.import_batch_items where id = $1`, [flowItem]);
  check("explicit confirmation sticks and keeps the explanation", confirmedRow.ok && afterConfirm.rows[0].answer_confirmed === true && afterConfirm.rows[0].explanation === "Second explanation.");
  await saveWorking(flowItem, { ...workingJson(), explanation: "Second explanation.", questionText: "Changed?" }, "pending", true, "correction");
  const cleared = await db.query(`select answer_confirmed from public.import_batch_items where id = $1`, [flowItem]);
  check("question edit clears confirmation without a confirm event", cleared.rows[0].answer_confirmed === false);
  await saveWorking(flowItem, { ...workingJson(), explanation: "Second explanation.", questionText: "Changed?" }, "pending", true, "answer_confirmed");
  const resolved = await rpc(db, ID.editor, "admin_resolve_import_item_warning", [flowItem, await stampOf(flowItem), "missing_explanation", "Added in review"], ["uuid", "timestamptz", "text", "text"]);
  check("warning-level explanation warning can be resolved", resolved.ok);
  const ready = await saveWorking(flowItem, { ...workingJson(), explanation: "Second explanation.", questionText: "Changed?" }, "approved", true, "approved");
  const savedId = await rpc(db, ID.editor, "admin_save_import_batch_item", [flowItem], ["uuid"]);
  check("confirmed item saves as a draft question", ready.ok && savedId.ok && savedId.data);
  const skipped = await saveWorking(skipItem, { ...workingJson(), explanation: null, questionText: "Skip me?" }, "excluded", false, "excluded");
  const restored = await saveWorking(skipItem, { ...workingJson(), explanation: null, questionText: "Skip me?" }, "pending", false, "restored");
  const skipState = await db.query(`select review_state from public.import_batch_items where id = $1`, [skipItem]);
  check("skip does not need an answer and restore returns the item to review", skipped.ok && restored.ok && skipState.rows[0].review_state === "pending");
  const preview = await rpc(db, ID.editor, "admin_preview_import_removal", [flowBatch], ["uuid"]);
  const previewItems = preview.data?.items ?? [];
  check(
    "removal preview deletes the new draft and keeps the linked question",
    preview.ok
      && previewItems.some((item) => item.itemId === flowItem && item.disposition === "delete_draft")
      && previewItems.some((item) => item.itemId === linkOnly && item.reason === "linked_existing"),
  );
  const removed = await rpc(db, ID.editor, "admin_remove_import_batch", [flowBatch, true], ["uuid", "boolean"]);
  const draftGone = await db.query(`select id from public.questions where id = $1`, [savedId.data]);
  const linkedKept = await db.query(`select id from public.questions where id = $1`, [ID.existingQ]);
  const abandoned = await db.query(`select status from public.import_batches where id = $1`, [flowBatch]);
  check(
    "removing the import deletes only the eligible draft and abandons the batch",
    removed.ok && draftGone.rows.length === 0 && linkedKept.rows.length === 1 && abandoned.rows[0]?.status === "abandoned",
    JSON.stringify({ removed, draft: draftGone.rows.length, linked: linkedKept.rows.length, status: abandoned.rows[0]?.status }),
  );
  const again = await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, summary)
     values ($1, $2, 'uploaded', 'flow-corrected.docx', 900, $3, '{}'::jsonb) returning id`,
    ["23000000-0000-4000-8000-000000000074", ID.editor, flowSha],
  );
  check("the same file can start a new batch after removal", again.rows.length === 1);

  const usedBatch = "23000000-0000-4000-8000-000000000075";
  const usedItem = "23000000-0000-4000-8000-000000000076";
  const usedQuestion = "23000000-0000-4000-8000-000000000077";
  const usedAttempt = "23000000-0000-4000-8000-000000000078";
  await db.query(
    `insert into public.questions (id, subject_id, question_type, question_text, status)
     values ($1, $2, 'objective', 'Used by an attempt', 'draft')`,
    [usedQuestion, ID.subject],
  );
  await db.query(
    `insert into public.exam_attempts (id, student_id, subject_id, mode, status)
     values ($1, $2, $3, 'practice', 'in_progress')`,
    [usedAttempt, ID.student, ID.subject],
  );
  await db.query(
    `insert into public.attempt_questions (attempt_id, question_id, display_order, question_snapshot, maximum_marks)
     values ($1, $2, 0, '{"questionText":"Used by an attempt"}'::jsonb, 1)`,
    [usedAttempt, usedQuestion],
  );
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'used.docx', 400, $3, $4, '{}'::jsonb)`,
    [usedBatch, ID.editor, "e".repeat(64), ID.paper],
  );
  await insertItemInternal(db, {
    id: usedItem,
    batchId: usedBatch,
    sequence: 1,
    sourceNumber: 1,
    working: workingJson(),
    reviewState: "saved",
    answerConfirmed: true,
  });
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`update public.import_batch_items set saved_question_id = $2, duplicate_decision = 'new' where id = $1`, [usedItem, usedQuestion]);
  await db.query("commit");
  const usedPreview = await rpc(db, ID.editor, "admin_preview_import_removal", [usedBatch], ["uuid"]);
  const usedRemoved = await rpc(db, ID.editor, "admin_remove_import_batch", [usedBatch, true], ["uuid", "boolean"]);
  const usedKept = await db.query(`select id from public.questions where id = $1`, [usedQuestion]);
  check(
    "a question used in an attempt survives import removal",
    usedPreview.ok && usedPreview.data.items[0].reason === "used_in_attempt" && usedRemoved.ok && usedKept.rows.length === 1,
    JSON.stringify({ preview: usedPreview, removed: usedRemoved, kept: usedKept.rows.length }),
  );

  check(
    "question-imports bucket exists",
    Boolean((await db.query(`select id from storage.buckets where id = 'question-imports'`)).rows[0]),
  );

  await db.end();
  await postgres.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
