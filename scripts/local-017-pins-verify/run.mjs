/**
 * Isolated verification for migration 017 (student subject pins).
 * Does not touch the live Supabase project.
 *
 * Usage:
 *   cd scripts/local-017-pins-verify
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
const sibling016 = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const sibling015 = path.join(repoRoot, "scripts", "local-015-admin-support-verify");
const sibling014 = path.join(repoRoot, "scripts", "local-014-support-verify");
const sibling011 = path.join(repoRoot, "scripts", "local-011-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55437;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const STUDENT_B = "b2222222-2222-4222-8222-222222222222";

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

function dbConfig(database = "eps_017_pins") {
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
    path.join(sibling016, "node_modules", "embedded-postgres", "dist", "index.js"),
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
  throw new Error("embedded-postgres missing. Run npm install in scripts/local-017-pins-verify");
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
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function migrationSql(name) {
  return fs.readFileSync(path.join(migrationsDir, name), "utf8");
}

async function bootstrap(client) {
  await execSql(
    client,
    fs.readFileSync(path.join(sibling011, "auth_stub.sql"), "utf8"),
    "auth stub",
  );

  const files = [
    "20260913120000_enums_and_helpers.sql",
    "20260913120100_foundation_tables.sql",
    "20260913120200_rls_and_grants.sql",
    "20260925180000_017_student_subject_pins.sql",
  ];
  for (const file of files) {
    await execSql(client, migrationSql(file), file);
  }

  // handle_new_user() creates stub profiles on auth insert; then fill student fields.
  await execSql(
    client,
    `
    insert into auth.users (id, email) values
      ('${STUDENT_A}', 'a@example.com'),
      ('${STUDENT_B}', 'b@example.com');
    update public.profiles
    set role = 'student',
        full_name = 'Student A',
        country_code = 'GH',
        candidate_type = 'school',
        is_active = true
    where id = '${STUDENT_A}';
    update public.profiles
    set role = 'student',
        full_name = 'Student B',
        country_code = 'GH',
        candidate_type = 'school',
        is_active = true
    where id = '${STUDENT_B}';
    `,
    "seed profiles",
  );
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const EmbeddedPostgres = await loadEmbeddedPostgres();
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
  });

  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase("eps_017_pins");

  const client = new pg.Client(dbConfig());
  await client.connect();

  try {
    await bootstrap(client);

    const known = await client.query(`select public.is_known_ghana_wassce_slug('english-language') as ok`);
    assert("known slug accepted", known.rows[0].ok === true);

    const unknown = await client.query(`select public.is_known_ghana_wassce_slug('not-real') as ok`);
    assert("unknown slug rejected", unknown.rows[0].ok === false);

    const pin1 = await asRole(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(`select public.student_pin_subject('english-language') as slugs`);
      return rows[0].slugs;
    });
    assert("pin first subject", Array.isArray(pin1) && pin1.includes("english-language"));

    const pinDup = await asRole(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(`select public.student_pin_subject('english-language') as slugs`);
      return rows[0].slugs;
    });
    assert("duplicate pin is idempotent", pinDup.length === 1);

    for (const slug of [
      "mathematics",
      "integrated-science",
      "social-studies",
      "biology",
      "chemistry",
    ]) {
      await asRole(client, STUDENT_A, "authenticated", async () => {
        await client.query(`select public.student_pin_subject($1)`, [slug]);
      });
    }

    const limit = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(`select public.student_pin_subject('physics')`);
    });
    assert("seventh pin hits limit", !limit.ok && String(limit.error).includes("PIN_LIMIT"));

    const listed = await asRole(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(`select public.student_list_pinned_subjects() as slugs`);
      return rows[0].slugs;
    });
    assert("list returns six pins", listed.length === 6);

    const invalid = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(`select public.student_pin_subject('totally-fake')`);
    });
    assert("invalid slug rejected", !invalid.ok && String(invalid.error).includes("PIN_INVALID_SLUG"));

    await asRole(client, STUDENT_A, "authenticated", async () => {
      await client.query(`select public.student_unpin_subject('biology')`);
    });
    const afterUnpin = await asRole(client, STUDENT_A, "authenticated", async () => {
      const { rows } = await client.query(`select public.student_list_pinned_subjects() as slugs`);
      return rows[0].slugs;
    });
    assert("unpin removes slug", afterUnpin.length === 5 && !afterUnpin.includes("biology"));

    const other = await asRole(client, STUDENT_B, "authenticated", async () => {
      const { rows } = await client.query(`select public.student_list_pinned_subjects() as slugs`);
      return rows[0].slugs;
    });
    assert("account isolation empty for student B", other.length === 0);

    const crossRead = await asRole(client, STUDENT_B, "authenticated", async () => {
      const { rows } = await client.query(`select * from public.student_subject_pins where user_id = $1`, [
        STUDENT_A,
      ]);
      return rows.length;
    });
    assert("RLS hides other account pins", crossRead === 0);

    const directWrite = await tryAs(client, STUDENT_A, "authenticated", async () => {
      await client.query(
        `insert into public.student_subject_pins (user_id, subject_slugs) values ($1, array['physics'])`,
        [STUDENT_A],
      );
    });
    assert("direct insert denied", !directWrite.ok);
  } finally {
    await client.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
