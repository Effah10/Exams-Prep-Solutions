/**
 * Re-apply migration 083 SQL to the local database (create or replace functions).
 * Does not touch hosted databases.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const migrationPath = path.join(root, "supabase", "migrations", "20261109160000_083_tutor_curriculum_document.sql");
const sql = fs.readFileSync(migrationPath, "utf8");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  await db.query("begin");
  await db.query(sql);
  await db.query("commit");
  console.log("083 reapplied locally from", migrationPath);
} catch (error) {
  await db.query("rollback");
  throw error;
} finally {
  await db.end();
}
