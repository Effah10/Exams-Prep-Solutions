/**
 * Check / apply migration 078 on the local Supabase DB only.
 * Usage:
 *   node scripts/local-078-tutor-conversations-verify/check-local-apply.mjs
 *   node scripts/local-078-tutor-conversations-verify/check-local-apply.mjs --apply
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  throw new Error("Refusing non-local database URL");
}

const migrationPath = path.join(root, "supabase", "migrations", "20261105200000_078_tutor_conversations.sql");
const version = "20261105200000";
const apply = process.argv.includes("--apply");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  console.log("target_db", databaseUrl.replace(/:[^:@/]+@/, ":***@"));
  const columns = await db.query(
    `select column_name from information_schema.columns
     where table_schema = 'supabase_migrations' and table_name = 'schema_migrations'
     order by ordinal_position`,
  );
  console.log(
    "schema_migrations_columns",
    columns.rows.map((row) => row.column_name),
  );
  const migrations = await db.query(
    `select version from supabase_migrations.schema_migrations where version = $1`,
    [version],
  );
  const tables = await db.query(
    `select to_regclass('public.student_tutor_conversations') as conversations,
            to_regclass('public.student_tutor_turns') as turns`,
  );
  const funcs = await db.query(
    `select proname from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and proname in (
         'student_tutor_create_conversation',
         'student_tutor_get_conversation',
         'student_tutor_list_turns',
         'student_tutor_append_turns'
       )
     order by 1`,
  );
  const present =
    migrations.rowCount > 0 &&
    tables.rows[0]?.conversations &&
    tables.rows[0]?.turns &&
    funcs.rowCount === 4;
  console.log("migration_row", migrations.rows);
  console.log("tables", tables.rows[0]);
  console.log("funcs", funcs.rows.map((row) => row.proname));
  console.log("078_applied", present);

  if (present) {
    console.log("No apply needed.");
    process.exit(0);
  }
  if (!apply) {
    console.log("078 missing. Re-run with --apply to install locally only.");
    process.exit(2);
  }

  const sql = fs.readFileSync(migrationPath, "utf8");
  await db.query("begin");
  try {
    await db.query(sql);
    const columnNames = columns.rows.map((row) => row.column_name);
    if (columnNames.includes("statements") && columnNames.includes("name")) {
      await db.query(
        `insert into supabase_migrations.schema_migrations (version, statements, name)
         values ($1, $2::text[], $3)
         on conflict (version) do nothing`,
        [version, [sql], "078_tutor_conversations"],
      );
    } else {
      await db.query(
        `insert into supabase_migrations.schema_migrations (version) values ($1) on conflict do nothing`,
        [version],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  console.log("078 applied locally from", migrationPath);
} finally {
  await db.end();
}
