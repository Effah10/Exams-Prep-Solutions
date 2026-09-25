/**
 * Isolated verification for corrected migration 016 (reply-ID read receipts).
 * Does not touch the live Supabase project. Does not message live tickets.
 *
 * Usage:
 *   cd scripts/local-016-ticket-reads-verify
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
const sibling015 = path.join(repoRoot, "scripts", "local-015-admin-support-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55436;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const STUDENT_B = "b2222222-2222-4222-8222-222222222222";
const ADMIN_C = "c3333333-3333-4333-8333-333333333333";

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

function dbConfig(database = "eps_016_reads") {
  return {
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database,
  };
}

async function loadEmbeddedPostgres() {
  const candidates = [
    path.join(__dirname, "node_modules", "embedded-postgres", "dist", "index.js"),
    path.join(sibling015, "node_modules", "embedded-postgres", "dist", "index.js"),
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
  throw new Error("embedded-postgres missing. Run npm install in scripts/local-016-ticket-reads-verify");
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

async function ticketUpdatedAt(client, ticketId) {
  const { rows } = await client.query(
    `select updated_at::text as updated_at from public.support_tickets where id = $1`,
    [ticketId],
  );
  return rows[0]?.updated_at ?? null;
}

async function unreadCount(client, studentId) {
  return tryAs(client, studentId, "authenticated", async () => {
    const { rows } = await client.query(`select public.student_unread_support_ticket_count() as n`);
    return rows[0].n;
  });
}

async function markRead(client, studentId, ticketId, replyIds) {
  return tryAs(client, studentId, "authenticated", async () => {
    const { rows } = await client.query(
      `select * from public.student_mark_support_ticket_read($1::uuid, $2::uuid[])`,
      [ticketId, replyIds],
    );
    return rows[0];
  });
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
  await admin.query(`drop database if exists eps_016_reads`);
  await admin.query(`
    create database eps_016_reads
      with encoding 'UTF8'
      template template0
      lc_collate 'C'
      lc_ctype 'C'
  `);
  await admin.end();

  const client = new pg.Client(dbConfig());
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
    if (!mig014) throw new Error("migration 014 not found");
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

    assert("016 migration present", migrations.some((f) => f.includes("_016_")));

    const { rows: replyReadTable } = await client.query(
      `select to_regclass('public.support_ticket_reply_reads') as reg`,
    );
    assert("reply-read table exists", Boolean(replyReadTable[0]?.reg));

    const { rows: idxRows } = await client.query(
      `select indexname from pg_indexes
        where schemaname = 'public'
          and indexname in (
            'support_ticket_reply_reads_student_ticket_idx',
            'support_ticket_replies_public_staff_ticket_idx'
          )
        order by indexname`,
    );
    assert("unread indexes present", idxRows.length === 2, JSON.stringify(idxRows));

    // --- Create two tickets for student A ---
    const create1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const create2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

    let r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_create_support_ticket(
           'billing'::public.ticket_category,
           'Unread count ticket one',
           'Please confirm how unread public replies are counted for this ticket.',
           $1::uuid
         )`,
        [create1],
      );
      return rows[0];
    });
    assert("student creates ticket one", r.ok && r.value?.id, r.msg);
    const ticket1 = r.value.id;
    let ticket1Updated = await ticketUpdatedAt(client, ticket1);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_create_support_ticket(
           'technical'::public.ticket_category,
           'Unread count ticket two',
           'Second ticket used to verify ticket-level unread aggregation.',
           $1::uuid
         )`,
        [create2],
      );
      return rows[0];
    });
    assert("student creates ticket two", r.ok && r.value?.id, r.msg);
    const ticket2 = r.value.id;

    r = await unreadCount(client, STUDENT_A);
    assert("unread count starts at zero", r.ok && r.value === 0, `${r.value} ${r.msg}`);

    // Public admin reply on ticket 1
    const replyA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid,
           'Public staff reply one — visible to the student.',
           false,
           $2::uuid,
           $3::timestamptz,
           false
         )`,
        [ticket1, replyA, ticket1Updated],
      );
      return rows[0];
    });
    assert("admin public reply on ticket one", r.ok && r.value?.id, r.msg);
    const publicReply1Id = r.value.id;
    ticket1Updated = await ticketUpdatedAt(client, ticket1);

    r = await unreadCount(client, STUDENT_A);
    assert("public reply adds one unread ticket", r.ok && r.value === 1, `${r.value} ${r.msg}`);

    // Second public reply — still one unread ticket
    const replyB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid,
           'Second public staff reply on the same ticket.',
           false,
           $2::uuid,
           $3::timestamptz,
           false
         )`,
        [ticket1, replyB, ticket1Updated],
      );
      return rows[0];
    });
    assert("second public reply on same ticket", r.ok && r.value?.id, r.msg);
    const publicReply2Id = r.value.id;
    ticket1Updated = await ticketUpdatedAt(client, ticket1);

    r = await unreadCount(client, STUDENT_A);
    assert("multiple replies still count as one ticket", r.ok && r.value === 1, `${r.value} ${r.msg}`);

    // Internal note
    const noteSub = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid,
           'SECRET internal note — never show to students.',
           true,
           $2::uuid,
           $3::timestamptz,
           false
         )`,
        [ticket1, noteSub, ticket1Updated],
      );
      return rows[0];
    });
    assert("admin internal note succeeds", r.ok && r.value?.is_internal === true, r.msg);
    const internalNoteId = r.value.id;
    ticket1Updated = await ticketUpdatedAt(client, ticket1);

    r = await unreadCount(client, STUDENT_A);
    assert("internal note does not change unread count", r.ok && r.value === 1, `${r.value} ${r.msg}`);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_support_ticket_activity(array[$1::uuid, $2::uuid])`,
        [ticket1, ticket2],
      );
      return rows;
    });
    assert("activity RPC returns owned tickets", r.ok && r.value?.length === 2, r.msg);
    const act1 = r.value?.find((row) => row.ticket_id === ticket1);
    assert("ticket one has unread", act1?.has_unread === true, JSON.stringify(act1));
    assert(
      "preview never exposes internal note",
      act1?.preview && !String(act1.preview).includes("SECRET"),
      act1?.preview,
    );

    // Activity batch size cap
    const tooMany = Array.from({ length: 51 }, () => ticket1);
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(`select * from public.student_support_ticket_activity($1::uuid[])`, [
        tooMany,
      ]);
    });
    assert(
      "activity rejects ticket-id batches over 50",
      !r.ok && /invalid_input|22023/i.test(r.msg ?? ""),
      r.msg,
    );

    // Mark only first displayed reply — second stays unread
    const beforeMarkUpdated = await ticketUpdatedAt(client, ticket1);
    r = await markRead(client, STUDENT_A, ticket1, [publicReply1Id]);
    assert(
      "mark-read records displayed reply only",
      r.ok && r.value?.marked_count === 1,
      JSON.stringify(r.value),
    );
    assert(
      "mark-read does not bump ticket updated_at",
      (await ticketUpdatedAt(client, ticket1)) === beforeMarkUpdated,
    );

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.student_support_ticket_activity(array[$1::uuid])`,
        [ticket1],
      );
      return rows[0];
    });
    assert(
      "undisplayed sibling reply remains unread",
      r.ok && r.value?.has_unread === true && r.value?.first_unread_reply_id === publicReply2Id,
      JSON.stringify(r.value),
    );

    // Identical created_at: two public replies sharing the same timestamp
    const twinTs = "2026-09-25 12:00:00.000000+00";
    const twin1 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
    const twin2 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
    await client.query(
      `insert into public.support_ticket_replies (
         id, ticket_id, author_id, message, is_admin_reply, is_internal, created_at
       ) values
         ($1, $2, $3, 'Twin public reply A', true, false, $4::timestamptz),
         ($5, $2, $3, 'Twin public reply B', true, false, $4::timestamptz)`,
      [twin1, ticket1, ADMIN_C, twinTs, twin2],
    );

    r = await markRead(client, STUDENT_A, ticket1, [twin1]);
    assert("identical-timestamp mark records only submitted ID", r.ok && r.value?.marked_count === 1);

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select r.id
           from public.support_ticket_replies r
          where r.id = any ($1::uuid[])
            and not exists (
              select 1 from public.support_ticket_reply_reads rd
               where rd.student_id = $2 and rd.reply_id = r.id
            )
          order by r.id`,
        [[twin1, twin2], STUDENT_A],
      );
      return rows.map((row) => row.id);
    });
    assert(
      "identical timestamps do not force sibling read",
      r.ok && r.value?.length === 1 && r.value[0] === twin2,
      JSON.stringify(r.value),
    );

    // Reply arriving during mark: mark currently displayed IDs; new ID stays unread
    const arriving = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
    await client.query(
      `insert into public.support_ticket_replies (
         id, ticket_id, author_id, message, is_admin_reply, is_internal, created_at
       ) values ($1, $2, $3, 'Arrived while marking', true, false, now())`,
      [arriving, ticket1, ADMIN_C],
    );

    r = await markRead(client, STUDENT_A, ticket1, [
      publicReply1Id,
      publicReply2Id,
      twin1,
      twin2,
    ]);
    assert("mark-read of displayed set succeeds", r.ok && r.value?.marked_count >= 1, JSON.stringify(r.value));

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select exists (
           select 1 from public.support_ticket_reply_reads
            where student_id = $1 and reply_id = $2
         ) as read`,
        [STUDENT_A, arriving],
      );
      return rows[0].read;
    });
    assert("reply arriving during marking remains unread", r.ok && r.value === false, `${r.value}`);

    r = await unreadCount(client, STUDENT_A);
    assert("ticket still unread after partial display mark", r.ok && r.value >= 1, `${r.value}`);

    // Delayed commit race: open txn inserts a public reply with an early
    // created_at; student marks other displayed IDs; then the txn commits.
    // The delayed reply stays unread because its ID was never submitted.
    const delayedId = "ffffffff-ffff-4fff-8fff-fffffffffff1";
    const delayedClient = new pg.Client(dbConfig());
    await delayedClient.connect();
    await delayedClient.query("begin");
    await delayedClient.query(
      `insert into public.support_ticket_replies (
         id, ticket_id, author_id, message, is_admin_reply, is_internal, created_at
       ) values (
         $1, $2, $3, 'Delayed commit public reply', true, false,
         '2020-01-01 00:00:00+00'::timestamptz
       )`,
      [delayedId, ticket1, ADMIN_C],
    );

    r = await markRead(client, STUDENT_A, ticket1, [arriving]);
    assert("mark-read while delayed txn open succeeds", r.ok, r.msg);

    await delayedClient.query("commit");
    await delayedClient.end();

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select exists (
           select 1 from public.support_ticket_reply_reads
            where student_id = $1 and reply_id = $2
         ) as read`,
        [STUDENT_A, delayedId],
      );
      return rows[0].read;
    });
    assert(
      "delayed-commit reply with earlier timestamp stays unread until displayed",
      r.ok && r.value === false,
      `${r.value}`,
    );

    // Clear remaining unread on ticket1 by marking every public staff reply currently present
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select id from public.support_ticket_replies
          where ticket_id = $1 and is_admin_reply and not is_internal`,
        [ticket1],
      );
      return rows.map((row) => row.id);
    });
    const allPublicIds = r.value;
    r = await markRead(client, STUDENT_A, ticket1, allPublicIds);
    assert("marking all displayed public IDs clears ticket unread", r.ok);

    r = await unreadCount(client, STUDENT_A);
    assert("unread cleared after all public IDs marked", r.ok && r.value === 0, `${r.value}`);

    // Duplicate read requests are idempotent
    r = await markRead(client, STUDENT_A, ticket1, allPublicIds);
    assert(
      "duplicate mark-read is idempotent",
      r.ok && r.value?.marked_count === 0,
      JSON.stringify(r.value),
    );

    // Internal-note ID and cross-account / foreign IDs are ignored (no insert, no error)
    const fakeForeign = "99999999-9999-4999-8999-999999999999";
    r = await markRead(client, STUDENT_A, ticket1, [internalNoteId, fakeForeign, publicReply1Id]);
    assert(
      "internal-note and foreign IDs ignored without error",
      r.ok && r.value?.marked_count === 0,
      JSON.stringify(r.value),
    );

    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(
        `select reply_id from public.support_ticket_reply_reads
          where student_id = $1 and reply_id = $2`,
        [STUDENT_A, internalNoteId],
      );
      return rows;
    });
    assert("internal note ID never stored as read", r.ok && r.value?.length === 0);

    // Cross-account mark on another student's ticket rejected
    r = await markRead(client, STUDENT_B, ticket1, [publicReply1Id]);
    assert(
      "cross-account mark-read rejected",
      !r.ok && /not_found|P0002/i.test(r.msg ?? ""),
      r.msg,
    );

    // Student B cannot see student A's receipts
    r = await tryAs(client, STUDENT_B, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.support_ticket_reply_reads where ticket_id = $1`,
        [ticket1],
      );
      return rows;
    });
    assert("other student cannot read owner receipts", r.ok && r.value?.length === 0);

    // Direct insert denied
    r = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `insert into public.support_ticket_reply_reads (student_id, reply_id, ticket_id)
         values ($1, $2, $3)`,
        [STUDENT_A, publicReply1Id, ticket1],
      );
    });
    assert("direct insert into reply reads rejected", !r.ok, r.msg);

    // Unread on resolved tickets still counts
    let ticket2Updated = await ticketUpdatedAt(client, ticket2);
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_update_support_ticket(
           $1::uuid,
           'resolved'::public.ticket_status,
           'medium'::public.ticket_priority,
           $2::timestamptz
         )`,
        [ticket2, ticket2Updated],
      );
      return rows[0];
    });
    assert("resolve ticket two", r.ok && r.value?.status === "resolved", r.msg);
    ticket2Updated = await ticketUpdatedAt(client, ticket2);

    const resolvedReply = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5";
    r = await tryAs(client, ADMIN_C, "authenticated", async () => {
      const { rows } = await client.query(
        `select * from public.admin_reply_to_support_ticket(
           $1::uuid,
           'Public reply on a resolved ticket must still create unread.',
           false,
           $2::uuid,
           $3::timestamptz,
           false
         )`,
        [ticket2, resolvedReply, ticket2Updated],
      );
      return rows[0];
    });
    assert("public reply on resolved ticket", r.ok && r.value?.id, r.msg);

    r = await unreadCount(client, STUDENT_A);
    assert(
      "unread includes resolved tickets with public replies",
      r.ok && r.value === 1,
      `${r.value} ${r.msg}`,
    );

    // Future / non-displayed ID: inventing an ID that is not in the conversation cannot mark others
    // (already covered). Explicit: marking empty / unknown only does not clear unread on ticket2.
    r = await markRead(client, STUDENT_A, ticket2, [fakeForeign]);
    assert("non-displayed future/foreign ID marks nothing", r.ok && r.value?.marked_count === 0);
    r = await unreadCount(client, STUDENT_A);
    assert("unread intact after non-displayed ID attempt", r.ok && r.value === 1, `${r.value}`);

    r = await tryAs(client, null, "anon", async () => {
      await client.query(`select public.student_unread_support_ticket_count()`);
    });
    assert("anon unread count rejected", !r.ok, r.msg);
  } finally {
    await client.end().catch(() => {});
    try {
      await postgres.stop();
    } catch {
      // ignore
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) {
    for (const row of failed) {
      console.error(`- ${row.name}: ${row.detail ?? ""}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
