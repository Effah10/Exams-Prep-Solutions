import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const rows = (await db.query("select version from supabase_migrations.schema_migrations order by version")).rows.map(
    (row) => row.version,
  );
  console.log(JSON.stringify({
    count: rows.length,
    last10: rows.slice(-10),
    has092: rows.includes("20261112120000"),
    has093: rows.includes("20261112140000"),
  }, null, 2));
} finally {
  await db.end();
}
