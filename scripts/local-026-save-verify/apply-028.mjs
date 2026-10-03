import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
await db.query(fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "migrations", "20261002150000_028_import_version_guards.sql"), "utf8"));
const fn = await db.query(`
  select p.proname, pg_get_function_result(p.oid) as result
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('admin_bulk_confirm_import_answers', 'admin_save_import_item', 'admin_refresh_import_batch_duplicates')
`);
console.log(JSON.stringify(fn.rows, null, 2));
await db.end();
