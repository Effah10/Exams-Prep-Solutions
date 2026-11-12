import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({
  connectionString:
    process.env.EPS_LOCAL_SUPABASE_DB_URL ||
    process.env.LOCAL_SUPABASE_DB_URL ||
    "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});
await db.connect();
const rows = (
  await db.query(`
    select pg_get_function_identity_arguments(p.oid) as args,
           pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'student_progress_history'
    order by 1
  `)
).rows;
for (const row of rows) {
  const def = row.def;
  console.log("ARGS", row.args);
  console.log("has sortAt", /'sortAt'/.test(def));
  console.log("has sort_at", /sort_at/.test(def));
  const order = def.match(/order by[\s\S]{0,120}/i)?.[0];
  console.log("ORDER", order);
  const build = def.match(/jsonb_build_object\([\s\S]{0,900}/i)?.[0];
  console.log("BUILD_SNIP\n", build);
  console.log("---");
}
await db.end();
