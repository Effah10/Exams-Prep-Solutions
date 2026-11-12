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
const papers = await db.query(
  `select id::text, subject_id::text, title, status from public.exam_papers order by created_at nulls last limit 8`,
);
console.log(JSON.stringify(papers.rows, null, 2));
const def = (
  await db.query(`select pg_get_functiondef('public.admin_publish_import_paper(uuid)'::regprocedure) as def`)
).rows[0].def;
const i = def.indexOf("needs_review");
console.log("SNIP", def.slice(Math.max(0, i - 100), i + 140));
await db.end();
