import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
const r = await c.query(`select enum_range(null::public.submission_reason)::text r`);
console.log("enum", r.rows[0].r);
const cols = await c.query(`
  select column_name from information_schema.columns
  where table_schema='public' and table_name='exam_attempts'
    and column_name like 'section%'
  order by 1`);
console.log("section cols", cols.rows.map((x) => x.column_name));
const fns = await c.query(`
  select p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in (
    'student_start_past_paper','student_learning_submit','student_attach_full_exam_follow_on'
  ) order by 1`);
console.log("fns", fns.rows.map((x) => x.oid));
await c.end();
