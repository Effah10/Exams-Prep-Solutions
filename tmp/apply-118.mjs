import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261125160000_118_theory_reprocess_upsert.sql"), "utf8");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
try {
  await db.query(sql);
  const check = await db.query(
    "select proname from pg_proc where proname in ('admin_preview_reprocess_theory','admin_apply_reprocess_theory') order by 1",
  );
  console.log(JSON.stringify({ ok: true, functions: check.rows.map((row) => row.proname) }));
} finally {
  await db.end();
}
