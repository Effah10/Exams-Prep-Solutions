/**
 * Apply migration 079 to the local Supabase database only.
 *   node scripts/local-079-tutor-workspace-verify/apply-local.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const version = "20261106120000";
const migrationPath = path.join(root, "supabase", "migrations", "20261106120000_079_tutor_chat_workspace.sql");
const sql = fs.readFileSync(migrationPath, "utf8");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const existing = await db.query(`select version from supabase_migrations.schema_migrations where version = $1`, [
    version,
  ]);
  if (existing.rowCount > 0) {
    console.log("079 already recorded in schema_migrations");
  }
  await db.query("begin");
  try {
    await db.query(sql);
    await db.query(
      `insert into supabase_migrations.schema_migrations (version, statements, name)
       values ($1, $2::text[], $3)
       on conflict (version) do nothing`,
      [version, [sql], "079_tutor_chat_workspace"],
    );
    await db.query("commit");
    console.log("079 applied locally from", migrationPath);
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
} finally {
  await db.end();
}
