/**
 * Isolated verification for migration 018 (admin levels, permissions, invitations).
 * Uses a disposable embedded Postgres; the live Supabase project is never touched.
 *
 * Usage (reuses the dependencies installed for the 016 harness):
 *   node scripts/local-018-admin-team-verify/run.mjs
 *
 * Against a local Supabase stack after `npx supabase db reset --local`:
 *   EPS_LOCAL_SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/local-018-admin-team-verify/run.mjs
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
const port = 55438;

const requireFromDeps = createRequire(path.join(depsDir, "package.json"));
const pg = requireFromDeps("pg");

const ID = {
  super1: "10000000-0000-4000-8000-000000000001",
  super2: "10000000-0000-4000-8000-000000000002",
  clientA: "20000000-0000-4000-8000-00000000000a",
  clientB: "20000000-0000-4000-8000-00000000000b",
  subA1: "30000000-0000-4000-8000-0000000000a1",
  subT: "30000000-0000-4000-8000-0000000000f1",
  legacy: "40000000-0000-4000-8000-000000000001",
  student1: "50000000-0000-4000-8000-000000000001",
  student2: "50000000-0000-4000-8000-000000000002",
  student3: "50000000-0000-4000-8000-000000000003",
  teamA: "60000000-0000-4000-8000-00000000000a",
  teamB: "60000000-0000-4000-8000-00000000000b",
  subject: "70000000-0000-4000-8000-000000000001",
  topic: "70000000-0000-4000-8000-000000000002",
  qDraft: "70000000-0000-4000-8000-000000000003",
  qPublished: "70000000-0000-4000-8000-000000000004",
  ticket: "80000000-0000-4000-8000-000000000001",
};

const results = [];

function assert(name, cond, detail = "") {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? ` — ${detail}` : ""}`);
}

function expectError(name, outcome, code) {
  assert(
    name,
    !outcome.ok && String(outcome.error).includes(code),
    outcome.ok ? "unexpectedly succeeded" : String(outcome.error),
  );
}

function hash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function loadEmbeddedPostgres() {
  const entry = path.join(depsDir, "node_modules", "embedded-postgres", "dist", "index.js");
  if (!fs.existsSync(entry)) {
    throw new Error("embedded-postgres missing. Run npm install in scripts/local-016-ticket-reads-verify");
  }
  const mod = await import(pathToFileURL(entry).href);
  return mod.default ?? mod;
}

function migrationSql(file) {
  return fs.readFileSync(path.join(migrationsDir, file), "utf8");
}

async function withClaims(client, userId, role, fn) {
  await client.query("begin");
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ""]);
    await client.query(`select set_config('request.jwt.claim.role', $1, true)`, [
      role === "service_role" ? "service_role" : userId ? "authenticated" : "anon",
    ]);
    await client.query(`set local role ${role}`);
    const value = await fn();
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function run(client, userId, sql, params = [], role = "authenticated") {
  try {
    const value = await withClaims(client, userId, role, async () => (await client.query(sql, params)).rows);
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function scalar(client, userId, sql, params = [], role = "authenticated") {
  const out = await run(client, userId, sql, params, role);
  if (!out.ok) throw new Error(`${sql}: ${out.error}`);
  const row = out.value[0] ?? {};
  return Object.values(row)[0];
}

/** An auth account as the acceptance flow creates it: stamped with the invitation id in app_metadata. */
async function insertInvitedUser(client, userId, email, tokenKey, createdAt = null) {
  await client.query(
    `insert into auth.users (id, email, raw_app_meta_data, created_at)
     select $1, $2, jsonb_build_object('admin_invitation_id', i.id::text), coalesce($4::timestamptz, now())
     from public.admin_invitations i where i.token_hash = $3`,
    [userId, email, hash(tokenKey), createdAt],
  );
}

async function memberUpdatedAt(client, userId) {
  const { rows } = await client.query(`select updated_at::text as updated_at from public.admin_memberships where user_id = $1`, [userId]);
  return rows[0]?.updated_at;
}

async function replayMigrations(client) {
  await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  // Match hosted Supabase: app_metadata column, and default grants to the API
  // roles on everything created in public (so missing revokes would show up here).
  await client.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const storageStub = path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql");

  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) {
      await client.query(fs.readFileSync(storageStub, "utf8"));
    }
    try {
      await client.query(migrationSql(file));
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

async function seedFixtures(client) {
  await client.query(`
    insert into auth.users (id, email) values
      ('${ID.super1}', 'super1@tabtech.test'),
      ('${ID.super2}', 'super2@tabtech.test'),
      ('${ID.clientA}', 'client-a@school-a.test'),
      ('${ID.clientB}', 'client-b@school-b.test'),
      ('${ID.subA1}', 'sub-a1@school-a.test'),
      ('${ID.subT}', 'support@tabtech.test'),
      ('${ID.legacy}', 'legacy@tabtech.test'),
      ('${ID.student1}', 'student1@example.test'),
      ('${ID.student2}', 'student2@example.test'),
      ('${ID.student3}', 'student3@example.test');

    update public.profiles set role = 'admin', full_name = 'Admin ' || left(id::text, 8)
      where id in ('${ID.super1}', '${ID.super2}', '${ID.clientA}', '${ID.clientB}',
                   '${ID.subA1}', '${ID.subT}', '${ID.legacy}');

    insert into public.admin_teams (id, name) values
      ('${ID.teamA}', 'Alpha Academy'), ('${ID.teamB}', 'Beta College');

    insert into public.subjects (id, name, slug, is_active) values ('${ID.subject}', 'Verification Subject', 'verification-subject', true);
    insert into public.topics (id, subject_id, name, slug, is_active) values ('${ID.topic}', '${ID.subject}', 'Algebra', 'algebra-x', true);
    insert into public.questions (id, subject_id, topic_id, question_type, question_text, status) values
      ('${ID.qDraft}', '${ID.subject}', '${ID.topic}', 'objective', 'Draft question text', 'draft'),
      ('${ID.qPublished}', '${ID.subject}', '${ID.topic}', 'objective', 'Published question text', 'published');

    insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
      select '${ID.student1}', id, 'active', 'payment', now() - interval '1 day', now() + interval '20 days'
      from public.subscription_plans order by created_at limit 1;
  `);

  await client.query(`
    insert into public.support_tickets (id, student_id, category, subject, description, status, priority, reference, client_submission_id)
    values ('${ID.ticket}', '${ID.student2}', 'technical', 'Cannot load practice', 'The practice page keeps spinning after I start.', 'open', 'medium', 'EPS-T-TEST0001', gen_random_uuid());
    update public.profiles set phone = '+233200000002', school_name = 'Accra High' where id = '${ID.student2}';
  `);

  const svc = async (sql, params) => {
    const out = await run(client, null, sql, params, "service_role");
    if (!out.ok) throw new Error(out.error);
  };
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.super1]);
  await svc(`select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.super2]);
  await svc(
    `select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`,
    [
      ID.clientA,
      ID.teamA,
      ["support.view", "support.reply", "support.notes", "support.close", "content.view", "content.edit", "audit.view", "team.manage"],
      ["support.view", "support.reply", "support.notes", "content.view"],
    ],
  );
  await svc(
    `select public.admin_bootstrap_membership($1, 'client_admin', $2, null, $3, $4)`,
    [ID.clientB, ID.teamB, ["support.view", "team.manage"], ["support.view"]],
  );
  await svc(
    `select public.admin_bootstrap_membership($1, 'sub_admin', $2, $3, $4)`,
    [ID.subA1, ID.teamA, ID.clientA, ["support.view", "support.reply"]],
  );
  await svc(
    `select public.admin_bootstrap_membership($1, 'sub_admin', null, null, $2)`,
    [ID.subT, ["support.view", "support.reply", "support.notes"]],
  );
}

/**
 * Runs the same assertions against a database that `supabase db reset` already
 * built from the repository migrations. Loopback hosts only; never a remote project.
 */
async function mainAgainstLocalSupabase(url) {
  const parsed = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(parsed.hostname)) {
    throw new Error(`Refusing non-local database host "${parsed.hostname}". This harness never touches a remote project.`);
  }
  const client = new pg.Client({ connectionString: url });
  const client2 = new pg.Client({ connectionString: url });
  await client.connect();
  await client2.connect();
  try {
    const migrated = await client.query(`select to_regclass('public.admin_memberships') as t, to_regprocedure('public.admin_invitation_account(text)') as f`);
    if (!migrated.rows[0].t || !migrated.rows[0].f) {
      throw new Error("Migration 018 is not present. Run `npx supabase db reset --local` first.");
    }
    const used = await client.query(`select count(*)::int as n from auth.users where id = $1`, [ID.super1]);
    if (used.rows[0].n > 0) {
      throw new Error("Fixtures already exist. Run `npx supabase db reset --local` again before re-running.");
    }
    console.log(`Target: local Supabase ${parsed.hostname}:${parsed.port || 5432} (migrations applied by supabase db reset)`);
    await seedFixtures(client);
    await verify(client, client2);
  } finally {
    await client.end().catch(() => {});
    await client2.end().catch(() => {});
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) process.exitCode = 1;
}

async function main() {
  const localSupabaseUrl = process.env.EPS_LOCAL_SUPABASE_DB_URL;
  if (localSupabaseUrl) {
    await mainAgainstLocalSupabase(localSupabaseUrl);
    return;
  }

  console.log("Target: isolated embedded Postgres (auth stub + repository migrations replayed unchanged)");
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const EmbeddedPostgres = await loadEmbeddedPostgres();
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();

  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query(`create database eps_018 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();

  const config = { host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_018" };
  const client = new pg.Client(config);
  const client2 = new pg.Client(config);
  await client.connect();
  await client2.connect();

  try {
    await replayMigrations(client);
    await seedFixtures(client);
    await verify(client, client2);
  } finally {
    await client.end().catch(() => {});
    await client2.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) process.exitCode = 1;
}

async function verify(db, db2) {
  // --- Bootstrap and legacy accounts -------------------------------------------------
  const legacyAccess = await scalar(db, ID.legacy, `select public.admin_current_access()`);
  assert("legacy admin without mapping is not configured", legacyAccess.configured === false);
  assert("legacy admin is_admin() is false", (await scalar(db, ID.legacy, `select public.is_admin()`)) === false);
  const legacyQuestions = await run(db, ID.legacy, `select id from public.questions`);
  assert("legacy admin reads no questions", legacyQuestions.ok && legacyQuestions.value.length === 0);
  const legacyTickets = await run(db, ID.legacy, `select id from public.support_tickets`);
  assert("legacy admin reads no tickets", legacyTickets.ok && legacyTickets.value.length === 0);
  const bootstrapByUser = await run(db, ID.super1, `select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.legacy]);
  expectError("authenticated cannot call bootstrap", bootstrapByUser, "permission denied");
  const bootstrapStudent = await run(db, null, `select public.admin_bootstrap_membership($1, 'super_admin')`, [ID.student3], "service_role");
  expectError("bootstrap refuses student profiles", bootstrapStudent, "profile_not_active_admin");

  // --- Support-only sub admin ---------------------------------------------------------
  const supportTickets = await run(db, ID.subT, `select id from public.support_tickets`);
  assert("support agent sees tickets", supportTickets.ok && supportTickets.value.length === 1);
  const supportSubs = await run(db, ID.subT, `select id from public.subscriptions`);
  assert("support agent sees no subscriptions", supportSubs.ok && supportSubs.value.length === 0);
  const supportPayments = await run(db, ID.subT, `select id from public.payments`);
  assert("support agent sees no payments", supportPayments.ok && supportPayments.value.length === 0);
  const supportProfiles = await run(db, ID.subT, `select * from public.profiles where role = 'student'`);
  assert(
    "support agent cannot read whole student profile rows",
    supportProfiles.ok && supportProfiles.value.length === 0,
    JSON.stringify(supportProfiles.value ?? supportProfiles.error),
  );
  const supportContacts = await run(db, ID.subT, `select * from public.admin_support_students($1)`, [
    [ID.student1, ID.student2, ID.super1],
  ]);
  const contactRow = supportContacts.value?.[0] ?? {};
  assert(
    "support contact lookup returns only students with tickets",
    supportContacts.ok && supportContacts.value.length === 1 && contactRow.id === ID.student2,
    JSON.stringify(supportContacts.value ?? supportContacts.error),
  );
  assert(
    "support contact lookup exposes only support fields",
    JSON.stringify(Object.keys(contactRow).sort()) ===
      JSON.stringify(["candidate_type", "country_code", "full_name", "id", "is_active", "phone", "school_name"]) &&
      contactRow.phone === null &&
      contactRow.school_name === "Accra High",
    JSON.stringify(contactRow),
  );
  const superContact = await run(db, ID.super1, `select phone from public.admin_support_students($1)`, [[ID.student2]]);
  assert("phone is returned only with students.view", superContact.ok && superContact.value[0]?.phone === "+233200000002");
  expectError(
    "contact lookup requires support.view",
    await run(db, ID.student1, `select * from public.admin_support_students($1)`, [[ID.student2]]),
    "not_authorized",
  );
  const supportQuestions = await run(db, ID.subT, `select id from public.questions`);
  assert("support agent sees no questions", supportQuestions.ok && supportQuestions.value.length === 0);
  const supportDash = await scalar(db, ID.subT, `select public.admin_dashboard_summary()`);
  assert(
    "support dashboard omits finance, students, content and audit",
    !("activePaidSubscriptions" in supportDash) &&
      !("activeTrials" in supportDash) &&
      !("registeredStudents" in supportDash) &&
      !("publishedQuestions" in supportDash) &&
      !("recentActivity" in supportDash),
    JSON.stringify(Object.keys(supportDash)),
  );
  assert("support dashboard counts awaiting tickets", supportDash.awaitingStaffReply === 1, JSON.stringify(supportDash));
  const supportAudit = await run(db, ID.subT, `select id from public.admin_audit_logs`);
  assert("support agent reads no audit rows", supportAudit.ok && supportAudit.value.length === 0);
  expectError("support agent cannot open team directory", await run(db, ID.subT, `select * from public.admin_team_directory()`), "not_authorized");
  expectError("support agent cannot list audit", await run(db, ID.subT, `select * from public.admin_list_audit()`), "not_authorized");

  const ticketUpdated = (await db.query(`select updated_at::text as updated_at from public.support_tickets where id = $1`, [ID.ticket])).rows[0].updated_at;
  const note = await run(
    db,
    ID.subT,
    `select * from public.admin_reply_to_support_ticket($1, 'Internal checking cache', true, gen_random_uuid(), $2, false)`,
    [ID.ticket, ticketUpdated],
  );
  assert("support agent adds internal note", note.ok, note.error);
  const afterNote = (await db.query(`select updated_at::text as updated_at from public.support_tickets where id = $1`, [ID.ticket])).rows[0].updated_at;
  const closeAttempt = await run(
    db,
    ID.subT,
    `select * from public.admin_update_support_ticket($1, 'closed', 'medium', $2)`,
    [ID.ticket, afterNote],
  );
  expectError("support agent without close permission cannot close", closeAttempt, "not_authorized");
  const studentReplies = await run(db, ID.student2, `select is_internal from public.support_ticket_replies`);
  assert(
    "student never sees internal notes",
    studentReplies.ok && studentReplies.value.every((row) => row.is_internal === false),
  );

  const noReplySub = await run(
    db,
    ID.subA1,
    `select * from public.admin_reply_to_support_ticket($1, 'Hidden note', true, gen_random_uuid(), $2, false)`,
    [ID.ticket, afterNote],
  );
  expectError("sub admin without notes permission cannot add note", noReplySub, "not_authorized");

  // --- Client admin scope ---------------------------------------------------------------
  const dir = await run(db, ID.clientA, `select user_id from public.admin_team_directory()`);
  const dirIds = new Set((dir.value ?? []).map((row) => row.user_id));
  assert(
    "client admin directory lists only self and own sub admins",
    dir.ok && dirIds.size === 2 && dirIds.has(ID.clientA) && dirIds.has(ID.subA1),
    JSON.stringify([...dirIds]),
  );
  const directTable = await run(db, ID.clientA, `select * from public.admin_memberships`);
  expectError("memberships table not directly readable", directTable, "permission denied");

  let subA1At = await memberUpdatedAt(db, ID.subA1);
  expectError(
    "client admin cannot grant beyond delegation ceiling",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subA1, ["content.view", "content.edit"], subA1At,
    ]),
    "exceeds_delegation",
  );
  expectError(
    "client admin cannot grant team management to sub admin",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subA1, ["support.view", "team.manage"], subA1At,
    ]),
    "permission_not_allowed_for_level",
  );
  expectError(
    "dependencies are enforced",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subA1, ["support.reply"], subA1At,
    ]),
    "permission_dependency",
  );
  expectError(
    "unknown permissions are rejected",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subA1, ["support.view", "finance.everything"], subA1At,
    ]),
    "unknown_permission",
  );
  expectError(
    "client admin cannot modify another team",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.clientB, ["support.view"], await memberUpdatedAt(db, ID.clientB),
    ]),
    "target_not_allowed",
  );
  expectError(
    "client admin cannot modify TabTech",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subT, ["support.view"], await memberUpdatedAt(db, ID.subT),
    ]),
    "target_not_allowed",
  );
  expectError(
    "client admin cannot change own privileges",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, $3, $4)`, [
      ID.clientA, ["support.view", "team.manage"], [], await memberUpdatedAt(db, ID.clientA),
    ]),
    "cannot_modify_self",
  );
  const okUpdate = await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
    ID.subA1, ["support.view", "support.notes", "content.view"], subA1At,
  ]);
  assert("client admin updates own sub admin within ceiling", okUpdate.ok, okUpdate.error);
  expectError(
    "stale concurrency token is rejected",
    await run(db, ID.clientA, `select public.admin_update_member_access($1, $2, '{}', $3)`, [
      ID.subA1, ["support.view"], subA1At,
    ]),
    "concurrent_modification",
  );
  expectError("client admin cannot change levels", await run(db, ID.clientA,
    `select public.admin_change_member_level($1, 'client_admin', $2, null, $3)`,
    [ID.subA1, ID.teamA, await memberUpdatedAt(db, ID.subA1)]), "not_authorized");
  expectError("client admin cannot create teams", await run(db, ID.clientA, `select public.admin_create_team('Gamma')`), "not_authorized");
  expectError("client admin cannot suspend peer client admin", await run(db, ID.clientA,
    `select public.admin_set_member_status($1, 'suspended', $2)`, [ID.clientB, await memberUpdatedAt(db, ID.clientB)]),
    "target_not_allowed");

  const suspendSub = await run(db, ID.clientA, `select public.admin_set_member_status($1, 'suspended', $2)`, [
    ID.subA1, await memberUpdatedAt(db, ID.subA1),
  ]);
  assert("client admin suspends own sub admin", suspendSub.ok, suspendSub.error);
  const suspendedRead = await run(db, ID.subA1, `select id from public.support_tickets`);
  assert("suspended sub admin loses access on next request", suspendedRead.ok && suspendedRead.value.length === 0);
  const restoreSub = await run(db, ID.clientA, `select public.admin_set_member_status($1, 'active', $2)`, [
    ID.subA1, await memberUpdatedAt(db, ID.subA1),
  ]);
  assert("client admin restores own sub admin", restoreSub.ok, restoreSub.error);

  // --- Manager suspended: every legacy and current path fails closed ----------------------
  const liveTickets = await run(db, ID.subA1, `select id from public.support_tickets`);
  const liveDrafts = await run(db, ID.subA1, `select id from public.questions where status = 'draft'`);
  assert(
    "sub admin has support and content access while manager is active",
    liveTickets.value?.length === 1 && liveDrafts.value?.length === 1 && (await scalar(db, ID.subA1, `select public.is_admin()`)) === true,
  );
  const managerDown = await run(db, ID.super1, `select public.admin_set_member_status($1, 'suspended', $2)`, [
    ID.clientA, await memberUpdatedAt(db, ID.clientA),
  ]);
  assert("super admin suspends the sub admin's manager", managerDown.ok, managerDown.error);
  const subRow = (await db.query(`select status from public.admin_memberships where user_id = $1`, [ID.subA1])).rows[0];
  assert("sub admin's own membership row is still active", subRow.status === "active");
  assert("is_admin() is false while manager is suspended", (await scalar(db, ID.subA1, `select public.is_admin()`)) === false);
  const orphanAccessState = await scalar(db, ID.subA1, `select public.admin_current_access()`);
  assert(
    "current access reports suspended with no permissions",
    orphanAccessState.status === "suspended" && orphanAccessState.permissions.length === 0,
    JSON.stringify(orphanAccessState),
  );
  const orphanReads = {
    tickets: await run(db, ID.subA1, `select id from public.support_tickets`),
    replies: await run(db, ID.subA1, `select id from public.support_ticket_replies`),
    drafts: await run(db, ID.subA1, `select id from public.questions where status = 'draft'`),
    students: await run(db, ID.subA1, `select id from public.profiles where role = 'student'`),
    audit: await run(db, ID.subA1, `select id from public.admin_audit_logs`),
    enquiries: await run(db, ID.subA1, `select id from public.contact_enquiries`),
  };
  for (const [name, outcome] of Object.entries(orphanReads)) {
    assert(`manager suspended: direct ${name} read returns nothing`, outcome.ok && outcome.value.length === 0, JSON.stringify(outcome));
  }
  const orphanTicketAt = (await db.query(`select updated_at::text as u from public.support_tickets where id = $1`, [ID.ticket])).rows[0].u;
  const orphanCalls = {
    "dashboard summary": `select public.admin_dashboard_summary()`,
    "support contact lookup": `select * from public.admin_support_students(array['${ID.student2}']::uuid[])`,
    "internal note RPC": `select * from public.admin_reply_to_support_ticket('${ID.ticket}', 'x', true, gen_random_uuid(), '${orphanTicketAt}', false)`,
    "ticket update RPC": `select * from public.admin_update_support_ticket('${ID.ticket}', 'in_progress', 'high', '${orphanTicketAt}')`,
    "question save RPC": `select public.admin_save_question('${JSON.stringify({
      subject_id: ID.subject, topic_id: ID.topic, question_type: "objective", question_text: "Orphan draft", status: "draft",
      options: [{ option_text: "A", is_correct: true }, { option_text: "B", is_correct: false }],
    })}'::jsonb)`,
    "audit list RPC": `select * from public.admin_list_audit()`,
    "team directory RPC": `select * from public.admin_team_directory()`,
    "legacy save core": `select public.admin_save_question_core('{}'::jsonb)`,
    "legacy ticket update core": `select * from public.admin_update_support_ticket_core('${ID.ticket}', 'open', 'low', now())`,
    "legacy reply core": `select * from public.admin_reply_to_support_ticket_core('${ID.ticket}', 'x', false, gen_random_uuid(), now(), false)`,
  };
  for (const [name, sql] of Object.entries(orphanCalls)) {
    const outcome = await run(db, ID.subA1, sql);
    assert(`manager suspended: ${name} is refused`, !outcome.ok && /not_authorized|not authorized|permission denied/.test(outcome.error), outcome.ok ? "succeeded" : outcome.error);
  }
  const orphanWrites = {
    "reply insert": `insert into public.support_ticket_replies (ticket_id, author_id, message, is_admin_reply, is_internal) values ('${ID.ticket}', '${ID.subA1}', 'x', true, true) returning id`,
    "ticket update": `update public.support_tickets set priority = 'high' where id = '${ID.ticket}' returning id`,
    "question update": `update public.questions set question_text = 'changed' where id = '${ID.qDraft}' returning id`,
    "subject insert": `insert into public.subjects (name, slug, is_active) values ('Orphan', 'orphan-subject', true) returning id`,
  };
  for (const [name, sql] of Object.entries(orphanWrites)) {
    const outcome = await run(db, ID.subA1, sql);
    assert(`manager suspended: direct ${name} changes nothing`, !outcome.ok || outcome.value.length === 0, JSON.stringify(outcome));
  }
  const managerUp = await run(db, ID.super1, `select public.admin_set_member_status($1, 'active', $2)`, [
    ID.clientA, await memberUpdatedAt(db, ID.clientA),
  ]);
  const backTickets = await run(db, ID.subA1, `select id from public.support_tickets`);
  assert("sub admin access returns when manager is restored", managerUp.ok && backTickets.value?.length === 1);

  // --- Invitations by a client admin ------------------------------------------------------
  expectError("client admin cannot invite client admins", await run(db, ID.clientA,
    `select public.admin_create_invitation('new-client@x.test', 'New Client', 'client_admin', $1, null, '{}', '{}', $2)`,
    [ID.teamA, hash("t1")]), "level_not_allowed");
  expectError("client admin cannot target another team id", await run(db, ID.clientA,
    `select public.admin_create_invitation('new-sub@x.test', 'New Sub', 'sub_admin', $1, null, $2, '{}', $3)`,
    [ID.teamB, ["support.view"], hash("t2")]), "team_not_allowed");
  expectError("client admin invite cannot exceed ceiling", await run(db, ID.clientA,
    `select public.admin_create_invitation('new-sub@x.test', 'New Sub', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view", "support.close"], hash("t3")]), "exceeds_delegation");
  const clientInvite = await run(db, ID.clientA,
    `select public.admin_create_invitation('new-sub@x.test', 'New Sub', 'sub_admin', null, null, $1, '{}', $2) as id`,
    [["support.view", "support.reply"], hash("client-invite")]);
  assert("client admin invites sub admin into own team", clientInvite.ok, clientInvite.error);
  const invRow = (await db.query(`select team_id, manager_id from public.admin_invitations where token_hash = $1`, [hash("client-invite")])).rows[0];
  assert("invitation team and manager come from caller", invRow?.team_id === ID.teamA && invRow?.manager_id === ID.clientA);

  // Reduce the client admin's delegation before acceptance: grant is trimmed at accept time.
  let clientAAt = await memberUpdatedAt(db, ID.clientA);
  const reduce = await run(db, ID.super1, `select public.admin_update_member_access($1, $2, $3, $4)`, [
    ID.clientA,
    ["support.view", "support.reply", "support.notes", "support.close", "content.view", "content.edit", "audit.view", "team.manage"],
    ["support.view"],
    clientAAt,
  ]);
  assert("super admin reduces client admin delegation", reduce.ok, reduce.error);
  const trimmed = (await db.query(`select permissions from public.admin_memberships where user_id = $1`, [ID.subA1])).rows[0].permissions;
  assert("reduction trims existing sub admin grants", JSON.stringify(trimmed) === JSON.stringify(["support.view"]), JSON.stringify(trimmed));
  const subEffective = await scalar(db, ID.subA1, `select public.admin_has_permission('support.notes')`);
  assert("trimmed permission no longer effective", subEffective === false);

  await insertInvitedUser(db, "90000000-0000-4000-8000-000000000001", "new-sub@x.test", "client-invite");
  const accepted = await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("client-invite"), "90000000-0000-4000-8000-000000000001",
  ], "service_role");
  assert("invitation accepted by fresh account", accepted.ok, accepted.error);
  const newMember = (await db.query(`select level, team_id, manager_id, permissions from public.admin_memberships where user_id = '90000000-0000-4000-8000-000000000001'`)).rows[0];
  assert(
    "acceptance rechecks ceiling",
    newMember?.level === "sub_admin" && newMember.team_id === ID.teamA && JSON.stringify(newMember.permissions) === JSON.stringify(["support.view"]),
    JSON.stringify(newMember),
  );
  const newRole = (await db.query(`select role from public.profiles where id = '90000000-0000-4000-8000-000000000001'`)).rows[0].role;
  assert("accepted invitee profile becomes admin", newRole === "admin");
  expectError("invitation is single use", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("client-invite"), "90000000-0000-4000-8000-000000000001",
  ], "service_role"), "invitation_used");

  // Parent suspension removes inherited access without touching the sub admin row.
  clientAAt = await memberUpdatedAt(db, ID.clientA);
  const suspendParent = await run(db, ID.super1, `select public.admin_set_member_status($1, 'suspended', $2)`, [ID.clientA, clientAAt]);
  assert("super admin suspends client admin", suspendParent.ok, suspendParent.error);
  const orphanAccess = await scalar(db, ID.subA1, `select public.admin_has_permission('support.view')`);
  assert("sub admin loses access while parent is suspended", orphanAccess === false);
  await run(db, ID.super1, `select public.admin_set_member_status($1, 'active', $2)`, [ID.clientA, await memberUpdatedAt(db, ID.clientA)]);
  assert("sub admin access returns when parent restored", (await scalar(db, ID.subA1, `select public.admin_has_permission('support.view')`)) === true);

  // --- Invitations by TabTech --------------------------------------------------------------
  const superInvite = await run(db, ID.super1,
    `select public.admin_create_invitation('Head@Beta.test', 'Beta Head', 'client_admin', $1, null, $2, $3, $4)`,
    [ID.teamB, ["support.view", "support.reply", "team.manage"], ["support.view"], hash("super-invite")]);
  assert("super admin invites client admin", superInvite.ok, superInvite.error);
  expectError("duplicate pending invitation rejected", await run(db, ID.super1,
    `select public.admin_create_invitation('head@beta.test', 'Beta Head', 'client_admin', $1, null, $2, '{}', $3)`,
    [ID.teamB, ["support.view"], hash("super-invite-2")]), "invitation_pending");
  expectError("existing student email is never converted", await run(db, ID.super1,
    `select public.admin_create_invitation('student1@example.test', 'Student', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view"], hash("student-invite")]), "email_registered_student");
  expectError("existing admin email rejected", await run(db, ID.super1,
    `select public.admin_create_invitation('client-b@school-b.test', 'Client', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view"], hash("admin-invite")]), "email_registered");
  expectError("team management cannot be delegable", await run(db, ID.super1,
    `select public.admin_create_invitation('other@beta.test', 'Other', 'client_admin', $1, null, $2, $3, $4)`,
    [ID.teamB, ["support.view", "team.manage"], ["team.manage"], hash("deleg-invite")]), "permission_not_delegable");
  expectError("super admin invitations cannot create super admins", await run(db, ID.super1,
    `select public.admin_create_invitation('root@tabtech.test', 'Root', 'super_admin', null, null, '{}', '{}', $1)`,
    [hash("root-invite")]), "level_not_allowed");

  // Revoked / expired / mismatched / pre-existing account
  const revokeTarget = (await db.query(`select id from public.admin_invitations where token_hash = $1`, [hash("super-invite")])).rows[0].id;
  const revoke = await run(db, ID.super1, `select public.admin_revoke_invitation($1)`, [revokeTarget]);
  assert("super admin revokes invitation", revoke.ok, revoke.error);
  await insertInvitedUser(db, "90000000-0000-4000-8000-000000000002", "head@beta.test", "super-invite");
  expectError("revoked invitation cannot be accepted", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("super-invite"), "90000000-0000-4000-8000-000000000002",
  ], "service_role"), "invitation_revoked");

  await run(db, ID.super1,
    `select public.admin_create_invitation('late@beta.test', 'Late Person', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view"], hash("expired-invite")]);
  await db.query(`update public.admin_invitations set created_at = now() - interval '10 days', expires_at = now() - interval '1 day' where token_hash = $1`, [hash("expired-invite")]);
  await insertInvitedUser(db, "90000000-0000-4000-8000-000000000003", "late@beta.test", "expired-invite");
  expectError("expired invitation cannot be accepted", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("expired-invite"), "90000000-0000-4000-8000-000000000003",
  ], "service_role"), "invitation_expired");

  await run(db, ID.super1,
    `select public.admin_create_invitation('match@tabtech.test', 'Match Person', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view"], hash("mismatch-invite")]);
  expectError("invitation email must match account", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("mismatch-invite"), ID.student3,
  ], "service_role"), "email_mismatch");
  await insertInvitedUser(db, "90000000-0000-4000-8000-000000000004", "match@tabtech.test", "mismatch-invite", new Date(Date.now() - 30 * 86400000).toISOString());
  expectError("pre-existing accounts are not elevated", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("mismatch-invite"), "90000000-0000-4000-8000-000000000004",
  ], "service_role"), "account_not_eligible");

  await run(db, ID.clientB,
    `select public.admin_create_invitation('beta-sub@beta.test', 'Beta Sub', 'sub_admin', null, null, $1, '{}', $2)`,
    [["support.view"], hash("inviter-suspended")]);
  await run(db, ID.super1, `select public.admin_set_member_status($1, 'suspended', $2)`, [ID.clientB, await memberUpdatedAt(db, ID.clientB)]);
  await insertInvitedUser(db, "90000000-0000-4000-8000-000000000005", "beta-sub@beta.test", "inviter-suspended");
  expectError("suspended inviter's invitation cannot be accepted", await run(db, null, `select public.admin_accept_invitation($1, $2)`, [
    hash("inviter-suspended"), "90000000-0000-4000-8000-000000000005",
  ], "service_role"), "inviter_not_authorized");
  await run(db, ID.super1, `select public.admin_set_member_status($1, 'active', $2)`, [ID.clientB, await memberUpdatedAt(db, ID.clientB)]);

  expectError("authenticated users cannot accept directly", await run(db, ID.student3,
    `select public.admin_accept_invitation($1, $2)`, [hash("mismatch-invite"), ID.student3]), "permission denied");
  expectError("authenticated users cannot preview tokens", await run(db, ID.student3,
    `select * from public.admin_invitation_preview($1)`, [hash("mismatch-invite")]), "permission denied");

  // --- Students and registration --------------------------------------------------------
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ('90000000-0000-4000-8000-000000000009', 'fresh@example.test', '{"role":"admin","full_name":"Fresh"}')`);
  const freshId = "90000000-0000-4000-8000-000000000009";
  const fresh = (await db.query(`select role, full_name, is_active from public.profiles where id = $1`, [freshId])).rows[0];
  assert(
    "registration creates an active student profile and ignores privileged metadata",
    fresh?.role === "student" && fresh?.full_name === "Fresh" && fresh?.is_active === true,
    JSON.stringify(fresh),
  );
  const onboardingBefore = await run(db, freshId, `select user_id from public.student_onboarding`);
  const onboardingWrite = await run(
    db,
    freshId,
    `insert into public.student_onboarding (user_id) values ($1) returning user_id, dashboard_tour_version`,
    [freshId],
  );
  assert(
    "onboarding starts as an application fallback and the student can persist the first row",
    onboardingBefore.ok && onboardingBefore.value.length === 0 && onboardingWrite.ok &&
      onboardingWrite.value[0]?.user_id === freshId && onboardingWrite.value[0]?.dashboard_tour_version === "dashboard-v1",
    JSON.stringify({ onboardingBefore, onboardingWrite }),
  );
  assert("student has no admin permission", (await scalar(db, ID.student1, `select public.admin_has_permission('support.view')`)) === false);
  expectError("student cannot open team directory", await run(db, ID.student1, `select * from public.admin_team_directory()`), "not_authorized");
  expectError("student cannot read dashboard summary", await run(db, ID.student1, `select public.admin_dashboard_summary()`), "not_authorized");
  const studentOwnSub = await run(db, ID.student1, `select id from public.subscriptions`);
  assert("student still reads own subscription", studentOwnSub.ok && studentOwnSub.value.length === 1);

  // --- Content permissions ----------------------------------------------------------------
  const draftPayload = {
    subject_id: ID.subject, topic_id: ID.topic, question_type: "objective", question_text: "New draft by client",
    status: "draft", options: [{ option_text: "A", is_correct: true }, { option_text: "B", is_correct: false }],
  };
  const draftSave = await run(db, ID.clientA, `select public.admin_save_question($1::jsonb)`, [JSON.stringify(draftPayload)]);
  assert("content editor saves draft", draftSave.ok, draftSave.error);
  expectError("content editor cannot publish", await run(db, ID.clientA, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ ...draftPayload, status: "published" }),
  ]), "not authorized");
  expectError("content editor cannot edit published question", await run(db, ID.clientA, `select public.admin_save_question($1::jsonb)`, [
    JSON.stringify({ ...draftPayload, id: ID.qPublished, status: "draft" }),
  ]), "not authorized");
  const directPublish = await run(db, ID.clientA, `update public.questions set status = 'published' where id = $1`, [ID.qDraft]);
  expectError("direct publish blocked by RLS", directPublish, "row-level security");
  const directArchive = await run(db, ID.clientA, `update public.questions set status = 'archived' where id = $1 returning id`, [ID.qPublished]);
  assert("direct change to published row affects nothing", directArchive.ok && directArchive.value.length === 0);
  expectError("core RPC not callable directly", await run(db, ID.clientA, `select public.admin_save_question_core($1::jsonb)`, [
    JSON.stringify(draftPayload),
  ]), "permission denied");
  const superPublish = await run(db, ID.super1, `update public.questions set status = 'published' where id = $1 returning id`, [ID.qDraft]);
  assert("super admin can publish", superPublish.ok && superPublish.value.length === 1, superPublish.error);

  // --- Audit visibility and immutability ------------------------------------------------
  const clientAudit = await run(db, ID.clientA, `select action, entity_id from public.admin_audit_logs`);
  const clientActions = (clientAudit.value ?? []).map((row) => row.action);
  assert("client admin sees own team audit", clientAudit.ok && clientActions.includes("update_admin_permissions"));
  assert(
    "client admin does not see other team audit",
    (clientAudit.value ?? []).every((row) => row.entity_id !== ID.clientB),
    JSON.stringify(clientAudit.value),
  );
  const superAudit = await run(db, ID.super1, `select count(*)::int as n from public.admin_audit_logs`);
  const allAudit = (await db.query(`select count(*)::int as n from public.admin_audit_logs`)).rows[0].n;
  assert("super admin sees all audit history", superAudit.ok && superAudit.value[0].n === allAudit);
  const auditMeta = (await db.query(`select metadata::text as m from public.admin_audit_logs where action = 'create_admin_invitation'`)).rows;
  assert("audit metadata never contains token hashes", auditMeta.every((row) => !row.m.includes(hash("client-invite"))));
  const mutate = await db.query(`update public.admin_audit_logs set action = 'x'`).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }));
  expectError("audit rows are immutable", mutate, "audit_log_immutable");

  // --- Permission removal while signed in ---------------------------------------------------
  const removeSupport = await run(db, ID.super1, `select public.admin_update_member_access($1, '{}', '{}', $2)`, [
    ID.subT, await memberUpdatedAt(db, ID.subT),
  ]);
  assert("super admin removes all support permissions", removeSupport.ok, removeSupport.error);
  const afterRemoval = await run(db, ID.subT, `select id from public.support_tickets`);
  assert("removed permissions stop working on the next request", afterRemoval.ok && afterRemoval.value.length === 0);

  // --- Invitation account binding and retry recovery ------------------------------------------
  const invite = (email, key) =>
    run(db, ID.super1, `select public.admin_create_invitation($1, 'Invited Person', 'sub_admin', null, null, $2, '{}', $3)`, [
      email, ["support.view"], hash(key),
    ]);
  const accountFor = async (key) =>
    (await run(db, null, `select * from public.admin_invitation_account($1)`, [hash(key)], "service_role")).value ?? [];
  const accept = (key, userId) =>
    run(db, null, `select public.admin_accept_invitation($1, $2)`, [hash(key), userId], "service_role");

  assert("invitation created for binding checks", (await invite("bound@tabtech.test", "bound-invite")).ok);
  const unrelated = "90000000-0000-4000-8000-0000000000b1";
  await db.query(`insert into auth.users (id, email) values ($1, 'bound@tabtech.test')`, [unrelated]);
  expectError("later self-registration with the invited email is not promoted", await accept("bound-invite", unrelated), "account_not_eligible");
  const unrelatedState = (await db.query(
    `select p.role, exists (select 1 from public.admin_memberships m where m.user_id = p.id) as member from public.profiles p where p.id = $1`,
    [unrelated],
  )).rows[0];
  assert("unrelated account keeps its student role and gets no membership", unrelatedState.role === "student" && !unrelatedState.member);
  assert("unrelated account is never offered for recovery or cleanup", (await accountFor("bound-invite")).length === 0);

  assert("invitation created for recovery checks", (await invite("resume@tabtech.test", "resume-invite")).ok);
  const resumed = "90000000-0000-4000-8000-0000000000b2";
  await insertInvitedUser(db, resumed, "resume@tabtech.test", "resume-invite");
  const pendingAccount = await accountFor("resume-invite");
  assert(
    "account left by an interrupted acceptance is found for retry",
    pendingAccount.length === 1 && pendingAccount[0].user_id === resumed && pendingAccount[0].recoverable === true,
    JSON.stringify(pendingAccount),
  );
  const resumedAccept = await accept("resume-invite", resumed);
  assert("retry completes acceptance on the same account", resumedAccept.ok, resumedAccept.error);
  const boundAccount = await accountFor("resume-invite");
  assert("accepted account is no longer recoverable or discardable", boundAccount[0]?.recoverable === false);
  expectError("retry after success is refused as used", await accept("resume-invite", resumed), "invitation_used");

  assert("invitation created for marker checks", (await invite("marker@tabtech.test", "marker-invite")).ok);
  const wrongMarker = "90000000-0000-4000-8000-0000000000b3";
  await insertInvitedUser(db, wrongMarker, "marker@tabtech.test", "resume-invite");
  assert("account stamped for another invitation is not matched", (await accountFor("marker-invite")).length === 0);
  expectError("account stamped for another invitation is not promoted", await accept("marker-invite", wrongMarker), "account_not_eligible");

  assert("invitation created for activity checks", (await invite("active@tabtech.test", "activity-invite")).ok);
  const withActivity = "90000000-0000-4000-8000-0000000000b4";
  await insertInvitedUser(db, withActivity, "active@tabtech.test", "activity-invite");
  await db.query(
    `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
     select $1, id, 'trial', 'trial', now(), now() + interval '3 days' from public.subscription_plans order by created_at limit 1`,
    [withActivity],
  );
  const activeAccount = await accountFor("activity-invite");
  assert("stamped account with activity is not recoverable", activeAccount.length === 1 && activeAccount[0].recoverable === false);
  expectError("stamped account with activity is not promoted", await accept("activity-invite", withActivity), "account_not_eligible");
  expectError("authenticated users cannot look up invitation accounts", await run(db, ID.super1,
    `select * from public.admin_invitation_account($1)`, [hash("activity-invite")]), "permission denied");

  // --- Catalog audit: no broad admin check left anywhere ---------------------------------------
  const policyUses = (await db.query(
    `select schemaname || '.' || tablename || '.' || policyname as p from pg_policies
     where coalesce(qual, '') ~ 'is_admin\\(' or coalesce(with_check, '') ~ 'is_admin\\('
        or coalesce(qual, '') ~ 'role = ''admin''' or coalesce(with_check, '') ~ 'role = ''admin'''`,
  )).rows.map((row) => row.p);
  assert("no table or storage policy uses is_admin() or a raw admin role check", policyUses.length === 0, JSON.stringify(policyUses));
  const functionUses = (await db.query(
    `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosrc ~ 'is_admin\\(' and p.proname <> 'is_admin' order by 1`,
  )).rows.map((row) => row.proname);
  assert(
    "only gated or internal functions still call is_admin()",
    JSON.stringify(functionUses) ===
      JSON.stringify(["admin_dashboard_summary", "admin_reply_to_support_ticket_core", "admin_save_question_core", "admin_update_support_ticket_core"]),
    JSON.stringify(functionUses),
  );
  const exposed = async (role) =>
    (await db.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'admin\\_%' and has_function_privilege($1, p.oid, 'execute') order by 1`,
      [role],
    )).rows.map((row) => row.proname);
  const authExposed = await exposed("authenticated");
  assert(
    "signed-in users can execute only the intended admin entry points",
    JSON.stringify(authExposed) ===
      JSON.stringify([
        "admin_can_edit_question", "admin_can_view_audit", "admin_change_member_level", "admin_create_invitation",
        "admin_create_team", "admin_current_access", "admin_dashboard_summary", "admin_has_permission", "admin_list_audit",
        "admin_list_invitations", "admin_list_teams", "admin_reply_to_support_ticket", "admin_revoke_invitation",
        "admin_save_question", "admin_set_member_status", "admin_support_students", "admin_team_directory",
        "admin_update_member_access", "admin_update_support_ticket",
      ]),
    JSON.stringify(authExposed),
  );
  const anonExposed = await exposed("anon");
  assert("anonymous users can execute no admin function", anonExposed.length === 0, JSON.stringify(anonExposed));
  const tableGrants = (await db.query(
    `select table_name || ':' || grantee || ':' || privilege_type as g from information_schema.role_table_grants
     where table_schema = 'public' and table_name in ('admin_memberships', 'admin_invitations', 'admin_teams', 'admin_permission_registry')
       and grantee in ('anon', 'authenticated')`,
  )).rows.map((row) => row.g);
  assert("admin tables have no direct API grants", tableGrants.length === 0, JSON.stringify(tableGrants));

  // --- Level change and last super admin ----------------------------------------------------
  const levelChange = await run(db, ID.super1, `select public.admin_change_member_level($1, 'client_admin', $2, null, $3)`, [
    ID.subT, ID.teamA, await memberUpdatedAt(db, ID.subT),
  ]);
  assert("super admin changes level and resets grants", levelChange.ok, levelChange.error);
  expectError("super admin cannot suspend self", await run(db, ID.super1,
    `select public.admin_set_member_status($1, 'suspended', $2)`, [ID.super1, await memberUpdatedAt(db, ID.super1)]),
    "cannot_modify_self");
  expectError("level change cannot mint super admins", await run(db, ID.super1,
    `select public.admin_change_member_level($1, 'super_admin', null, null, $2)`, [ID.clientB, await memberUpdatedAt(db, ID.clientB)]),
    "use_bootstrap_for_super_admin");

  // Two super admins suspend each other at the same time: exactly one may succeed.
  const s1At = await memberUpdatedAt(db, ID.super1);
  const s2At = await memberUpdatedAt(db, ID.super2);
  await db.query("begin");
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [ID.super1]);
  await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
  await db.query(`set local role authenticated`);
  const firstOutcome = await db
    .query(`select public.admin_set_member_status($1, 'suspended', $2)`, [ID.super2, s2At])
    .then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }));
  const secondPromise = (async () => {
    await db2.query("begin");
    try {
      await db2.query(`select set_config('request.jwt.claim.sub', $1, true)`, [ID.super2]);
      await db2.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
      await db2.query(`set local role authenticated`);
      await db2.query(`select public.admin_set_member_status($1, 'suspended', $2)`, [ID.super1, s1At]);
      await db2.query("commit");
      return { ok: true };
    } catch (error) {
      await db2.query("rollback");
      return { ok: false, error: error.message };
    }
  })();
  await new Promise((resolve) => setTimeout(resolve, 300));
  await db.query(firstOutcome.ok ? "commit" : "rollback");
  const secondOutcome = await secondPromise;
  const activeSupers = (await db.query(`select count(*)::int as n from public.admin_memberships where level = 'super_admin' and status = 'active'`)).rows[0].n;
  assert(
    "concurrent mutual suspension leaves one active super admin",
    firstOutcome.ok !== secondOutcome.ok && activeSupers === 1,
    JSON.stringify({ firstOutcome, secondOutcome, activeSupers }),
  );
  const suspendedSuper = await scalar(db, ID.super2, `select public.is_super_admin()`);
  assert("suspended super admin loses super access", suspendedSuper === false);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
