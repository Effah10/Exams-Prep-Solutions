-- 018 remote preflight: READ-ONLY.
-- Project: poykjcgbbjgbvzacyemm (confirm the Dashboard URL shows this ref before running).
-- Every statement below is a SELECT. Nothing is created, altered, granted or recorded.
-- The SQL Editor shows only the last result of a multi-statement run, so highlight
-- and run each numbered block on its own, and keep the output of each.

-- ===========================================================================
-- Q1. Migration history compared with the repository
--     recorded = false means the file's version has no history row.
-- ===========================================================================
with repo(version, file) as (
  values
    ('20260913120000', 'enums_and_helpers'),
    ('20260913120100', 'foundation_tables'),
    ('20260913120200', 'rls_and_grants'),
    ('20260913120300', 'seed_reference_data'),
    ('20260914180000', '005_protect_profile_privileges'),
    ('20260914180100', '006_admin_save_question'),
    ('20260918180000', '007_contact_enquiries'),
    ('20260921140000', '008_student_onboarding'),
    ('20260921150000', '009_student_content_summaries'),
    ('20260921160000', '010_harden_student_content_summaries'),
    ('20260921170000', '011_student_objective_practice'),
    ('20260922170000', '012_repair_student_content_summary_grants'),
    ('20260922180000', '013_student_avatars'),
    ('20260924140000', '014_student_support_tickets'),
    ('20260925120000', '015_admin_support_inbox'),
    ('20260925140000', '016_student_ticket_reads'),
    ('20260925180000', '017_student_subject_pins'),
    ('20260927140000', '018_admin_team_permissions')
)
select r.version, r.file, m.version is not null as recorded, m.name as history_name
from repo r
left join supabase_migrations.schema_migrations m on m.version = r.version
union all
select m.version, '(not in repository)', true, m.name
from supabase_migrations.schema_migrations m
where m.version not in (select version from repo)
order by 1;

-- ===========================================================================
-- Q2. Object checks: 013/016/017 schema, 018 dependencies, 018 absence.
--     Every row must show ok = true before 018 can be deployed.
-- ===========================================================================
select migration, check_name, ok
from (values
  -- 013 student avatars
  ('013', 'profiles.avatar_path column',
    exists (select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_path')),
  ('013', 'profiles_avatar_path_format constraint',
    exists (select 1 from pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_avatar_path_format')),
  ('013', 'protect_profile_avatar_path() function',
    to_regprocedure('public.protect_profile_avatar_path()') is not null),
  ('013', 'profiles_protect_avatar_path trigger',
    exists (select 1 from pg_trigger where tgrelid = 'public.profiles'::regclass
            and tgname = 'profiles_protect_avatar_path' and not tgisinternal)),
  ('013', 'student-avatars bucket private, 5 MB, webp only',
    exists (select 1 from storage.buckets where id = 'student-avatars' and public = false
            and file_size_limit = 5242880 and allowed_mime_types = array['image/webp']::text[])),
  ('013', 'four student_avatars_* storage policies',
    (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('student_avatars_select_own', 'student_avatars_insert_own',
                         'student_avatars_update_own', 'student_avatars_delete_own')) = 4),
  ('013', 'authenticated cannot update profiles.role',
    not has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')),
  ('013', 'authenticated can update profiles.avatar_path',
    has_column_privilege('authenticated', 'public.profiles', 'avatar_path', 'UPDATE')),

  -- 016 student ticket reads
  ('016', 'support_ticket_reply_reads table with RLS',
    coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.support_ticket_reply_reads')), false)),
  ('016', 'three 016 indexes',
    to_regclass('public.support_ticket_reply_reads_student_ticket_idx') is not null
    and to_regclass('public.support_ticket_reply_reads_ticket_idx') is not null
    and to_regclass('public.support_ticket_replies_public_staff_ticket_idx') is not null),
  ('016', 'support_ticket_reply_reads_select_own policy',
    exists (select 1 from pg_policies where schemaname = 'public'
            and tablename = 'support_ticket_reply_reads' and policyname = 'support_ticket_reply_reads_select_own')),
  ('016', 'three 016 functions (exact signatures)',
    to_regprocedure('public.student_unread_support_ticket_count()') is not null
    and to_regprocedure('public.student_support_ticket_activity(uuid[])') is not null
    and to_regprocedure('public.student_mark_support_ticket_read(uuid, uuid[])') is not null),
  ('016', 'authenticated cannot insert read receipts directly',
    not has_table_privilege('authenticated', 'public.support_ticket_reply_reads', 'INSERT')),

  -- 017 student subject pins
  ('017', 'student_subject_pins table with RLS',
    coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.student_subject_pins')), false)),
  ('017', 'student_subject_pins_max_six constraint',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.student_subject_pins')
            and conname = 'student_subject_pins_max_six')),
  ('017', 'student_subject_pins_set_updated_at trigger',
    exists (select 1 from pg_trigger where tgrelid = to_regclass('public.student_subject_pins')
            and tgname = 'student_subject_pins_set_updated_at' and not tgisinternal)),
  ('017', 'student_subject_pins_select_own policy',
    exists (select 1 from pg_policies where schemaname = 'public'
            and tablename = 'student_subject_pins' and policyname = 'student_subject_pins_select_own')),
  ('017', 'four 017 functions (exact signatures)',
    to_regprocedure('public.is_known_ghana_wassce_slug(text)') is not null
    and to_regprocedure('public.student_list_pinned_subjects()') is not null
    and to_regprocedure('public.student_pin_subject(text)') is not null
    and to_regprocedure('public.student_unpin_subject(text)') is not null),
  ('017', 'authenticated cannot insert pins directly',
    not has_table_privilege('authenticated', 'public.student_subject_pins', 'INSERT')),

  -- 018 dependencies
  ('018 dep', 'enum types user_role, ticket_status, ticket_priority, question_status, candidate_type',
    to_regtype('public.user_role') is not null and to_regtype('public.ticket_status') is not null
    and to_regtype('public.ticket_priority') is not null and to_regtype('public.question_status') is not null
    and to_regtype('public.candidate_type') is not null),
  ('018 dep', 'set_updated_at() returns trigger',
    coalesce(pg_get_function_result(to_regprocedure('public.set_updated_at()')) = 'trigger', false)),
  ('018 dep', 'is_admin() returns boolean',
    coalesce(pg_get_function_result(to_regprocedure('public.is_admin()')) = 'boolean', false)),
  ('018 dep', 'admin_save_question(jsonb) returns uuid (rename target)',
    coalesce(pg_get_function_result(to_regprocedure('public.admin_save_question(jsonb)')) = 'uuid', false)),
  ('018 dep', 'admin_update_support_ticket(uuid, ticket_status, ticket_priority, timestamptz) returns support_tickets (rename target)',
    coalesce(pg_get_function_result(to_regprocedure(
      'public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)')) = 'support_tickets', false)),
  ('018 dep', 'admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean) returns support_ticket_replies (rename target)',
    coalesce(pg_get_function_result(to_regprocedure(
      'public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)')) = 'support_ticket_replies', false)),
  ('018 dep', 'no extra overloads of the three rename targets or is_admin',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('admin_save_question', 'admin_update_support_ticket',
                         'admin_reply_to_support_ticket', 'is_admin')) = 4),
  ('018 dep', 'all 25 tables 018 alters or reads exist',
    (select count(*) from unnest(array[
      'profiles', 'subjects', 'topics', 'questions', 'question_options', 'theory_marking_points',
      'exams', 'exam_questions', 'exam_attempts', 'attempt_questions', 'attempt_answer_keys',
      'attempt_answers', 'topic_performance', 'subscription_plans', 'subscriptions', 'payments',
      'ai_usage_logs', 'support_tickets', 'support_ticket_replies', 'contact_enquiries', 'faqs',
      'announcements', 'platform_settings', 'admin_audit_logs', 'security_events']) t(name)
     where to_regclass('public.' || t.name) is not null) = 25),
  ('018 dep', 'admin_audit_logs has admin_id, action, entity_type, entity_id, metadata, created_at',
    (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'admin_audit_logs'
       and column_name in ('admin_id', 'action', 'entity_type', 'entity_id', 'metadata', 'created_at')) = 6),
  ('018 dep', 'auth.users.raw_app_meta_data exists',
    exists (select 1 from information_schema.columns
            where table_schema = 'auth' and table_name = 'users' and column_name = 'raw_app_meta_data')),

  -- 018 must be entirely absent
  ('018 absent', 'types admin_level / admin_member_status absent',
    to_regtype('public.admin_level') is null and to_regtype('public.admin_member_status') is null),
  ('018 absent', 'tables admin_permission_registry / admin_teams / admin_memberships / admin_invitations absent',
    to_regclass('public.admin_permission_registry') is null and to_regclass('public.admin_teams') is null
    and to_regclass('public.admin_memberships') is null and to_regclass('public.admin_invitations') is null),
  ('018 absent', 'no *_core functions',
    not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public'
                  and p.proname in ('admin_save_question_core', 'admin_update_support_ticket_core',
                                    'admin_reply_to_support_ticket_core'))),
  ('018 absent', 'none of the 32 new 018 function names exist',
    not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = any (array[
                  'admin_accept_invitation', 'admin_audit_logs_immutable', 'admin_bootstrap_membership',
                  'admin_caller_can_manage', 'admin_can_edit_question', 'admin_can_view_audit',
                  'admin_change_member_level', 'admin_create_invitation', 'admin_create_team',
                  'admin_current_access', 'admin_dashboard_summary', 'admin_effective_delegable',
                  'admin_effective_permissions', 'admin_has_permission', 'admin_invitation_account',
                  'admin_invitation_preview', 'admin_list_audit', 'admin_list_invitations',
                  'admin_list_teams', 'admin_membership_is_live', 'admin_memberships_validate',
                  'admin_permission_keys', 'admin_permissions_problem', 'admin_prune_permissions',
                  'admin_revoke_invitation', 'admin_set_member_status', 'admin_sorted_permissions',
                  'admin_support_students', 'admin_team_directory', 'admin_update_member_access',
                  'admin_write_audit', 'is_super_admin']))),
  ('018 absent', 'admin_audit_logs_no_update trigger absent',
    not exists (select 1 from pg_trigger where tgrelid = to_regclass('public.admin_audit_logs')
                and tgname = 'admin_audit_logs_no_update')),
  ('018 absent', 'none of the 32 policy names 018 creates exist yet (attempt_answer_keys_select_after_submit is dropped first, so excluded)',
    not exists (select 1 from pg_policies where schemaname = 'public' and policyname = any (array[
      'subjects_admin_select', 'subjects_admin_write', 'topics_admin_select', 'topics_admin_write',
      'questions_admin_select', 'questions_admin_insert', 'questions_admin_update', 'questions_super_admin_delete',
      'question_options_admin_select', 'question_options_admin_write',
      'theory_marking_points_admin_select', 'theory_marking_points_admin_write',
      'exams_super_admin_all', 'exam_questions_super_admin_all', 'profiles_select_scoped',
      'exam_attempts_select_scoped', 'attempt_questions_select_scoped', 'attempt_answers_select_scoped',
      'topic_performance_select_scoped', 'subscription_plans_super_admin_all', 'subscriptions_select_scoped',
      'payments_select_scoped', 'ai_usage_logs_select_scoped', 'support_tickets_select_scoped',
      'support_ticket_replies_select_scoped', 'contact_enquiries_support_select', 'faqs_super_admin_all',
      'announcements_super_admin_all', 'platform_settings_super_admin_select',
      'platform_settings_super_admin_update', 'admin_audit_logs_scoped_select',
      'security_events_super_admin_select'])))
) as t(migration, check_name, ok)
order by ok, migration, check_name;

-- ===========================================================================
-- Q3. Policies that would SURVIVE 018 and still use is_admin().
--     018 drops only the policy names listed below. Any row returned here is a
--     manually created or renamed policy that would keep granting every live
--     admin broad access after 018. Expect zero rows.
-- ===========================================================================
select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where (coalesce(qual, '') ~ 'is_admin\(' or coalesce(with_check, '') ~ 'is_admin\(')
  and policyname <> all (array[
    'subjects_admin_all', 'topics_admin_all', 'questions_admin_all', 'question_options_admin_all',
    'theory_marking_points_admin_all', 'exams_admin_all', 'exam_questions_admin_all',
    'profiles_select_own_or_admin', 'exam_attempts_select_own_or_admin',
    'attempt_questions_select_own_or_admin', 'attempt_answer_keys_select_after_submit',
    'attempt_answers_select_own_or_admin', 'topic_performance_select_own_or_admin',
    'subscription_plans_admin_all', 'subscriptions_select_own_or_admin', 'payments_select_own_or_admin',
    'ai_usage_logs_select_own_or_admin', 'support_tickets_select_own_or_admin',
    'support_ticket_replies_select_own_or_admin', 'contact_enquiries_admin_select', 'faqs_admin_all',
    'announcements_admin_all', 'platform_settings_admin_select', 'platform_settings_admin_update',
    'admin_audit_logs_admin_select', 'security_events_admin_select'])
order by 1, 2, 3;

-- ===========================================================================
-- Q4. Full policy listing for the tables 013/016/017/018 touch (keep for the record).
-- ===========================================================================
select schemaname, tablename, policyname, permissive, cmd, roles, qual, with_check
from pg_policies
where (schemaname = 'storage' and tablename = 'objects')
   or (schemaname = 'public' and tablename in (
     'profiles', 'subjects', 'topics', 'questions', 'question_options', 'theory_marking_points',
     'exams', 'exam_questions', 'exam_attempts', 'attempt_questions', 'attempt_answer_keys',
     'attempt_answers', 'topic_performance', 'subscription_plans', 'subscriptions', 'payments',
     'ai_usage_logs', 'support_tickets', 'support_ticket_replies', 'support_ticket_reply_reads',
     'student_subject_pins', 'contact_enquiries', 'faqs', 'announcements', 'platform_settings',
     'admin_audit_logs', 'security_events'))
order by schemaname, tablename, policyname;

-- ===========================================================================
-- Q5. Public functions that are NOT defined by any repository migration (drift).
--     rls_auto_enable is expected here; anything else needs explaining.
-- ===========================================================================
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid)             as returns,
       p.prosecdef                               as security_definer,
       pg_get_userbyid(p.proowner)               as owner,
       has_function_privilege('anon', p.oid, 'execute')          as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
left join pg_depend d on d.objid = p.oid and d.deptype = 'e'
where n.nspname = 'public'
  and d.objid is null
  and p.proname <> all (array[
    'admin_reply_to_support_ticket', 'admin_save_question', 'admin_update_support_ticket',
    'consume_contact_enquiry_rate_limit', 'consume_support_ticket_rate_limit',
    'enforce_attempt_answer_owner', 'enforce_attempt_subject', 'enforce_question_topic_subject',
    'handle_new_user', 'has_active_entitlement', 'is_active_student', 'is_admin',
    'is_known_ghana_wassce_slug', 'protect_profile_avatar_path', 'protect_profile_privileges',
    'set_updated_at', 'student_clear_objective_answer', 'student_create_support_ticket',
    'student_get_objective_practice', 'student_has_active_entitlement', 'student_list_pinned_subjects',
    'student_mark_support_ticket_read', 'student_objective_practice_availability', 'student_pin_subject',
    'student_practice_assert_access', 'student_practice_assert_attempt',
    'student_practice_safe_question_payload', 'student_published_subject_counts',
    'student_published_topic_counts', 'student_reply_to_support_ticket', 'student_save_objective_answer',
    'student_start_objective_practice', 'student_submit_objective_practice',
    'student_support_ticket_activity', 'student_unpin_subject', 'student_unread_support_ticket_count',
    'support_ticket_rate_limit_consume_for_uid', 'support_ticket_replies_touch_ticket'])
order by 1;

-- ===========================================================================
-- Q6. rls_auto_enable: definition and the event trigger that calls it.
-- ===========================================================================
select 'function' as kind, pg_get_functiondef(p.oid) as detail
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'rls_auto_enable'
union all
select 'event_trigger',
       format('%s on %s, enabled=%s, function=%s, tags=%s',
              e.evtname, e.evtevent, e.evtenabled, e.evtfoid::regproc, coalesce(e.evttags::text, '(all)'))
from pg_event_trigger e;

-- ===========================================================================
-- Q7. Active admin accounts: select the TabTech super admin explicitly.
-- ===========================================================================
select p.id                               as user_id,
       p.full_name,
       u.email,
       p.is_active,
       u.email_confirmed_at is not null   as email_confirmed,
       u.banned_until,
       u.deleted_at,
       u.last_sign_in_at,
       p.created_at
from public.profiles p
join auth.users u on u.id = p.id
where p.role = 'admin'
  and p.is_active
  and u.deleted_at is null
order by p.created_at;
