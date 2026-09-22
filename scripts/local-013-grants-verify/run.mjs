/**
 * Isolated verification for migration 013 profile UPDATE grants + Storage policies.
 * Does not touch the live Supabase project.
 *
 * Usage (from repo root):
 *   node scripts/local-013-grants-verify/run.mjs
 *
 * Reuses embedded-postgres from scripts/local-011-verify/node_modules when present.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const sibling011 = path.join(repoRoot, "scripts", "local-011-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55433;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const STUDENT_B = "b2222222-2222-4222-8222-222222222222";
const ADMIN_C = "c3333333-3333-4333-8333-333333333333";
const EXPECTED_PRE_013 = [
  "candidate_type",
  "country_code",
  "full_name",
  "phone",
  "school_name",
].sort();
const EXPECTED_POST_013 = [...EXPECTED_PRE_013, "avatar_path"].sort();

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

async function asRole(client, userId, fn) {
  await client.query("begin");
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await client.query(`set local role authenticated`);
    const out = await fn();
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
}

async function columnUpdateGrants(client) {
  const { rows } = await client.query(`
    select column_name
    from information_schema.column_privileges
    where table_schema = 'public'
      and table_name = 'profiles'
      and grantee = 'authenticated'
      and privilege_type = 'UPDATE'
    order by column_name
  `);
  return rows.map((r) => r.column_name);
}

async function tablePrivileges(client) {
  const { rows } = await client.query(`
    select privilege_type
    from information_schema.table_privileges
    where table_schema = 'public'
      and table_name = 'profiles'
      and grantee = 'authenticated'
    order by privilege_type
  `);
  return rows.map((r) => r.privilege_type);
}

async function tryUpdate(client, userId, setSql, params = []) {
  try {
    await asRole(client, userId, async () => {
      await client.query(`update public.profiles set ${setSql} where id = $1`, [userId, ...params]);
    });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, msg };
  }
}

async function main() {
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
    where datname = 'eps_013_grants' and pid <> pg_backend_pid()
  `).catch(() => {});
  await admin.query(`drop database if exists eps_013_grants`);
  await admin.query(`
    create database eps_013_grants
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
    database: "eps_013_grants",
  });
  await client.connect();
  await client.query(`set client_encoding to 'UTF8'`);

  try {
    console.log("Applying auth + storage stubs…");
    await execSql(
      client,
      fs.readFileSync(path.join(sibling011, "auth_stub.sql"), "utf8"),
      "auth_stub",
    );
    await execSql(
      client,
      fs.readFileSync(path.join(__dirname, "storage_stub.sql"), "utf8"),
      "storage_stub",
    );

    const migrations = listMigrations();
    const pre013 = migrations.filter((f) => !f.includes("_013_"));
    const mig013 = migrations.find((f) => f.includes("_013_"));
    if (!mig013) {
      throw new Error("migration 013 not found");
    }

    for (const file of pre013) {
      console.log("Migration", file);
      await execSql(client, fs.readFileSync(path.join(migrationsDir, file), "utf8"), file);
    }

    await execSql(
      client,
      fs.readFileSync(path.join(__dirname, "seed_profiles.sql"), "utf8"),
      "seed_profiles",
    );

    const grantsBefore = await columnUpdateGrants(client);
    const tableBefore = await tablePrivileges(client);
    console.log("Pre-013 column UPDATE grants:", grantsBefore.join(", ") || "(none)");
    console.log("Pre-013 table privileges:", tableBefore.join(", ") || "(none)");

    assert(
      "pre-013 UPDATE columns match Stage 2 grants",
      JSON.stringify(grantsBefore) === JSON.stringify(EXPECTED_PRE_013),
      `got ${JSON.stringify(grantsBefore)}`,
    );
    assert(
      "pre-013 has no table-level UPDATE (column grants only)",
      !tableBefore.includes("UPDATE"),
      `table privileges=${tableBefore.join(",")}`,
    );
    assert("pre-013 SELECT remains", tableBefore.includes("SELECT"));

    // Functional baseline before 013
    let baseOk = await tryUpdate(client, STUDENT_A, `full_name = 'Student A Renamed'`);
    assert("pre-013 student can update full_name", baseOk.ok, baseOk.msg);
    baseOk = await tryUpdate(client, STUDENT_A, `phone = '+233240000001'`);
    assert("pre-013 student can update phone", baseOk.ok, baseOk.msg);
    baseOk = await tryUpdate(client, STUDENT_A, `country_code = 'NG'`);
    assert("pre-013 student can update country_code", baseOk.ok, baseOk.msg);
    baseOk = await tryUpdate(client, STUDENT_A, `candidate_type = 'private', school_name = null`);
    assert("pre-013 student can update candidate_type/school_name", baseOk.ok, baseOk.msg);
    baseOk = await tryUpdate(client, ADMIN_C, `full_name = 'Admin C Renamed'`);
    assert("pre-013 admin can update own full_name", baseOk.ok, baseOk.msg);

    console.log("Migration", mig013);
    await execSql(client, fs.readFileSync(path.join(migrationsDir, mig013), "utf8"), mig013);

    const grantsAfter = await columnUpdateGrants(client);
    const tableAfter = await tablePrivileges(client);
    console.log("Post-013 column UPDATE grants:", grantsAfter.join(", ") || "(none)");
    console.log("Post-013 table privileges:", tableAfter.join(", ") || "(none)");

    assert(
      "post-013 keeps every pre-013 UPDATE column",
      EXPECTED_PRE_013.every((c) => grantsAfter.includes(c)),
      `missing from ${JSON.stringify(grantsAfter)}`,
    );
    assert(
      "post-013 adds avatar_path UPDATE only as intended",
      JSON.stringify(grantsAfter) === JSON.stringify(EXPECTED_POST_013),
      `got ${JSON.stringify(grantsAfter)}`,
    );
    assert(
      "post-013 still has no table-level UPDATE",
      !tableAfter.includes("UPDATE"),
      `table privileges=${tableAfter.join(",")}`,
    );
    assert("post-013 SELECT remains", tableAfter.includes("SELECT"));

    // Demonstrate REVOKE UPDATE ON TABLE does not wipe column grants:
    // After 013, column grants still present (already asserted). Extra explicit check:
    assert(
      "REVOKE UPDATE ON TABLE left column-level UPDATE intact",
      grantsAfter.length >= EXPECTED_PRE_013.length,
    );

    // ---- Functional post-013 profile updates ----
    let r = await tryUpdate(client, STUDENT_A, `full_name = 'Student A After 013'`);
    assert("post-013 student can update full_name", r.ok, r.msg);
    r = await tryUpdate(client, STUDENT_A, `phone = '+233240000002'`);
    assert("post-013 student can update phone", r.ok, r.msg);
    r = await tryUpdate(client, STUDENT_A, `country_code = 'SL'`);
    assert("post-013 student can update country_code", r.ok, r.msg);
    r = await tryUpdate(client, STUDENT_A, `candidate_type = 'school', school_name = 'Beta SHS'`);
    assert("post-013 student can update candidate_type/school_name", r.ok, r.msg);
    r = await tryUpdate(
      client,
      STUDENT_A,
      `avatar_path = 'a1111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp'`,
    );
    assert("post-013 student can update own avatar_path", r.ok, r.msg);

    r = await tryUpdate(
      client,
      STUDENT_A,
      `avatar_path = 'b2222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp'`,
    );
    assert("post-013 rejects cross-user avatar_path", !r.ok, r.msg);

    r = await tryUpdate(client, STUDENT_A, `role = 'admin'`);
    assert("post-013 student cannot update role (privilege)", !r.ok, r.msg);
    r = await tryUpdate(client, STUDENT_A, `is_active = false`);
    assert("post-013 student cannot update is_active (privilege)", !r.ok, r.msg);

    // Cross-row update blocked by RLS even with column grants
    let cross = { ok: true };
    try {
      await asRole(client, STUDENT_A, async () => {
        const res = await client.query(
          `update public.profiles set full_name = 'Hijacked' where id = $1`,
          [STUDENT_B],
        );
        if (res.rowCount !== 0) {
          throw new Error(`unexpected rowCount=${res.rowCount}`);
        }
      });
      cross = { ok: true, rowCount: 0 };
    } catch (err) {
      cross = { ok: false, msg: err instanceof Error ? err.message : String(err) };
    }
    assert(
      "post-013 student A cannot update student B profile (RLS)",
      cross.ok && cross.rowCount === 0,
      cross.msg,
    );

    r = await tryUpdate(client, ADMIN_C, `full_name = 'Admin C After 013'`);
    assert("post-013 admin can update own full_name", r.ok, r.msg);

    let adminCross = { ok: true, rowCount: 0 };
    try {
      await asRole(client, ADMIN_C, async () => {
        const res = await client.query(
          `update public.profiles set full_name = 'Nope' where id = $1`,
          [STUDENT_A],
        );
        adminCross = { ok: true, rowCount: res.rowCount };
      });
    } catch (err) {
      adminCross = { ok: false, msg: err instanceof Error ? err.message : String(err) };
    }
    assert(
      "post-013 admin cannot update student profile via authenticated (RLS own-only)",
      adminCross.ok && adminCross.rowCount === 0,
      adminCross.msg,
    );

    // ---- Storage policies ----
    const { rows: bucketRows } = await client.query(
      `select id, public from storage.buckets where id = 'student-avatars'`,
    );
    assert("student-avatars bucket exists and is private", bucketRows[0]?.public === false);

    const { rows: policies } = await client.query(`
      select pol.polname, pg_get_expr(pol.polqual, pol.polrelid) as using_expr,
             pg_get_expr(pol.polwithcheck, pol.polrelid) as check_expr,
             pol.polcmd
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace nsp on nsp.oid = cls.relnamespace
      where nsp.nspname = 'storage' and cls.relname = 'objects'
      order by pol.polname
    `);
    console.log(
      "storage.objects policies:",
      policies.map((p) => p.polname).join(", ") || "(none)",
    );

    const avatarPolicies = policies.filter((p) => String(p.polname).startsWith("student_avatars_"));
    assert("four student_avatars_* policies present", avatarPolicies.length === 4, String(avatarPolicies.length));

    const broad = policies.filter((p) => {
      const using = `${p.using_expr ?? ""} ${p.check_expr ?? ""}`;
      // Broad if missing bucket scoping or allows any bucket
      const mentionsBucket = /student-avatars/.test(using);
      const ownFolder = /auth\.uid/.test(using);
      return !(mentionsBucket && ownFolder);
    });
    assert(
      "no storage.objects policy grants broader access than own-folder student-avatars",
      broad.length === 0,
      broad.map((p) => p.polname).join(","),
    );

    // Own object insert/select
    let storageOk = true;
    let storageMsg = "";
    try {
      await asRole(client, STUDENT_A, async () => {
        await client.query(
          `insert into storage.objects (bucket_id, name, owner)
           values ('student-avatars', $1, $2)`,
          [`${STUDENT_A}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`, STUDENT_A],
        );
        const { rows } = await client.query(
          `select name from storage.objects where bucket_id = 'student-avatars' and name = $1`,
          [`${STUDENT_A}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`],
        );
        if (rows.length !== 1) {
          throw new Error("own object not visible");
        }
      });
    } catch (err) {
      storageOk = false;
      storageMsg = err instanceof Error ? err.message : String(err);
    }
    assert("student can insert+select own student-avatars object", storageOk, storageMsg);

    let otherRead = true;
    try {
      await asRole(client, STUDENT_B, async () => {
        const { rows } = await client.query(
          `select name from storage.objects where bucket_id = 'student-avatars' and name = $1`,
          [`${STUDENT_A}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`],
        );
        if (rows.length !== 0) {
          throw new Error("cross-user read succeeded");
        }
      });
    } catch (err) {
      otherRead = false;
      storageMsg = err instanceof Error ? err.message : String(err);
    }
    assert("student B cannot read student A avatar object", otherRead, storageMsg);

    let otherInsert = false;
    try {
      await asRole(client, STUDENT_B, async () => {
        await client.query(
          `insert into storage.objects (bucket_id, name, owner)
           values ('student-avatars', $1, $2)`,
          [`${STUDENT_A}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp`, STUDENT_B],
        );
      });
      otherInsert = true;
    } catch {
      otherInsert = false;
    }
    assert("student B cannot insert into student A folder", !otherInsert);
  } finally {
    await client.end().catch(() => {});
    await postgres.stop();
  }

  const failed = results.filter((r) => !r.ok);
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
