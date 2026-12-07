/**
 * Read-only hosted SQL diagnose via linked supabase db query.
 * Prints function shapes and a safe catalogue call under a student JWT if found.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlPath = path.join(root, "tmp", "diagnose-hosted.sql");

const sql = `
select 'pairs'::text as check, to_regclass('public.exam_paper_full_exam_pairs')::text as value
union all
select 'section_mode_col', (
  select column_name from information_schema.columns
  where table_schema='public' and table_name='exam_attempts' and column_name='section_mode'
)
union all
select 'finalize_has_section', (
  select case when pg_get_functiondef(p.oid) like '%section_mode%' then 'yes' else 'no' end
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_learning_finalize_due' limit 1
)
union all
select 'catalogue_has_pairs', (
  select case when pg_get_functiondef(p.oid) like '%full_exam_pairs%' then 'yes' else 'no' end
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_exams_catalogue' limit 1
)
union all
select 'start_overloads', (
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_start_past_paper'
)
union all
select 'submit_overloads', (
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_learning_submit'
)
union all
select 'mig_137', (
  select version from supabase_migrations.schema_migrations where version='20261206100000' limit 1
)
union all
select 'mig_138', (
  select version from supabase_migrations.schema_migrations where version='20261206110000' limit 1
)
union all
select 'mig_139', (
  select version from supabase_migrations.schema_migrations where version='20261206120000' limit 1
)
union all
select 'mig_136', (
  select version from supabase_migrations.schema_migrations where version='20261206090000' limit 1
)
union all
select 'mig_latest', (
  select version from supabase_migrations.schema_migrations order by version desc limit 1
);
`;

fs.writeFileSync(sqlPath, sql);

const result = spawnSync(
  "npx",
  ["supabase", "db", "query", "--linked", "-f", sqlPath],
  { cwd: root, encoding: "utf8", shell: true, maxBuffer: 10 * 1024 * 1024 },
);

console.log(result.stdout || "");
if (result.stderr) console.error(result.stderr);
process.exit(result.status ?? 1);
