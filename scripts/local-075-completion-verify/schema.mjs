import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({
  connectionString: process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres",
});
await db.connect();
const r = await db.query(
  `select column_name, is_nullable, column_default
   from information_schema.columns
   where table_schema = 'public' and table_name = 'ranking_entries'
   order by ordinal_position`,
);
console.log(JSON.stringify(r.rows, null, 2));
await db.end();
