import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
await db.query(fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "migrations", "20261002170000_029_import_paper_order.sql"), "utf8"));
const fn = await db.query(`
  select p.proname, position('source_number < v_item.source_number' in pg_get_functiondef(p.oid)) > 0 as orders_by_number
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_save_import_batch_item'
`);
console.log(JSON.stringify(fn.rows));
await db.end();
