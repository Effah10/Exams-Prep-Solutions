/**
 * Apply pending migrations from after the current schema_migrations tip through 093.
 * Stops on the first SQL error. Local DB only.
 *
 *   LOCAL_SUPABASE_DB_URL=... node scripts/local-093-theory-mock-verify/apply-through-093.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  throw new Error("Refusing non-local database URL");
}

const migrationsDir = path.join(root, "supabase", "migrations");
const target = "20261112140000";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

try {
  const applied = new Set(
    (await db.query("select version from supabase_migrations.schema_migrations")).rows.map((row) => row.version),
  );

  const pending = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => ({ name, version: name.slice(0, 14) }))
    .filter((item) => /^\d{14}$/.test(item.version))
    .filter((item) => !applied.has(item.version) && item.version <= target)
    .sort((a, b) => a.version.localeCompare(b.version));

  console.log(JSON.stringify({
    tipBefore: [...applied].sort().at(-1) ?? null,
    pending: pending.map((item) => item.name),
  }, null, 2));

  for (const item of pending) {
    const filePath = path.join(migrationsDir, item.name);
    const sql = fs.readFileSync(filePath, "utf8");
    console.log(`APPLY ${item.name}`);
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query(
        "insert into supabase_migrations.schema_migrations(version) values ($1) on conflict do nothing",
        [item.version],
      );
      await db.query("commit");
      console.log(`OK ${item.name}`);
    } catch (error) {
      await db.query("rollback");
      console.error(`STOP on ${item.name}: ${error.message}`);
      if (error.position) console.error(`position=${error.position}`);
      if (error.detail) console.error(`detail=${error.detail}`);
      if (error.hint) console.error(`hint=${error.hint}`);
      process.exitCode = 1;
      break;
    }
  }

  const tipAfter = (await db.query("select version from supabase_migrations.schema_migrations order by version desc limit 1"))
    .rows[0]?.version;
  const has092 = (await db.query("select 1 from supabase_migrations.schema_migrations where version = '20261112120000'")).rowCount > 0;
  const has093 = (await db.query("select 1 from supabase_migrations.schema_migrations where version = '20261112140000'")).rowCount > 0;
  console.log(JSON.stringify({ tipAfter, has092, has093 }, null, 2));
} finally {
  await db.end();
}
