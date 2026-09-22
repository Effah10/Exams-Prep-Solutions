-- Read-only remote inspection for 009 / 010 before applying 011.
-- Run in the Supabase SQL Editor. Do not INSERT/UPDATE/DELETE.
-- Do not mark migrations applied from these results alone.

-- ---------------------------------------------------------------------------
-- A) Migration history (schema_migrations / supabase_migrations.schema_migrations)
-- ---------------------------------------------------------------------------
-- Prefer the table your project actually uses; both are listed.

select version, name, inserted_at
from supabase_migrations.schema_migrations
where version like '2026092115%'
   or version like '2026092116%'
   or version like '2026092117%'
   or version like '2026092217%'
order by version;

-- Fallback if the above relation is missing:
-- select * from supabase_migrations.schema_migrations order by version;
-- Older projects sometimes expose:
-- select * from schema_migrations order by version;

-- ---------------------------------------------------------------------------
-- B) Function presence, volatility, security, search_path
-- ---------------------------------------------------------------------------
select
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as args,
  case p.prosecdef when true then 'SECURITY DEFINER' else 'SECURITY INVOKER' end as security,
  p.provolatile as volatility_code, -- i=immutable, s=stable, v=volatile
  p.proconfig as settings,          -- expect search_path for 010
  pg_get_userbyid(p.proowner) as owner
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  )
order by function_name, args;

-- ---------------------------------------------------------------------------
-- C) Full remote definitions (compare to local 009 then 010)
-- ---------------------------------------------------------------------------
select
  p.proname,
  pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  )
order by p.proname;

-- Intended AFTER 010 (not 009):
-- * is_active_student() guard (not merely auth.uid() is not null)
-- * set search_path = '' (empty), fully qualified public.* refs
-- * subject topic_count = active topics with ≥1 published question
-- * objective/theory counts join active topics only
-- * topic RPC omits inactive topics

-- ---------------------------------------------------------------------------
-- D) EXECUTE grants (the 010 corruption target)
-- ---------------------------------------------------------------------------
select
  n.nspname as schema,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as args,
  r.rolname as grantee,
  has_function_privilege(r.oid, p.oid, 'EXECUTE') as has_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join pg_roles r
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  )
  and r.rolname in ('anon', 'authenticated', 'public', 'service_role', 'postgres')
order by function_name, args, grantee;

-- Expected after correct 010 / 012:
-- authenticated → true
-- anon / public → false (revoked)

-- ---------------------------------------------------------------------------
-- E) ACL dump (raw)
-- ---------------------------------------------------------------------------
select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  p.proacl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  );

-- ---------------------------------------------------------------------------
-- F) Quick body fingerprints (helpers for comparison)
-- ---------------------------------------------------------------------------
select
  p.proname,
  (pg_get_functiondef(p.oid) like '%is_active_student()%') as uses_is_active_student,
  (pg_get_functiondef(p.oid) like '%auth.uid() is not null%') as uses_auth_uid_null_check,
  (pg_get_functiondef(p.oid) like '%search_path=%') as mentions_search_path,
  (position('set search_path to ''''' in lower(pg_get_functiondef(p.oid))) > 0
    or position('set search_path = ''''' in lower(pg_get_functiondef(p.oid))) > 0
  ) as empty_search_path
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  );
