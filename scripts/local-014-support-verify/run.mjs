/**
 * Isolated verification for migration 014 student support tickets.
 * Does not touch the live Supabase project.
 *
 * Usage (from repo root):
 *   cd scripts/local-014-support-verify
 *   npm install
 *   node run.mjs
 *
 * Reuses embedded-postgres from scripts/local-011-verify/node_modules when present.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const sibling011 = path.join(repoRoot, "scripts", "local-011-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55434;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const STUDENT_B = "b2222222-2222-4222-8222-222222222222";
const ADMIN_C = "c3333333-3333-4333-8333-333333333333";
const STUDENT_INACTIVE = "d4444444-4444-4444-8444-444444444444";
const PRE_SHORT_ID = "e1111111-1111-4111-8111-111111111101";
const PRE_WAITING_ID = "e1111111-1111-4111-8111-111111111102";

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

async function loadEmbeddedPostgres() {
  const candidates = [
    path.join(__dirname, "node_modules", "embedded-postgres", "dist", "index.js"),
    path.join(sibling011, "node_modules", "embedded-postgres", "dist", "index.js"),
  ];
  const errors = [];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) {
      continue;
    }
    try {
      const mod = await import(pathToFileURL(candidate).href);
      return mod.default ?? mod;
    } catch (err) {
      errors.push(`${candidate}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(
    `embedded-postgres missing or incomplete.\n${errors.join("\n")}\nRun: cd scripts/local-014-support-verify && npm install`,
  );
}

async function execSql(client, sql, label) {
  try {
    await client.query(sql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${label}: ${msg}`);
  }
}

function listMigrations() {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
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
    const value = await asRole(client, userId, role, fn);
    return { ok: true, value };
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
  await admin.query(`
    select pg_terminate_backend(pid)
    from pg_stat_activity
    where datname = 'eps_014_support' and pid <> pg_backend_pid()
  `).catch(() => {});
  await admin.query(`drop database if exists eps_014_support`);
  await admin.query(`
    create database eps_014_support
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
    database: "eps_014_support",
  });
  await client.connect();
  await client.query(`set client_encoding to 'UTF8'`);

  try {
    console.log("Applying auth stub…");
    await execSql(
      client,
      fs.readFileSync(path.join(sibling011, "auth_stub.sql"), "utf8"),
      "auth_stub",
    );

    const migrations = listMigrations();
    const pre014 = migrations.filter((f) => !f.includes("_014_"));
    const mig014 = migrations.find((f) => f.includes("_014_"));
    if (!mig014) {
      throw new Error("migration 014 not found");
    }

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

    await execSql(
      client,
      fs.readFileSync(path.join(__dirname, "seed.sql"), "utf8"),
      "seed",
    );

    const { rows: preRows } = await client.query(
      `select id, subject, description, status from public.support_tickets where id = $1`,
      [PRE_SHORT_ID],
    );
    assert("pre-014 short subject fixture exists", preRows[0]?.subject === "Hi");
    assert("pre-014 short description fixture exists", preRows[0]?.description === "Too short");

    console.log("Migration", mig014);
    await execSql(client, fs.readFileSync(path.join(migrationsDir, mig014), "utf8"), mig014);

    const { rows: preserved } = await client.query(
      `select subject, description, reference, client_submission_id, status
       from public.support_tickets where id = $1`,
      [PRE_SHORT_ID],
    );
    assert(
      "014 preserves historical short subject unchanged",
      preserved[0]?.subject === "Hi",
      preserved[0]?.subject,
    );
    assert(
      "014 preserves historical short description unchanged",
      preserved[0]?.description === "Too short",
      preserved[0]?.description,
    );
    assert("014 backfills reference", /^EPS-T-[A-Z0-9]{6,12}$/.test(preserved[0]?.reference ?? ""));
    assert("014 backfills client_submission_id", Boolean(preserved[0]?.client_submission_id));

    // Status-only update on a short legacy row must not fail (no table-level min-length CHECK).
    await client.query(
      `update public.support_tickets set status = 'in_progress', updated_at = now() where id = $1`,
      [PRE_SHORT_ID],
    );
    await client.query(
      `update public.support_tickets set status = 'open', updated_at = now() where id = $1`,
      [PRE_SHORT_ID],
    );
    const { rows: afterStatus } = await client.query(
      `select subject, description, status from public.support_tickets where id = $1`,
      [PRE_SHORT_ID],
    );
    assert(
      "status update on short historical ticket succeeds",
      afterStatus[0]?.status === "open" &&
        afterStatus[0]?.subject === "Hi" &&
        afterStatus[0]?.description === "Too short",
      JSON.stringify(afterStatus[0]),
    );

    const { rows: pgcryptoFns } = await client.query(`
      select n.nspname as schema_name, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where p.proname in ('digest', 'gen_random_bytes')
      order by p.proname, n.nspname
    `);
    assert(
      "pgcrypto digest lives in extensions",
      pgcryptoFns.some((r) => r.proname === "digest" && r.schema_name === "extensions"),
      JSON.stringify(pgcryptoFns),
    );
    assert(
      "pgcrypto gen_random_bytes lives in extensions",
      pgcryptoFns.some((r) => r.proname === "gen_random_bytes" && r.schema_name === "extensions"),
      JSON.stringify(pgcryptoFns),
    );

    // Create RPC rejects short new submissions while legacy shorts remain.
    let r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.student_create_support_ticket('technical', 'Hi', 'Too short', gen_random_uuid())`,
      );
    });
    assert("create RPC rejects short subject/description", !r.ok, r.msg);
    const { rows: policies } = await client.query(`
      select tablename, policyname, cmd
      from pg_policies
      where schemaname = 'public'
        and tablename in ('support_tickets', 'support_ticket_replies')
      order by tablename, policyname
    `);
    console.log(
      "policies:",
      policies.map((p) => `${p.tablename}:${p.policyname}/${p.cmd}`).join(", "),
    );
    assert(
      "no student insert policy on replies",
      !policies.some((p) => p.policyname.includes("insert_student")),
    );
    assert(
      "no student insert policy on tickets",
      !policies.some((p) => p.tablename === "support_tickets" && p.cmd === "INSERT"),
    );
    assert(
      "admin insert policy remains on replies",
      policies.some((p) => p.policyname === "support_ticket_replies_insert_admin"),
    );
    assert(
      "select policy exists on replies",
      policies.some((p) => p.policyname === "support_ticket_replies_select_own_or_admin"),
    );

    const { rows: selectExpr } = await client.query(`
      select pg_get_expr(pol.polqual, pol.polrelid) as using_expr
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace nsp on nsp.oid = cls.relnamespace
      where nsp.nspname = 'public'
        and cls.relname = 'support_ticket_replies'
        and pol.polname = 'support_ticket_replies_select_own_or_admin'
    `);
    assert(
      "select policy hides internal notes from non-admins",
      /is_internal/i.test(selectExpr[0]?.using_expr ?? ""),
      selectExpr[0]?.using_expr,
    );

    // ---- anon ----
    r = await tryAs(client, null, "anon", async () => {
      await client.query(
        `select public.student_create_support_ticket('technical', 'Anon subject xx', 'Anon description long enough', gen_random_uuid())`,
      );
    });
    assert("anon cannot create ticket via RPC", !r.ok, r.msg);

    r = await tryAs(client, null, "anon", async () => {
      await client.query(
        `insert into public.support_tickets (student_id, category, subject, description)
         values ($1, 'other', 'Anon direct insert', 'Anon direct description long')`,
        [STUDENT_A],
      );
    });
    assert("anon cannot insert tickets directly", !r.ok, r.msg);

    // ---- inactive student ----
    r = await tryAs(client, STUDENT_INACTIVE, "authenticated", async () => {
      await client.query(
        `select public.student_create_support_ticket('account', 'Inactive subject', 'Inactive description long enough', gen_random_uuid())`,
      );
    });
    assert("inactive student cannot create ticket", !r.ok, r.msg);

    // ---- active student create ----
    const createSub = "11111111-aaaa-4111-8111-111111111111";
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_create_support_ticket(
           'technical'::public.ticket_category,
           'Photo upload failed',
           'Crop dialog stuck on saving after choosing JPG under 5 MB.',
           $1::uuid
         )`,
        [createSub],
      );
      return rows[0];
    });
    assert("active student can create ticket via RPC", r.ok, r.msg);
    const created = r.value;
    assert("create forces status open", created?.status === "open", created?.status);
    assert("create forces priority medium", created?.priority === "medium", created?.priority);
    assert("create owns student_id", created?.student_id === STUDENT_A);
    assert("create returns reference", /^EPS-T-[A-Z0-9]{6,12}$/.test(created?.reference ?? ""));

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_create_support_ticket(
           'technical'::public.ticket_category,
           'Photo upload failed',
           'Crop dialog stuck on saving after choosing JPG under 5 MB.',
           $1::uuid
         )`,
        [createSub],
      );
      return rows[0];
    });
    assert("create retry is idempotent", r.ok && r.value?.id === created?.id, r.msg);

    // Direct insert bypass blocked
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `insert into public.support_tickets (
           student_id, category, subject, description, status, priority, reference, client_submission_id
         ) values (
           $1, 'other', 'Direct insert subject', 'Direct insert description long enough',
           'closed', 'high', 'EPS-T-DIRECT01', gen_random_uuid()
         )`,
        [STUDENT_A],
      );
    });
    assert("student cannot INSERT tickets directly", !r.ok, r.msg);

    // Direct reply insert bypass blocked
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `insert into public.support_ticket_replies (ticket_id, author_id, message, is_admin_reply, is_internal)
         values ($1, $2, 'Direct reply bypass', false, false)`,
        [created.id, STUDENT_A],
      );
    });
    assert("student cannot INSERT replies directly", !r.ok, r.msg);

    // Student cannot choose rate-limit key/allowance
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.consume_support_ticket_rate_limit(repeat('a', 64), 9999, 1)`,
      );
    });
    assert("student cannot execute consume_support_ticket_rate_limit", !r.ok, r.msg);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select public.support_ticket_rate_limit_consume_for_uid($1::uuid, 'reply')`,
        [STUDENT_B],
      );
    });
    assert("student cannot execute uid rate-limit helper", !r.ok, r.msg);

    // Reply + idempotency
    const replySub = "22222222-bbbb-4222-8222-222222222222";
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, $2, $3::uuid)`,
        [created.id, "More detail about the browser and device.", replySub],
      );
      return rows[0];
    });
    assert("student can reply via RPC", r.ok, r.msg);
    const replyId = r.value?.id;

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, $2, $3::uuid)`,
        [created.id, "More detail about the browser and device.", replySub],
      );
      return rows[0];
    });
    assert("reply retry is idempotent", r.ok && r.value?.id === replyId, r.msg);

    const { rows: replyCount } = await client.query(
      `select count(*)::int as n from public.support_ticket_replies where ticket_id = $1 and client_submission_id = $2`,
      [created.id, replySub],
    );
    assert("duplicate reply did not insert twice", replyCount[0]?.n === 1, String(replyCount[0]?.n));

    // Submission id reuse on another ticket must be rejected.
    const otherTicket = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id from public.student_create_support_ticket(
           'account'::public.ticket_category,
           'Second ticket for reuse test',
           'Description long enough for a second ticket used in reuse checks.',
           gen_random_uuid()
         )`,
      );
      return rows[0].id;
    });
    assert("second ticket created for reuse test", otherTicket.ok, otherTicket.msg);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, $2, $3::uuid)`,
        [otherTicket.value, "Attempted reuse of an existing submission id.", replySub],
      );
    });
    assert(
      "reply rejects submission id reuse on another ticket",
      !r.ok && String(r.msg).includes("submission_reuse"),
      r.msg,
    );

    // Concurrent identical retries must return the same reply (lock + recheck).
    const concurrentSub = "44444444-dddd-4444-8444-444444444444";
    const concurrentMsg = "Concurrent identical retry message that is long enough.";
    await client.query(`delete from public.support_ticket_rate_limits`);

    async function replyOnFreshClient(ticketId, message, submissionId) {
      const c = new pg.Client({
        host: "127.0.0.1",
        port,
        user: "postgres",
        password: "postgres",
        database: "eps_014_support",
      });
      await c.connect();
      try {
        await c.query("begin");
        await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [STUDENT_A]);
        await c.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
        await c.query(`set local role authenticated`);
        const { rows } = await c.query(
          `select * from public.student_reply_to_support_ticket($1::uuid, $2, $3::uuid)`,
          [ticketId, message, submissionId],
        );
        await c.query("commit");
        return rows[0];
      } catch (err) {
        await c.query("rollback").catch(() => {});
        throw err;
      } finally {
        await c.end().catch(() => {});
      }
    }

    const concurrentPairs = await Promise.allSettled([
      replyOnFreshClient(otherTicket.value, concurrentMsg, concurrentSub),
      replyOnFreshClient(otherTicket.value, concurrentMsg, concurrentSub),
    ]);
    const concurrentOk = concurrentPairs.filter((p) => p.status === "fulfilled").map((p) => p.value);
    const concurrentFail = concurrentPairs.filter((p) => p.status === "rejected");
    assert(
      "concurrent identical reply retries both succeed",
      concurrentOk.length === 2 && concurrentFail.length === 0,
      concurrentFail.map((p) => String(p.reason)).join(" | "),
    );
    assert(
      "concurrent identical reply retries return same reply id",
      concurrentOk.length === 2 && concurrentOk[0]?.id === concurrentOk[1]?.id,
      JSON.stringify(concurrentOk.map((row) => row?.id)),
    );
    const { rows: concurrentCount } = await client.query(
      `select count(*)::int as n from public.support_ticket_replies
       where ticket_id = $1 and client_submission_id = $2`,
      [otherTicket.value, concurrentSub],
    );
    assert(
      "concurrent identical retries inserted one reply",
      concurrentCount[0]?.n === 1,
      String(concurrentCount[0]?.n),
    );

    // Cross-account
    r = await tryAs(client, STUDENT_B, "authenticated", async () => {
      await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, 'Hijack', gen_random_uuid())`,
        [created.id],
      );
    });
    assert("student B cannot reply to student A ticket", !r.ok, r.msg);

    r = await tryAs(client, STUDENT_B, "authenticated", async () => {
      const { rows } = await client.query(`select id from public.support_tickets where id = $1`, [
        created.id,
      ]);
      return rows;
    });
    assert("student B cannot select student A ticket", r.ok && r.value.length === 0, r.msg);

    // Reopen waiting → open
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, $2, gen_random_uuid())`,
        [PRE_WAITING_ID, "Here is the follow-up you asked for from waiting state."],
      );
      return rows[0];
    });
    assert("student can reply to waiting ticket", r.ok, r.msg);
    const { rows: waitingStatus } = await client.query(
      `select status from public.support_tickets where id = $1`,
      [PRE_WAITING_ID],
    );
    assert("waiting ticket reopens to open", waitingStatus[0]?.status === "open", waitingStatus[0]?.status);

    // Closed ticket
    await client.query(`update public.support_tickets set status = 'closed' where id = $1`, [
      created.id,
    ]);
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `select * from public.student_reply_to_support_ticket($1::uuid, 'Should fail', gen_random_uuid())`,
        [created.id],
      );
    });
    assert("student cannot reply to closed ticket", !r.ok, r.msg);

    // Admin internal note + visibility
    const internalId = "33333333-cccc-4333-8333-333333333333";
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      await client.query(
        `insert into public.support_ticket_replies (
           id, ticket_id, author_id, message, is_admin_reply, is_internal
         ) values ($1, $2, $3, 'Internal staff note — never show students', true, true)`,
        [internalId, PRE_WAITING_ID, ADMIN_C],
      );
      await client.query(
        `insert into public.support_ticket_replies (
           ticket_id, author_id, message, is_admin_reply, is_internal
         ) values ($1, $2, 'Visible support reply for the student', true, false)`,
        [PRE_WAITING_ID, ADMIN_C],
      );
    });
    assert("admin can insert internal + public replies", r.ok, r.msg);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id, message, is_internal from public.support_ticket_replies where ticket_id = $1 order by created_at`,
        [PRE_WAITING_ID],
      );
      return rows;
    });
    assert("student reply select succeeds", r.ok, r.msg);
    assert(
      "student cannot read internal notes",
      r.value.every((row) => row.is_internal === false) &&
        !r.value.some((row) => String(row.message).includes("Internal staff")),
      JSON.stringify(r.value),
    );
    assert(
      "student can read non-internal support reply",
      r.value.some((row) => String(row.message).includes("Visible support reply")),
    );

    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select id from public.support_ticket_replies where id = $1`,
        [internalId],
      );
      return rows;
    });
    assert("admin can read internal notes", r.ok && r.value.length === 1, r.msg);

    // Student cannot impersonate staff via direct insert
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `insert into public.support_ticket_replies (
           ticket_id, author_id, message, is_admin_reply, is_internal
         ) values ($1, $2, 'Fake staff', true, false)`,
        [PRE_WAITING_ID, STUDENT_A],
      );
    });
    assert("student cannot insert is_admin_reply=true", !r.ok, r.msg);

    // RPC spam rate limit (reply limit = 20 / hour). Use a fresh ticket.
    const spamCreate = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id from public.student_create_support_ticket(
           'technical'::public.ticket_category,
           'Rate limit target ticket',
           'Created so reply spam can be measured against a fresh ticket.',
           gen_random_uuid()
         )`,
      );
      return rows[0].id;
    });
    assert("spam target ticket created", spamCreate.ok, spamCreate.msg);

    // Reset reply counters for student A so prior replies in this suite do not skew the window.
    await client.query(`delete from public.support_ticket_rate_limits`);

    let allowed = 0;
    let blocked = false;
    for (let i = 0; i < 25; i += 1) {
      const attempt = await tryAs(client, STUDENT_A, "authenticated", async () => {
        await client.query(
          `select public.student_reply_to_support_ticket($1::uuid, $2, gen_random_uuid())`,
          [spamCreate.value, `Spam reply number ${i + 1} with enough text.`],
        );
      });
      if (attempt.ok) {
        allowed += 1;
      } else if (String(attempt.msg).includes("rate_limited")) {
        blocked = true;
        break;
      } else {
        blocked = false;
        assert("unexpected reply spam error", false, attempt.msg);
        break;
      }
    }
    assert("reply rate limit allows up to 20", allowed === 20, `allowed=${allowed}`);
    assert("reply rate limit blocks further RPC spam", blocked);

    // Create rate limit
    await client.query(`delete from public.support_ticket_rate_limits`);
    allowed = 0;
    blocked = false;
    for (let i = 0; i < 8; i += 1) {
      const attempt = await tryAs(client, STUDENT_B, "authenticated", async () => {
        await client.query(
          `select public.student_create_support_ticket(
             'account'::public.ticket_category,
             $1,
             'Create spam description that is long enough for validation.',
             gen_random_uuid()
           )`,
          [`Create spam subject ${i + 1}`],
        );
      });
      if (attempt.ok) {
        allowed += 1;
      } else if (String(attempt.msg).includes("rate_limited")) {
        blocked = true;
        break;
      } else {
        assert("unexpected create spam error", false, attempt.msg);
        break;
      }
    }
    assert("create rate limit allows up to 5", allowed === 5, `allowed=${allowed}`);
    assert("create rate limit blocks further RPC spam", blocked);
  } finally {
    await client.end().catch(() => {});
    await postgres.stop();
  }

  const failed = results.filter((x) => !x.ok);
  console.log("\n--- Summary ---");
  console.log(`Passed ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    for (const f of failed) {
      console.error(`- ${f.name}${f.detail ? `: ${f.detail}` : ""}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
