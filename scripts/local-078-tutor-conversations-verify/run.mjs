/**
 * Isolated database proof for migration 078 conversation append guarantees.
 * Do not apply 078 on the hosted database in this step.
 * No remote database and no paid provider call.
 *
 *   node scripts/local-078-tutor-conversations-verify/run.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55488;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const STUDENT = "78000000-0000-4000-8000-000000000001";
const OTHER = "78000000-0000-4000-8000-000000000002";
const SUBJECT = "78000000-0000-4000-8000-000000000010";
const RUN_OK = "78000000-0000-4000-8000-000000000101";
const RUN_OTHER = "78000000-0000-4000-8000-000000000102";
const RUN_PENDING = "78000000-0000-4000-8000-000000000103";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

function uuidFromSeed(seed) {
  const bytes = crypto.createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function pair(seed, question, parentTurnId = null, runId = null, answer = "x = 4") {
  const userTurnId = uuidFromSeed(`${seed}:user`);
  const assistantTurnId = uuidFromSeed(`${seed}:assistant`);
  return {
    userTurnId,
    assistantTurnId,
    turns: [
      {
        id: userTurnId,
        role: "user",
        questionText: question,
        retrievalQuestion: question,
        subjectId: SUBJECT,
        parentTurnId,
        runId: null,
        answerText: null,
        citationIds: [],
      },
      {
        id: assistantTurnId,
        role: "assistant",
        questionText: question,
        retrievalQuestion: question,
        subjectId: SUBJECT,
        parentTurnId: userTurnId,
        runId,
        answerText: answer,
        citationIds: [],
      },
    ],
  };
}

async function asRole(client, role, sql, params = [], userId = null) {
  await client.query("begin");
  try {
    if (userId) {
      await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
      await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    } else {
      await client.query("select set_config('request.jwt.claim.sub', '', true)");
      await client.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
    }
    await client.query(`set local role ${role}`);
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

const asService = (client, sql, params = []) => asRole(client, "service_role", sql, params);
const asUser = (client, userId, sql, params = []) => asRole(client, "authenticated", sql, params, userId);

async function createConversation(client, studentId) {
  const created = await asService(client, `select public.student_tutor_create_conversation($1) as value`, [studentId]);
  return created;
}

async function append(client, studentId, conversationId, turns) {
  return asService(
    client,
    `select public.student_tutor_append_turns($1,$2,$3::jsonb) as value`,
    [studentId, conversationId, JSON.stringify(turns)],
  );
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const entrypoint = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  if (!fs.existsSync(entrypoint)) {
    console.error("embedded-postgres missing under scripts/local-016-ticket-reads-verify/node_modules");
    console.error("Local database integration tests: UNVERIFIED");
    process.exit(2);
  }
  const { default: EmbeddedPostgres } = await import(pathToFileURL(entrypoint).href);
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
  await admin.query("create database eps_078 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_078" });
  await db.connect();
  try {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    await db.query(fs.readFileSync(path.join(__dirname, "schema_stub.sql"), "utf8"));
    await db.query(
      fs.readFileSync(path.join(root, "supabase", "migrations", "20261105200000_078_tutor_conversations.sql"), "utf8"),
    );

    for (const [id, email] of [
      [STUDENT, "student078@test.local"],
      [OTHER, "other078@test.local"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("insert into public.subjects (id, name, slug) values ($1, 'Mathematics', 'mathematics')", [SUBJECT]);
    await db.query(
      "insert into public.student_tutor_ai_runs (id, student_id, status, answer_text) values ($1,$2,'succeeded','x = 4'), ($3,$4,'succeeded','other'), ($5,$2,'reserved',null)",
      [RUN_OK, STUDENT, RUN_OTHER, OTHER, RUN_PENDING],
    );

    const deniedCreate = await asUser(db, STUDENT, `select public.student_tutor_create_conversation($1)`, [STUDENT]);
    check("unauthorised callers cannot execute create_conversation", !deniedCreate.ok, deniedCreate.error ?? "");

    const deniedAppend = await asUser(
      db,
      STUDENT,
      `select public.student_tutor_append_turns($1,$2,'[]'::jsonb)`,
      [STUDENT, crypto.randomUUID()],
    );
    check("unauthorised callers cannot execute append_turns", !deniedAppend.ok, deniedAppend.error ?? "");

    const deniedGet = await asUser(
      db,
      STUDENT,
      `select public.student_tutor_get_conversation($1,$2)`,
      [STUDENT, crypto.randomUUID()],
    );
    check("unauthorised callers cannot execute get_conversation", !deniedGet.ok, deniedGet.error ?? "");

    const created = await createConversation(db, STUDENT);
    const conversationId = created.ok ? created.rows[0].value.id : null;
    check("service role can create a conversation", Boolean(conversationId), created.error ?? "");

    const otherRead = await asService(
      db,
      `select public.student_tutor_get_conversation($1,$2) as value`,
      [OTHER, conversationId],
    );
    check(
      "another student cannot read the conversation",
      !otherRead.ok && /TUTOR_FORBIDDEN/i.test(otherRead.error ?? ""),
      otherRead.error ?? "",
    );

    const otherAppend = await append(
      db,
      OTHER,
      conversationId,
      pair("078-hijack", "Hijack attempt", null, RUN_OTHER, "nope").turns,
    );
    check(
      "another student cannot append to the conversation",
      !otherAppend.ok && /TUTOR_FORBIDDEN/i.test(otherAppend.error ?? ""),
      otherAppend.error ?? "",
    );

    const rootPair = pair("078-root", "Solve 3x + 6 = 18.", null, RUN_OK);
    const firstAppend = await append(db, STUDENT, conversationId, rootPair.turns);
    check(
      "root append stores user and assistant turns",
      firstAppend.ok &&
        firstAppend.rows[0].value?.idempotent === false &&
        Array.isArray(firstAppend.rows[0].value?.turns) &&
        firstAppend.rows[0].value.turns.length === 2 &&
        firstAppend.rows[0].value.turns[0].seq === 1 &&
        firstAppend.rows[0].value.turns[1].seq === 2,
      firstAppend.error ?? JSON.stringify(firstAppend.rows?.[0]?.value),
    );

    const lostResponseRetry = await append(db, STUDENT, conversationId, rootPair.turns);
    check(
      "duplicate append after response loss returns existing turns",
      lostResponseRetry.ok &&
        lostResponseRetry.rows[0].value?.idempotent === true &&
        lostResponseRetry.rows[0].value.turns.length === 2,
      lostResponseRetry.error ?? JSON.stringify(lostResponseRetry.rows?.[0]?.value),
    );
    const countAfterRetry = await db.query(
      `select count(*)::int as n from public.student_tutor_turns where conversation_id = $1`,
      [conversationId],
    );
    check("duplicate append does not insert extra rows", countAfterRetry.rows[0].n === 2);

    const conflictPayload = structuredClone(rootPair.turns);
    conflictPayload[0].questionText = "Different question text";
    const conflict = await append(db, STUDENT, conversationId, conflictPayload);
    check(
      "conflicting duplicate payload is rejected",
      !conflict.ok && /TUTOR_CONFLICT/i.test(conflict.error ?? ""),
      conflict.error ?? "",
    );

    const otherConversation = await createConversation(db, OTHER);
    const otherConversationId = otherConversation.rows[0].value.id;
    const otherRoot = pair("078-other-root", "What is power?", null, RUN_OTHER, "Power is influence.");
    await append(db, OTHER, otherConversationId, otherRoot.turns);

    const crossParent = pair("078-cross-parent", "Why?", otherRoot.assistantTurnId, RUN_OK, "Because.");
    const crossParentResult = await append(db, STUDENT, conversationId, crossParent.turns);
    check(
      "parent from another conversation is rejected",
      !crossParentResult.ok && /TUTOR_STALE_PARENT|TUTOR_INVALID/i.test(crossParentResult.error ?? ""),
      crossParentResult.error ?? "",
    );

    const foreignRun = pair(
      "078-foreign-run",
      "Why did you subtract 6?",
      rootPair.assistantTurnId,
      RUN_OTHER,
      "Because.",
    );
    const foreignRunResult = await append(db, STUDENT, conversationId, foreignRun.turns);
    check(
      "cross-student run reference is rejected",
      !foreignRunResult.ok && /TUTOR_INVALID/i.test(foreignRunResult.error ?? ""),
      foreignRunResult.error ?? "",
    );

    const pendingRun = pair(
      "078-pending-run",
      "Why did you subtract 6?",
      rootPair.assistantTurnId,
      RUN_PENDING,
      "Because.",
    );
    const pendingRunResult = await append(db, STUDENT, conversationId, pendingRun.turns);
    check(
      "non-succeeded run reference is rejected",
      !pendingRunResult.ok && /TUTOR_INVALID/i.test(pendingRunResult.error ?? ""),
      pendingRunResult.error ?? "",
    );

    const followA = pair(
      "078-follow-a",
      "Why did you subtract 6?",
      rootPair.assistantTurnId,
      RUN_OK,
      "To isolate 3x.",
    );
    const followB = pair(
      "078-follow-b",
      "Show another example",
      rootPair.assistantTurnId,
      RUN_OK,
      "Try 2x + 4 = 10.",
    );

    async function appendOnFreshClient(turns) {
      const client = new pg.Client({
        host: "127.0.0.1",
        port,
        user: "postgres",
        password: "postgres",
        database: "eps_078",
      });
      await client.connect();
      try {
        return await append(client, STUDENT, conversationId, turns);
      } finally {
        await client.end();
      }
    }

    const concurrent = await Promise.all([appendOnFreshClient(followA.turns), appendOnFreshClient(followB.turns)]);
    const successes = concurrent.filter((row) => row.ok);
    const stale = concurrent.filter((row) => !row.ok && /TUTOR_STALE_PARENT/i.test(row.error ?? ""));
    check(
      "concurrent appends retain one winner and reject the stale parent",
      successes.length === 1 && stale.length === 1,
      JSON.stringify(concurrent.map((row) => (row.ok ? row.rows[0].value : row.error))),
    );

    const ordered = await asService(
      db,
      `select public.student_tutor_list_turns($1,$2,20) as value`,
      [STUDENT, conversationId],
    );
    const seqs = ordered.ok ? ordered.rows[0].value.turns.map((turn) => turn.seq) : [];
    const sorted = [...seqs].sort((a, b) => a - b);
    check(
      "listed turns keep deterministic ascending seq order",
      ordered.ok && seqs.length >= 4 && seqs.every((value, index) => value === sorted[index]),
      JSON.stringify(seqs),
    );

    const tableDenied = await asUser(db, STUDENT, `select count(*)::int as n from public.student_tutor_turns`);
    check("students cannot read turns directly", !tableDenied.ok, tableDenied.error ?? "");
  } finally {
    await db.end().catch(() => undefined);
    await postgres.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  console.error("Local database integration tests: UNVERIFIED");
  process.exit(1);
});
