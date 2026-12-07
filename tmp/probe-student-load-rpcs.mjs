import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();

const cols = await c.query(`
  select column_name from information_schema.columns
  where table_schema='public' and table_name='exam_attempts'
    and (column_name like 'section%' or column_name='follow_on_paper_id')
  order by 1`);
const pairs = await c.query(`select to_regclass('public.exam_paper_full_exam_pairs')::text t`);
const fns = await c.query(`
  select p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in (
    'student_exams_catalogue','student_mock_catalogue','student_learning_finalize_due',
    'student_start_past_paper','student_open_learning_attempt','student_close_section_a'
  ) order by 1`);
const fin = await c.query(`
  select pg_get_functiondef(p.oid) d
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_learning_finalize_due' limit 1`);
const cat = await c.query(`
  select pg_get_functiondef(p.oid) d
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_exams_catalogue' limit 1`);
let migrations = [];
try {
  const mig = await c.query(`
    select version from supabase_migrations.schema_migrations
    where version like '20261206%' order by version`);
  migrations = mig.rows.map((r) => r.version);
} catch (e) {
  migrations = [`schema_migrations unavailable: ${e.message}`];
}

// Try calling finalize_due as a no-op with null — should not error.
let finalizeCall = null;
try {
  await c.query(`select public.student_learning_finalize_due(null)`);
  finalizeCall = { ok: true };
} catch (e) {
  finalizeCall = { ok: false, message: e.message };
}

console.log(JSON.stringify({
  sectionCols: cols.rows.map((r) => r.column_name),
  pairsTable: pairs.rows[0].t,
  fns: fns.rows.map((r) => r.oid),
  finalizeHasSection: /section_mode/.test(fin.rows[0]?.d || ""),
  catalogueHasPairs: /full_exam_pairs|fullExamPairs/.test(cat.rows[0]?.d || ""),
  startArity: fns.rows.map((r) => r.oid).filter((x) => String(x).includes("student_start_past_paper")),
  migrations,
  finalizeCall,
}, null, 2));

await c.end();
