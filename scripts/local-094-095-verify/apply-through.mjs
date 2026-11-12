/**
 * Apply pending migrations from current tip through a target version.
 * Stops on the first SQL error. Local DB only.
 *
 *   node scripts/local-094-095-verify/apply-through.mjs 20261112140000
 *   node scripts/local-094-095-verify/apply-through.mjs 20261112170000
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
const target = process.argv[2];

if (!target || !/^\d{14}$/.test(target)) {
  throw new Error("Usage: node apply-through.mjs <YYYYMMDDHHMMSS>");
}
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  throw new Error("Refusing non-local database URL");
}

const migrationsDir = path.join(root, "supabase", "migrations");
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
    target,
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
  const relevant = (
    await db.query(
      "select version from supabase_migrations.schema_migrations where version in ('20261112120000','20261112140000','20261112160000','20261112170000') order by version",
    )
  ).rows.map((row) => row.version);
  console.log(JSON.stringify({ tipAfter, relevant, exitCode: process.exitCode ?? 0 }, null, 2));
} finally {
  await db.end();
}
