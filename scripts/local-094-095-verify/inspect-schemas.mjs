import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
for (const table of ["exam_papers", "questions", "import_batch_items"]) {
  const cols = await db.query(
    `select column_name, data_type, is_nullable from information_schema.columns
     where table_schema='public' and table_name=$1 order by ordinal_position`,
    [table],
  );
  console.log("\n##", table);
  console.log(cols.rows.map((r) => `${r.column_name}:${r.data_type}${r.is_nullable === "NO" ? "*" : ""}`).join(", "));
}
const save = await db.query(
  `select pg_get_function_identity_arguments(p.oid) as args
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname='admin_save_import_item'`,
);
console.log("\n## admin_save_import_item", save.rows);
await db.end();
