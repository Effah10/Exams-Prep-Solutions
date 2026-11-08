import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";
if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const users = await db.query(
    `select id, email from auth.users where email in ('local-student@synthetic.test', 'local-marker@synthetic.test') order by email`,
  );
  const profile = await db.query(
    `select id, role, is_active, country_code from public.profiles where id = any($1::uuid[])`,
    [users.rows.map((row) => row.id)],
  );
  const subjects = await db.query(
    `select id, name, slug from public.subjects where is_active = true order by display_order nulls last, name limit 12`,
  );
  console.log(JSON.stringify({ users: users.rows, profiles: profile.rows, subjects: subjects.rows }, null, 2));
} finally {
  await db.end();
}
