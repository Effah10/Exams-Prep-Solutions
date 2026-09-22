-- Live verification checklist for student content summary RPCs.
-- Run in the Supabase SQL Editor. Distinguish from Node fixture/unit tests.

-- ---------------------------------------------------------------------------
-- 0. Access helper (verify before trusting 010)
-- ---------------------------------------------------------------------------
select pg_get_functiondef('public.is_active_student()'::regprocedure);

-- Expect body equivalent to:
--   exists (
--     select 1 from public.profiles
--     where id = auth.uid()
--       and role = 'student'
--       and is_active = true
--   )
-- SECURITY DEFINER + search_path = public is fine: auth.uid() still reflects
-- the invoking JWT/session, not the function owner.

select
  p.proname,
  p.prosecdef as security_definer,
  p.proconfig as config
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'is_active_student';

select grantee, privilege_type
from information_schema.routine_privileges
where specific_schema = 'public'
  and routine_name = 'is_active_student'
order by grantee;

-- ---------------------------------------------------------------------------
-- A. Summary RPC definitions / grants (after 010 applied)
-- ---------------------------------------------------------------------------
select pg_get_functiondef('public.student_published_subject_counts()'::regprocedure);
select pg_get_functiondef('public.student_published_topic_counts(uuid)'::regprocedure);

select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  p.prosecdef as security_definer,
  p.proconfig as config -- expect search_path=''
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  );

select grantee, privilege_type, routine_name
from information_schema.routine_privileges
where specific_schema = 'public'
  and routine_name in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  )
order by routine_name, grantee;

-- Expect: authenticated EXECUTE only; no anon / PUBLIC execute.

-- ---------------------------------------------------------------------------
-- B. Anonymous / anon — EXECUTE must be denied
-- ---------------------------------------------------------------------------
-- Use the anon role (PostgREST anon key / set role anon), not a privileged editor:
--   select * from public.student_published_subject_counts();
-- Expect: permission denied for function (EXECUTE revoked). Not an empty result set.

-- ---------------------------------------------------------------------------
-- C. Active student (JWT for an active student profile)
-- ---------------------------------------------------------------------------
-- select auth.uid();
-- select role, is_active, country_code from public.profiles where id = auth.uid();
-- select * from public.student_published_subject_counts();
-- Expect: rows; counts ignore inactive topics.

-- ---------------------------------------------------------------------------
-- D. Inactive authenticated student
-- ---------------------------------------------------------------------------
-- JWT for role = student and profiles.is_active = false:
--   select * from public.student_published_subject_counts();
-- Expect: empty set (EXECUTE allowed; is_active_student() is false).

-- ---------------------------------------------------------------------------
-- E. Authenticated administrator
-- ---------------------------------------------------------------------------
-- JWT for role = admin:
--   select * from public.student_published_subject_counts();
-- Expect: empty set (EXECUTE allowed; is_active_student() is false).

-- ---------------------------------------------------------------------------
-- F. Inactive topic must not inflate question counts
-- ---------------------------------------------------------------------------
-- Setup (privileged editor), then clean up:
-- 1) Active subject + active topic + published question.
-- 2) set topics.is_active = false for that topic.
-- 3) As active student: objective/theory drop those questions;
--    topic_count omits that topic.
-- 4) Restore topics.is_active = true.

-- ---------------------------------------------------------------------------
-- G. Unpublished questions must not count
-- ---------------------------------------------------------------------------
-- Published counts must ignore status = 'draft' | 'archived'.

-- ---------------------------------------------------------------------------
-- G2. Topic requirement (schema)
-- ---------------------------------------------------------------------------
-- questions.topic_id is NOT NULL + FK to topics (on delete restrict).
-- Topicless published questions cannot exist. Confirm remote:
select
  c.is_nullable,
  c.column_default
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name = 'questions'
  and c.column_name = 'topic_id';
-- Expect: is_nullable = 'NO'.

-- ---------------------------------------------------------------------------
-- H. Country (shared bank — not an eligibility ACL)
-- ---------------------------------------------------------------------------
-- Product: shared Ghana bank for GH, NG, SL, LR, GM.
-- profiles.country_code is identity only. Active students from any supported
-- country receive the same aggregates for active learning subjects.
-- Shared catalogue access does not bypass entitlements.

-- ---------------------------------------------------------------------------
-- I. Migration history (verify before any repair / insert)
-- ---------------------------------------------------------------------------
select version, name, statements
from supabase_migrations.schema_migrations
where version in ('20260921150000', '20260921160000')
   or version like '2026092115%'
   or version like '2026092116%'
order by version;

-- Columns may vary by Supabase version; at minimum list versions present:
-- select * from supabase_migrations.schema_migrations order by version;

-- Do NOT insert / repair a version unless remote objects match that migration's
-- complete SQL. Compare pg_get_functiondef output to the local migration file first.
