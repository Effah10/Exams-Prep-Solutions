/**
 * Isolated verification for migration 015 admin support inbox RPCs.
 * Does not touch the live Supabase project. Does not message live tickets.
 *
 * Usage:
 *   cd scripts/local-015-admin-support-verify
 *   npm install
 *   node run.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const sibling011 = path.join(repoRoot, "scripts", "local-011-verify");
const sibling014 = path.join(repoRoot, "scripts", "local-014-support-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55435;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const ADMIN_C = "c3333333-3333-4333-8333-333333333333";
const STUDENT_INACTIVE = "d4444444-4444-4444-8444-444444444444";
const ADMIN_INACTIVE = "e5555555-5555-4555-8555-555555555555";

const results = [];

function assert(name, cond, detail = "") {
  if (cond) {
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } else {
    results.push({ name, ok: false, detail });
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** Prefer Postgres text so microsecond precision survives the node-pg round trip. */
async function ticketUpdatedAt(client, ticketId) {
  const { rows } = await client.query(
    `select updated_at::text as updated_at from public.support_tickets where id = $1`,
    [ticketId],
  );
  return rows[0]?.updated_at ?? null;
}

async function auditCount(client, action, entityId) {
  const { rows } = await client.query(
    `select count(*)::int as n
     from public.admin_audit_logs
     where action = $1
       and ($2::uuid is null or entity_id = $2)`,
    [action, entityId ?? null],
  );
  return rows[0]?.n ?? 0;
}

function dbConfig(database = "eps_015_support") {
  return {
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database,
  };
}

/** Independent connection for concurrent RPC races. */
async function asRoleOnNewClient(userId, role, fn) {
  const c = new pg.Client(dbConfig());
  await c.connect();
  try {
    await c.query("begin");
    if (userId) {
      await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
      await c.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    } else {
      await c.query(`select set_config('request.jwt.claim.sub', '', true)`);
      await c.query(`select set_config('request.jwt.claim.role', 'anon', true)`);
    }
    await c.query(`set local role ${role}`);
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    await c.end().catch(() => {});
  }
}

async function loadEmbeddedPostgres() {
  const candidates = [
    path.join(__dirname, "node_modules", "embedded-postgres", "dist", "index.js"),
    path.join(sibling014, "node_modules", "embedded-postgres", "dist", "index.js"),
    path.join(sibling011, "node_modules", "embedded-postgres", "dist", "index.js"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = await import(pathToFileURL(candidate).href);
      return mod.default ?? mod;
    } catch {
      // try next
    }
  }
  throw new Error("embedded-postgres missing. Run npm install in scripts/local-015-admin-support-verify");
}

async function execSql(client, sql, label) {
  try {
    await client.query(sql);
  } catch (err) {
    throw new Error(`${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function asRole(client, userId, role, fn) {
  await client.query("begin");
  try {
    if (userId) {
      await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
      await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    } else {
      await client.query(`select set_config('request.jwt.claim.sub', '', true)`);
      await client.query(`select set_config('request.jwt.claim.role', 'anon', true)`);
    }
    await client.query(`set local role ${role}`);
    const out = await fn();
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
}

async function tryAs(client, userId, role, fn) {
  try {
    return { ok: true, value: await asRole(client, userId, role, fn) };
  } catch (err) {
    return { ok: false, msg: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  const EmbeddedPostgres = await loadEmbeddedPostgres();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });

  console.log("Starting embedded Postgres on port", port);
  await postgres.initialise();
  await postgres.start();

  const admin = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "postgres",
  });
  await admin.connect();
  await admin.query(`drop database if exists eps_015_support`);
  await admin.query(`
    create database eps_015_support
      with encoding 'UTF8'
      template template0
      lc_collate 'C'
      lc_ctype 'C'
  `);
  await admin.end();

  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "eps_015_support",
  });
  await client.connect();

  try {
    await execSql(
      client,
      fs.readFileSync(path.join(sibling011, "auth_stub.sql"), "utf8"),
      "auth_stub",
    );

    const migrations = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const mig014 = migrations.find((f) => f.includes("_014_"));
    if (!mig014) {
      throw new Error("migration 014 not found");
    }
    const pre014 = migrations.filter((f) => f < mig014);
    const post014 = migrations.filter((f) => f > mig014);

    for (const file of pre014) {
      if (file.includes("_013_")) {
        await execSql(
          client,
          fs.readFileSync(
            path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql"),
            "utf8",
          ),
          "storage_stub",
        );
      }
      console.log("Migration", file);
      await execSql(client, fs.readFileSync(path.join(migrationsDir, file), "utf8"), file);
    }

    // Seed before 014 so short historical rows exist for backfill (same as local-014).
    await execSql(
      client,
      fs.readFileSync(path.join(sibling014, "seed.sql"), "utf8"),
      "seed014",
    );

    console.log("Migration", mig014);
    await execSql(client, fs.readFileSync(path.join(migrationsDir, mig014), "utf8"), mig014);

    for (const file of post014) {
      console.log("Migration", file);
      await execSql(client, fs.readFileSync(path.join(migrationsDir, file), "utf8"), file);
    }

    // Inactive administrator fixture (014 seed has active admin only).
    await execSql(
      client,
      `
      insert into auth.users (id, email) values
        ('${ADMIN_INACTIVE}', 'admin-inactive@example.test')
      on conflict (id) do nothing;
      insert into public.profiles (id, role, full_name, phone, country_code, candidate_type, school_name, is_active)
      values (
        '${ADMIN_INACTIVE}',
        'admin',
        'Admin Inactive',
        null,
        'GH',
        null,
        null,
        false
      )
      on conflict (id) do update
      set role = excluded.role, is_active = excluded.is_active;
      `,
      "seed_inactive_admin",
    );

    const { rows: isAdminDefs } = await client.query(
      `select pg_get_functiondef('public.is_admin()'::regprocedure) as def`,
    );
    assert(
      "is_admin requires active admin",
      String(isAdminDefs[0]?.def ?? "").includes("role = 'admin'") &&
        String(isAdminDefs[0]?.def ?? "").includes("is_active = true"),
      isAdminDefs[0]?.def,
    );

    // Confirm no legacy audit triggers on tickets/replies (RPC-inline audit is authoritative).
    const { rows: auditTriggers } = await client.query(
      `select t.tgname, c.relname
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('support_tickets', 'support_ticket_replies', 'admin_audit_logs')
         and not t.tgisinternal
         and t.tgname ilike '%audit%'`,
    );
    assert("no separate audit triggers on ticket tables", auditTriggers.length === 0, JSON.stringify(auditTriggers));

    // Student creates ticket
    const createSub = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    let r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_create_support_ticket(
           'billing'::public.ticket_category,
           'Weekly usage question',
           'Can the weekly usage limit be increased for my plan?',
           $1::uuid
         )`,
        [createSub],
      );
      return rows[0];
    });
    assert("student creates ticket", r.ok, r.msg);
    const ticket = r.value;
    const ticketId = ticket?.id;

    // Admin reads ticket
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select id, reference, status, priority, updated_at::text as updated_at from public.support_tickets where id = $1`,
        [ticketId],
      );
      return rows[0];
    });
    assert("admin can select ticket", r.ok && r.value?.id === ticketId, r.msg);
    let updatedAt = r.value?.updated_at;

    // ---- Authorization: inactive admin, student, anon ----
    r = await tryAs(client, ADMIN_INACTIVE, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket($1::uuid, 'closed'::public.ticket_status, 'high'::public.ticket_priority, $2::timestamptz)`,
        [ticketId, updatedAt],
      );
    });
    assert("inactive admin cannot call admin_update", !r.ok && String(r.msg).includes("not_authorized"), r.msg);

    r = await tryAs(client, ADMIN_INACTIVE, "authenticated", async () => {
      await client.query(
        `select public.admin_reply_to_support_ticket($1::uuid, 'Inactive admin reply', false, $2::uuid, $3::timestamptz, false)`,
        [ticketId, "f0000000-0000-4000-8000-000000000001", updatedAt],
      );
    });
    assert("inactive admin cannot call admin_reply", !r.ok && String(r.msg).includes("not_authorized"), r.msg);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket($1::uuid, 'closed'::public.ticket_status, 'high'::public.ticket_priority, $2::timestamptz)`,
        [ticketId, updatedAt],
      );
    });
    assert("student cannot call admin_update", !r.ok, r.msg);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.admin_reply_to_support_ticket($1::uuid, 'Nope', false, $2::uuid, $3::timestamptz, false)`,
        [ticketId, "f1111111-1111-4111-8111-111111111111", updatedAt],
      );
    });
    assert("student cannot call admin_reply", !r.ok, r.msg);

    r = await tryAs(client, null, "anon", async () => {
      await client.query(
        `select public.admin_update_support_ticket($1::uuid, 'open'::public.ticket_status, 'low'::public.ticket_priority, now())`,
        [ticketId],
      );
    });
    assert("anon cannot call admin_update", !r.ok, r.msg);

    r = await tryAs(client, null, "anon", async () => {
      await client.query(
        `select public.admin_reply_to_support_ticket($1::uuid, 'Anon', false, $2::uuid, now(), false)`,
        [ticketId, "f0000000-0000-4000-8000-000000000002"],
      );
    });
    assert("anon cannot call admin_reply", !r.ok, r.msg);

    // Null status/priority rejected
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket($1::uuid, null::public.ticket_status, 'medium'::public.ticket_priority, $2::timestamptz)`,
        [ticketId, updatedAt],
      );
    });
    assert("null status rejected", !r.ok && String(r.msg).includes("invalid_input"), r.msg);

    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket($1::uuid, 'open'::public.ticket_status, null::public.ticket_priority, $2::timestamptz)`,
        [ticketId, updatedAt],
      );
    });
    assert("null priority rejected", !r.ok && String(r.msg).includes("invalid_input"), r.msg);

    // Inactive student cannot create
    r = await tryAs(client, STUDENT_INACTIVE, "authenticated", async () => {
      await client.query(
        `select public.student_create_support_ticket('account', 'Inactive subject', 'Inactive description long enough', $1::uuid)`,
        ["f2222222-2222-4222-8222-222222222222"],
      );
    });
    assert("inactive student cannot create", !r.ok, r.msg);

    // Direct writes blocked after 015
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `update public.support_tickets set status = 'closed' where id = $1`,
        [ticketId],
      );
    });
    assert("admin cannot UPDATE tickets directly", !r.ok, r.msg);

    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `insert into public.support_ticket_replies (ticket_id, author_id, message, is_admin_reply, is_internal)
         values ($1, $2, 'Direct admin insert', true, false)`,
        [ticketId, ADMIN_C],
      );
    });
    assert("admin cannot INSERT replies directly", !r.ok, r.msg);

    // ---- Simultaneous identical reply retries ----
    updatedAt = await ticketUpdatedAt(client, ticketId);
    const concurrentSub = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const concurrentMsg = "Thanks — we are reviewing your weekly usage request.";
    const auditsBeforeReply = await auditCount(client, "create_support_reply", null);

    const [raceA, raceB] = await Promise.all([
      asRoleOnNewClient(ADMIN_C, "authenticated", async (c) => {
        const { rows } = await c.query(
          `select * from public.admin_reply_to_support_ticket(
             $1::uuid, $2::text, false, $3::uuid, $4::timestamptz, false
           )`,
          [ticketId, concurrentMsg, concurrentSub, updatedAt],
        );
        return rows[0];
      }).then(
        (value) => ({ ok: true, value }),
        (err) => ({ ok: false, msg: err instanceof Error ? err.message : String(err) }),
      ),
      asRoleOnNewClient(ADMIN_C, "authenticated", async (c) => {
        const { rows } = await c.query(
          `select * from public.admin_reply_to_support_ticket(
             $1::uuid, $2::text, false, $3::uuid, $4::timestamptz, false
           )`,
          [ticketId, concurrentMsg, concurrentSub, updatedAt],
        );
        return rows[0];
      }).then(
        (value) => ({ ok: true, value }),
        (err) => ({ ok: false, msg: err instanceof Error ? err.message : String(err) }),
      ),
    ]);

    assert("concurrent identical reply A succeeds", raceA.ok, raceA.msg);
    assert("concurrent identical reply B succeeds", raceB.ok, raceB.msg);
    assert(
      "concurrent identical replies return same id",
      raceA.ok && raceB.ok && raceA.value?.id === raceB.value?.id,
      `${raceA.value?.id} vs ${raceB.value?.id}`,
    );
    const publicReplyId = raceA.value?.id;

    const auditsAfterReply = await auditCount(client, "create_support_reply", publicReplyId);
    assert(
      "exactly one audit for concurrent identical reply",
      auditsAfterReply - auditsBeforeReply === 1,
      `delta=${auditsAfterReply - auditsBeforeReply}`,
    );

    // Serial idempotent retry — still one audit, same reply
    updatedAt = await ticketUpdatedAt(client, ticketId);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid, $2::text, false, $3::uuid, $4::timestamptz, false
         )`,
        [ticketId, concurrentMsg, concurrentSub, updatedAt],
      );
      return rows[0];
    });
    assert("admin reply retry is idempotent", r.ok && r.value?.id === publicReplyId, r.msg);
    assert(
      "idempotent retry does not duplicate audit",
      (await auditCount(client, "create_support_reply", publicReplyId)) === auditsAfterReply,
    );

    // Submission reuse with different message
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_reply_to_support_ticket(
           $1::uuid, 'Different message for same submission id', false, $2::uuid, $3::timestamptz, false
         )`,
        [ticketId, concurrentSub, updatedAt],
      );
    });
    assert("submission reuse with different message rejected", !r.ok && String(r.msg).includes("submission_reuse"), r.msg);

    // Student sees public reply, not internals
    const { rows: afterPublic } = await client.query(
      `select updated_at::text as updated_at, status from public.support_tickets where id = $1`,
      [ticketId],
    );
    updatedAt = afterPublic[0].updated_at;

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id, message, is_internal from public.support_ticket_replies where ticket_id = $1 order by created_at`,
        [ticketId],
      );
      return rows;
    });
    assert("student can read public reply", r.ok && r.value.some((row) => row.id === publicReplyId), r.msg);

    // Internal note + audit
    const noteSub = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const auditsBeforeNote = await auditCount(client, "create_support_internal_note", null);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid, 'Internal: check billing entitlement row.', true, $2::uuid, $3::timestamptz, false
         )`,
        [ticketId, noteSub, updatedAt],
      );
      return rows[0];
    });
    assert("admin internal note succeeds", r.ok && r.value?.is_internal === true, r.msg);
    const noteId = r.value?.id;
    assert(
      "exactly one audit for internal note",
      (await auditCount(client, "create_support_internal_note", noteId)) - auditsBeforeNote === 1,
    );

    const { rows: noteAuditMeta } = await client.query(
      `select metadata from public.admin_audit_logs where entity_id = $1 and action = 'create_support_internal_note'`,
      [noteId],
    );
    const noteMeta = JSON.stringify(noteAuditMeta[0]?.metadata ?? {});
    assert(
      "internal note audit omits message body",
      !noteMeta.includes("Internal: check billing") && noteMeta.includes("message_length"),
      noteMeta,
    );

    const { rows: statusAfterNote } = await client.query(
      `select status, updated_at::text as updated_at from public.support_tickets where id = $1`,
      [ticketId],
    );
    assert(
      "internal note does not change status",
      statusAfterNote[0]?.status === afterPublic[0].status,
      statusAfterNote[0]?.status,
    );
    updatedAt = statusAfterNote[0].updated_at;

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id from public.support_ticket_replies where id = $1`,
        [noteId],
      );
      return rows;
    });
    assert("student cannot read internal note", r.ok && r.value.length === 0, r.msg);

    // ---- Stale distinct edits (optimistic concurrency) ----
    const auditsBeforeUpdate = await auditCount(client, "update_support_ticket", ticketId);
    const tokenA = updatedAt;
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_update_support_ticket(
           $1::uuid, 'in_progress'::public.ticket_status, 'high'::public.ticket_priority, $2::timestamptz
         )`,
        [ticketId, tokenA],
      );
      return rows[0];
    });
    assert("first distinct status update succeeds", r.ok && r.value?.status === "in_progress", r.msg);
    assert(
      "exactly one audit for status update",
      (await auditCount(client, "update_support_ticket", ticketId)) - auditsBeforeUpdate === 1,
    );

    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket(
           $1::uuid, 'waiting'::public.ticket_status, 'low'::public.ticket_priority, $2::timestamptz
         )`,
        [ticketId, tokenA],
      );
    });
    assert(
      "stale distinct edit is rejected",
      !r.ok && String(r.msg).includes("concurrent_modification"),
      r.msg,
    );
    assert(
      "stale distinct edit does not add audit",
      (await auditCount(client, "update_support_ticket", ticketId)) - auditsBeforeUpdate === 1,
    );

    // Resolve then student reply reopens
    updatedAt = await ticketUpdatedAt(client, ticketId);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_update_support_ticket(
           $1::uuid, 'resolved'::public.ticket_status, 'medium'::public.ticket_priority, $2::timestamptz
         )`,
        [ticketId, updatedAt],
      );
      return rows[0];
    });
    assert("admin resolves ticket", r.ok && r.value?.status === "resolved", r.msg);
    updatedAt = await ticketUpdatedAt(client, ticketId);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, 'Thanks — still need a higher limit please.', $2::uuid)`,
        [ticketId, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
      );
      return rows[0];
    });
    assert("student reply on resolved succeeds", r.ok, r.msg);
    const { rows: reopened } = await client.query(
      `select status, updated_at::text as updated_at from public.support_tickets where id = $1`,
      [ticketId],
    );
    assert("student reply reopens resolved to open", reopened[0]?.status === "open", reopened[0]?.status);
    updatedAt = reopened[0].updated_at;

    // Explicit stale token rejection
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_update_support_ticket(
           $1::uuid, 'closed'::public.ticket_status, 'low'::public.ticket_priority, $2::timestamptz
         )`,
        [ticketId, "2000-01-01T00:00:00.000Z"],
      );
    });
    assert("stale expected_updated_at is rejected", !r.ok && String(r.msg).includes("concurrent_modification"), r.msg);

    // Close then student blocked; admin public reply without reopen blocked; with reopen ok
    updatedAt = await ticketUpdatedAt(client, ticketId);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_update_support_ticket(
           $1::uuid, 'closed'::public.ticket_status, 'medium'::public.ticket_priority, $2::timestamptz
         )`,
        [ticketId, updatedAt],
      );
      return rows[0];
    });
    assert("admin closes ticket", r.ok && r.value?.status === "closed", r.msg);
    updatedAt = await ticketUpdatedAt(client, ticketId);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.student_reply_to_support_ticket($1::uuid, 'Should fail on closed', $2::uuid)`,
        [ticketId, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"],
      );
    });
    assert("student cannot reply to closed ticket", !r.ok && String(r.msg).includes("ticket_closed"), r.msg);

    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `select public.admin_reply_to_support_ticket(
           $1::uuid, 'Public without reopen', false, $2::uuid, $3::timestamptz, false
         )`,
        [ticketId, "f3333333-3333-4333-8333-333333333333", updatedAt],
      );
    });
    assert("admin public reply on closed without reopen fails", !r.ok && String(r.msg).includes("ticket_closed"), r.msg);

    updatedAt = await ticketUpdatedAt(client, ticketId);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid, 'Reopening with a public reply.', false, $2::uuid, $3::timestamptz, true
         )`,
        [ticketId, "f4444444-4444-4444-8444-444444444444", updatedAt],
      );
      return rows[0];
    });
    const { rows: afterReopen } = await client.query(
      `select status from public.support_tickets where id = $1`,
      [ticketId],
    );
    assert(
      "admin public reply with reopen sets open",
      r.ok && afterReopen[0]?.status === "open",
      `${r.msg || ""} status=${afterReopen[0]?.status}`,
    );
  } finally {
    await client.end().catch(() => {});
    await postgres.stop();
  }

  const failed = results.filter((x) => !x.ok);
  console.log("\n--- Summary ---");
  console.log(`Passed ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    for (const f of failed) console.error(`- ${f.name}${f.detail ? `: ${f.detail}` : ""}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
