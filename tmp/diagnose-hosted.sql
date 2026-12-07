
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
