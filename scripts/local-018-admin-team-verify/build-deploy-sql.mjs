// Builds docs/deploy/018-deploy-poykjcgbbjgbvzacyemm.sql: preflight + verbatim 018 + bootstrap + assertions.
// Local file generation only; nothing is executed anywhere.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const migrationFile = "20260927140000_018_admin_team_permissions.sql";
const migration = fs.readFileSync(path.join(repoRoot, "supabase", "migrations", migrationFile), "utf8");
const sha = crypto.createHash("sha256").update(migration, "utf8").digest("hex");

const SUPER_ID = "38e7ed75-a6d3-4123-bc54-24d087bdd60d";
const SUPER_EMAIL = "tabtechsystems@gmail.com";

export const BEGIN_MARK = `-- >>>>> BEGIN VERBATIM ${migrationFile} (sha256 ${sha})`;
export const END_MARK = `-- <<<<< END VERBATIM ${migrationFile}`;

const header = `-- =============================================================================
-- 018 deployment for Supabase project poykjcgbbjgbvzacyemm. ONE TRANSACTION.
--
-- Selected TabTech super admin (chosen by the project owner from preflight Q7):
--   ${SUPER_ID}  ${SUPER_EMAIL}
--
-- Run ONCE in the Dashboard SQL Editor of project poykjcgbbjgbvzacyemm, as a
-- single run of the whole file. Do not run it through the CLI or db push.
--
-- Any failed assertion or statement aborts the transaction before COMMIT, so
-- nothing is kept. If the editor reports an error, run \`rollback;\` (harmless
-- if already rolled back) and re-run preflight Q2 to confirm 018 is absent.
--
-- The migration section below is the reviewed repository file, byte for byte.
-- sha256(${migrationFile}) = ${sha}
--
-- After COMMIT and verification, record history WITHOUT re-running 018:
--   npx supabase migration repair --status applied 20260927140000
-- =============================================================================

begin;

-- Fail fast instead of queueing behind live traffic; a timeout rolls everything back.
set local lock_timeout = '5s';

-- -----------------------------------------------------------------------------
-- Preflight assertions (state observed in preflight Q1-Q7 on 2026-09-27)
-- -----------------------------------------------------------------------------
do $preflight$
declare
  v_fn regprocedure;
begin
  -- Selected account: the existing, confirmed, active TabTech admin, and only that account.
  if not exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = '${SUPER_ID}'::uuid
      and lower(u.email) = '${SUPER_EMAIL}'
      and p.role = 'admin'
      and p.is_active
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
  ) then
    raise exception 'preflight: ${SUPER_ID} is not the confirmed, active admin ${SUPER_EMAIL}';
  end if;

  -- Q7 showed exactly one active admin. Anyone else would lose access unmapped, so stop and review.
  if exists (
    select 1 from public.profiles p
    where p.role = 'admin' and p.is_active and p.id <> '${SUPER_ID}'::uuid
  ) then
    raise exception 'preflight: another active admin exists since Q7; review the mapping before deploying';
  end if;

  -- 018 must be entirely absent.
  if to_regtype('public.admin_level') is not null
     or to_regtype('public.admin_member_status') is not null
     or to_regclass('public.admin_permission_registry') is not null
     or to_regclass('public.admin_teams') is not null
     or to_regclass('public.admin_memberships') is not null
     or to_regclass('public.admin_invitations') is not null
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public'
                  and p.proname in ('admin_save_question_core', 'admin_update_support_ticket_core',
                                    'admin_reply_to_support_ticket_core', 'admin_bootstrap_membership',
                                    'admin_membership_is_live', 'admin_current_access')) then
    raise exception 'preflight: part of 018 already exists';
  end if;

  if exists (select 1 from supabase_migrations.schema_migrations where version = '20260927140000') then
    raise exception 'preflight: 20260927140000 is already recorded in migration history';
  end if;

  -- Dependencies: types, helper functions, and the exact functions renamed to *_core.
  if to_regtype('public.user_role') is null or to_regtype('public.ticket_status') is null
     or to_regtype('public.ticket_priority') is null or to_regtype('public.question_status') is null
     or to_regtype('public.candidate_type') is null then
    raise exception 'preflight: a required enum type is missing';
  end if;

  if coalesce(pg_get_function_result(to_regprocedure('public.set_updated_at()')), '') <> 'trigger'
     or coalesce(pg_get_function_result(to_regprocedure('public.is_admin()')), '') <> 'boolean' then
    raise exception 'preflight: set_updated_at() or is_admin() missing or changed';
  end if;

  if coalesce(pg_get_function_result(to_regprocedure('public.admin_save_question(jsonb)')), '') <> 'uuid'
     or coalesce(pg_get_function_result(to_regprocedure(
          'public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)')), '') <> 'support_tickets'
     or coalesce(pg_get_function_result(to_regprocedure(
          'public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)')), '') <> 'support_ticket_replies' then
    raise exception 'preflight: a rename target is missing or has a different signature/return type';
  end if;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('admin_save_question', 'admin_update_support_ticket',
                          'admin_reply_to_support_ticket', 'is_admin')) <> 4 then
    raise exception 'preflight: unexpected overloads of the rename targets or is_admin';
  end if;

  -- ALTER FUNCTION ... RENAME needs ownership of each target.
  foreach v_fn in array array[
    'public.admin_save_question(jsonb)'::regprocedure,
    'public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)'::regprocedure,
    'public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)'::regprocedure
  ] loop
    if not pg_has_role(current_user, (select proowner from pg_proc where oid = v_fn), 'MEMBER') then
      raise exception 'preflight: % does not own %', current_user, v_fn;
    end if;
  end loop;

  if (select count(*) from unnest(array[
        'profiles', 'subjects', 'topics', 'questions', 'question_options', 'theory_marking_points',
        'exams', 'exam_questions', 'exam_attempts', 'attempt_questions', 'attempt_answer_keys',
        'attempt_answers', 'topic_performance', 'subscription_plans', 'subscriptions', 'payments',
        'ai_usage_logs', 'support_tickets', 'support_ticket_replies', 'contact_enquiries', 'faqs',
        'announcements', 'platform_settings', 'admin_audit_logs', 'security_events']) t(name)
      where to_regclass('public.' || t.name) is not null) <> 25 then
    raise exception 'preflight: a table 018 depends on is missing';
  end if;

  -- Every is_admin() policy must be one that 018 drops (preflight Q3 returned no rows).
  if exists (
    select 1 from pg_policies
    where (coalesce(qual, '') ~ 'is_admin\\(' or coalesce(with_check, '') ~ 'is_admin\\(')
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
  ) then
    raise exception 'preflight: a policy using is_admin() would survive 018';
  end if;
end
$preflight$;

`;

const footer = `
-- -----------------------------------------------------------------------------
-- Bootstrap: the selected existing TabTech admin becomes the first super admin
-- -----------------------------------------------------------------------------
select public.admin_bootstrap_membership(
  p_user_id => '${SUPER_ID}'::uuid,
  p_level   => 'super_admin',
  p_note    => 'Initial TabTech super admin (${SUPER_EMAIL}); selected by the project owner from preflight Q7 on 2026-09-27'
);

-- -----------------------------------------------------------------------------
-- Post-deployment assertions (still inside the transaction)
-- -----------------------------------------------------------------------------
do $verify$
declare
  v_access jsonb;
  v_keys int;
begin
  if not exists (
    select 1 from public.admin_memberships
    where user_id = '${SUPER_ID}'::uuid
      and level = 'super_admin' and status = 'active'
      and team_id is null and manager_id is null
      and permissions = '{}' and delegable = '{}'
  ) then
    raise exception 'verify: ${SUPER_ID} is not an active TabTech super admin membership';
  end if;

  if (select count(*) from public.admin_memberships) <> 1
     or (select count(*) from public.admin_memberships where level = 'super_admin' and status = 'active') <> 1 then
    raise exception 'verify: expected exactly one membership, the active super admin';
  end if;

  if not public.admin_membership_is_live('${SUPER_ID}'::uuid) then
    raise exception 'verify: membership for ${SUPER_ID} is not live';
  end if;

  if (select count(*) from public.admin_audit_logs
      where action = 'bootstrap_admin_membership' and entity_id = '${SUPER_ID}'::uuid) <> 1 then
    raise exception 'verify: expected exactly one bootstrap audit row';
  end if;

  -- Evaluate access exactly as the app will for this account's session.
  perform set_config('request.jwt.claim.sub', '${SUPER_ID}', true);
  perform set_config('request.jwt.claims', '{"sub":"${SUPER_ID}","role":"authenticated"}', true);

  select count(*) into v_keys from public.admin_permission_registry;
  v_access := public.admin_current_access();

  if not (public.is_admin() and public.is_super_admin() and public.admin_has_permission('team.manage')
          and public.admin_has_permission('audit.view') and public.admin_has_permission('students.view')) then
    raise exception 'verify: ${SUPER_ID} does not resolve to full super admin access';
  end if;

  if coalesce((v_access ->> 'configured')::boolean, false) is not true
     or v_access ->> 'level' <> 'super_admin'
     or v_access ->> 'status' <> 'active'
     or jsonb_array_length(v_access -> 'permissions') <> v_keys then
    raise exception 'verify: admin_current_access() for ${SUPER_ID} returned %', v_access;
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- The broad legacy check is gone from every policy.
  if exists (select 1 from pg_policies
             where coalesce(qual, '') ~ 'is_admin\\(' or coalesce(with_check, '') ~ 'is_admin\\(') then
    raise exception 'verify: a policy still uses is_admin()';
  end if;

  -- New tables: RLS on, no direct API access.
  if exists (select 1 from pg_class
             where oid in ('public.admin_permission_registry'::regclass, 'public.admin_teams'::regclass,
                           'public.admin_memberships'::regclass, 'public.admin_invitations'::regclass)
               and not relrowsecurity)
     or has_table_privilege('anon', 'public.admin_memberships', 'SELECT')
     or has_table_privilege('authenticated', 'public.admin_memberships', 'SELECT')
     or has_table_privilege('anon', 'public.admin_invitations', 'SELECT')
     or has_table_privilege('authenticated', 'public.admin_invitations', 'SELECT') then
    raise exception 'verify: admin tables are exposed or missing RLS';
  end if;

  -- Service-only and core functions are not callable by API roles; wrappers are.
  if has_function_privilege('anon', 'public.admin_bootstrap_membership(uuid, public.admin_level, uuid, uuid, text[], text[], text)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_bootstrap_membership(uuid, public.admin_level, uuid, uuid, text[], text[], text)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_accept_invitation(text, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_invitation_preview(text)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_invitation_account(text)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_save_question_core(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_update_support_ticket_core(uuid, public.ticket_status, public.ticket_priority, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.admin_reply_to_support_ticket_core(uuid, text, boolean, uuid, timestamptz, boolean)', 'execute')
     or has_function_privilege('anon', 'public.admin_save_question(jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.admin_save_question(jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.admin_current_access()', 'execute') then
    raise exception 'verify: function execute grants are not as reviewed';
  end if;
end
$verify$;

commit;

-- Read-only confirmation, shown by the SQL Editor after COMMIT.
select m.user_id, u.email, m.level, m.status,
       public.admin_membership_is_live(m.user_id) as live,
       (select count(*) from public.admin_audit_logs a
        where a.action = 'bootstrap_admin_membership' and a.entity_id = m.user_id) as bootstrap_audit_rows
from public.admin_memberships m
join auth.users u on u.id = m.user_id;
`;

const outDir = path.join(repoRoot, "docs", "deploy");
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "018-deploy-poykjcgbbjgbvzacyemm.sql");
const body = `${header}${BEGIN_MARK}\n${migration}${migration.endsWith("\n") ? "" : "\n"}${END_MARK}\n${footer}`;
fs.writeFileSync(out, body, "utf8");
console.log(`wrote ${path.relative(repoRoot, out)} (018 sha256 ${sha})`);
