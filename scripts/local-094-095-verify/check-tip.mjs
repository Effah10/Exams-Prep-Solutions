import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

if (!/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Refusing non-local database URL");

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const tip = (await db.query("select version from supabase_migrations.schema_migrations order by version desc limit 8")).rows;
  const relevant = (
    await db.query(
      "select version from supabase_migrations.schema_migrations where version in ('20261112120000','20261112140000','20261112160000','20261112170000') order by version",
    )
  ).rows;
  console.log(JSON.stringify({ tip, relevant }, null, 2));
} finally {
  await db.end();
}
