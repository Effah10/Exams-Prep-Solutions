-- =============================================================================
-- 018 deployment for Supabase project poykjcgbbjgbvzacyemm. ONE TRANSACTION.
--
-- Selected TabTech super admin (chosen by the project owner from preflight Q7):
--   38e7ed75-a6d3-4123-bc54-24d087bdd60d  tabtechsystems@gmail.com
--
-- Run ONCE in the Dashboard SQL Editor of project poykjcgbbjgbvzacyemm, as a
-- single run of the whole file. Do not run it through the CLI or db push.
--
-- Any failed assertion or statement aborts the transaction before COMMIT, so
-- nothing is kept. If the editor reports an error, run `rollback;` (harmless
-- if already rolled back) and re-run preflight Q2 to confirm 018 is absent.
--
-- The migration section below is the reviewed repository file, byte for byte.
-- sha256(20260927140000_018_admin_team_permissions.sql) = 29131d624f422b834d6f8e15b018ee88efc4d3574b535325bd2533526601eaa6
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
    where p.id = '38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid
      and lower(u.email) = 'tabtechsystems@gmail.com'
      and p.role = 'admin'
      and p.is_active
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
  ) then
    raise exception 'preflight: 38e7ed75-a6d3-4123-bc54-24d087bdd60d is not the confirmed, active admin tabtechsystems@gmail.com';
  end if;

  -- Q7 showed exactly one active admin. Anyone else would lose access unmapped, so stop and review.
  if exists (
    select 1 from public.profiles p
    where p.role = 'admin' and p.is_active and p.id <> '38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid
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
  ) then
    raise exception 'preflight: a policy using is_admin() would survive 018';
  end if;
end
$preflight$;

-- >>>>> BEGIN VERBATIM 20260927140000_018_admin_team_permissions.sql (sha256 29131d624f422b834d6f8e15b018ee88efc4d3574b535325bd2533526601eaa6)
-- 018: Admin levels, team scope, fine-grained permissions, invitations and scoped audit.
-- Local review only — do not apply remotely until explicitly requested.
--
-- Model (kept deliberately distinct):
--   profiles.role = 'admin'            -> the account may use the admin portal at all
--   admin_memberships.level            -> super_admin | client_admin | sub_admin
--   admin_memberships.team_id          -> client team boundary (null = TabTech)
--   admin_memberships.manager_id       -> the client admin whose delegation ceiling bounds a sub admin
--   admin_memberships.status           -> active | suspended
--   admin_memberships.permissions      -> explicit grants from admin_permission_registry
--   admin_memberships.delegable        -> subset a client admin may pass to their sub admins
--
-- Effective permissions are computed on every request from current rows
-- (admin_effective_permissions); nothing is read from JWT claims or user metadata.
--
-- Existing admins are NOT auto-promoted. After applying, an operator must map
-- accounts explicitly with admin_bootstrap_membership (service role only).
-- Until then, legacy admins without a membership have no admin data access.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.admin_level as enum ('super_admin', 'client_admin', 'sub_admin');
create type public.admin_member_status as enum ('active', 'suspended');

-- ---------------------------------------------------------------------------
-- Fixed permission registry (mirrors src/lib/admin/permissions.ts)
-- ---------------------------------------------------------------------------

create table public.admin_permission_registry (
  key text primary key check (key ~ '^[a-z]+\.[a-z_]+$'),
  requires text[] not null default '{}',
  delegable boolean not null default true,
  sort_order integer not null
);

insert into public.admin_permission_registry (key, requires, delegable, sort_order) values
  ('support.view',    '{}',                true,  10),
  ('support.reply',   '{support.view}',    true,  11),
  ('support.notes',   '{support.view}',    true,  12),
  ('support.close',   '{support.view}',    true,  13),
  ('students.view',   '{}',                true,  20),
  ('content.view',    '{}',                true,  30),
  ('content.edit',    '{content.view}',    true,  31),
  ('content.publish', '{content.edit}',    true,  32),
  ('payments.view',   '{}',                true,  40),
  ('audit.view',      '{}',                true,  50),
  ('team.manage',     '{}',                false, 60);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.admin_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index admin_teams_name_ci_idx on public.admin_teams (lower(trim(name)));

create table public.admin_memberships (
  user_id uuid primary key references public.profiles (id) on delete restrict,
  level public.admin_level not null,
  team_id uuid references public.admin_teams (id) on delete restrict,
  manager_id uuid references public.admin_memberships (user_id) on delete restrict,
  status public.admin_member_status not null default 'active',
  permissions text[] not null default '{}',
  delegable text[] not null default '{}',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  suspended_at timestamptz,
  suspended_by uuid references public.profiles (id) on delete set null,
  check (manager_id is null or manager_id <> user_id),
  check (delegable <@ permissions),
  check (
    (level = 'super_admin' and team_id is null and manager_id is null
      and permissions = '{}' and delegable = '{}')
    or (level = 'client_admin' and team_id is not null and manager_id is null)
    or (level = 'sub_admin' and delegable = '{}'
      and ((team_id is null and manager_id is null)
        or (team_id is not null and manager_id is not null)))
  )
);

create index admin_memberships_team_idx on public.admin_memberships (team_id);
create index admin_memberships_manager_idx on public.admin_memberships (manager_id);
create index admin_memberships_level_status_idx on public.admin_memberships (level, status);

create trigger admin_memberships_set_updated_at
  before update on public.admin_memberships
  for each row execute function public.set_updated_at();

create table public.admin_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(trim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  level public.admin_level not null check (level in ('client_admin', 'sub_admin')),
  team_id uuid references public.admin_teams (id) on delete restrict,
  manager_id uuid references public.admin_memberships (user_id) on delete restrict,
  permissions text[] not null default '{}',
  delegable text[] not null default '{}',
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  revoked_reason text check (revoked_reason in ('revoked', 'expired', 'superseded')),
  check (delegable <@ permissions),
  check (expires_at > created_at),
  check (not (accepted_at is not null and revoked_at is not null))
);

create unique index admin_invitations_one_pending_per_email_idx
  on public.admin_invitations (email)
  where accepted_at is null and revoked_at is null;

create index admin_invitations_team_idx on public.admin_invitations (team_id, created_at desc);
create index admin_invitations_manager_idx on public.admin_invitations (manager_id, created_at desc);

create index if not exists admin_audit_logs_created_at_idx
  on public.admin_audit_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- Permission helpers
-- ---------------------------------------------------------------------------

create or replace function public.admin_permission_keys()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(key order by sort_order), '{}') from public.admin_permission_registry;
$$;

-- Returns null when valid, otherwise a machine-readable problem code.
create or replace function public.admin_permissions_problem(
  p_permissions text[],
  p_level public.admin_level
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text;
  v_requires text[];
begin
  if p_permissions is null then
    return 'invalid_input';
  end if;

  if cardinality(p_permissions) <> (select count(distinct k) from unnest(p_permissions) k) then
    return 'duplicate_permission';
  end if;

  foreach v_key in array p_permissions loop
    select requires into v_requires from public.admin_permission_registry where key = v_key;
    if not found then
      return 'unknown_permission';
    end if;
    if not (v_requires <@ p_permissions) then
      return 'permission_dependency';
    end if;
  end loop;

  if p_level = 'super_admin' and cardinality(p_permissions) > 0 then
    return 'permission_not_allowed_for_level';
  end if;

  if p_level <> 'client_admin' and 'team.manage' = any(p_permissions) then
    return 'permission_not_allowed_for_level';
  end if;

  return null;
end;
$$;

-- Removes grants whose dependencies are no longer present (repeat until stable).
create or replace function public.admin_prune_permissions(p_permissions text[])
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_current text[] := coalesce(p_permissions, '{}');
  v_next text[];
begin
  loop
    select coalesce(array_agg(r.key order by r.sort_order), '{}')
      into v_next
      from public.admin_permission_registry r
      where r.key = any(v_current)
        and r.requires <@ v_current;
    exit when v_next = v_current or cardinality(v_next) = cardinality(v_current);
    v_current := v_next;
  end loop;
  return v_next;
end;
$$;

create or replace function public.admin_sorted_permissions(p_permissions text[])
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(r.key order by r.sort_order), '{}')
  from public.admin_permission_registry r
  where r.key = any(coalesce(p_permissions, '{}'));
$$;

-- Effective permissions for one account, recomputed from current rows.
create or replace function public.admin_effective_permissions(p_uid uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member public.admin_memberships%rowtype;
  v_manager public.admin_memberships%rowtype;
begin
  if p_uid is null then
    return '{}';
  end if;

  select m.*
    into v_member
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = p_uid
      and m.status = 'active'
      and p.role = 'admin'
      and p.is_active = true;

  if not found then
    return '{}';
  end if;

  if v_member.level = 'super_admin' then
    return public.admin_permission_keys();
  end if;

  if v_member.level = 'client_admin' then
    return public.admin_sorted_permissions(v_member.permissions);
  end if;

  if v_member.manager_id is null then
    return public.admin_sorted_permissions(
      array(select k from unnest(v_member.permissions) k where k <> 'team.manage')
    );
  end if;

  select mm.*
    into v_manager
    from public.admin_memberships mm
    join public.profiles p on p.id = mm.user_id
    where mm.user_id = v_member.manager_id
      and mm.level = 'client_admin'
      and mm.status = 'active'
      and mm.team_id = v_member.team_id
      and p.role = 'admin'
      and p.is_active = true;

  if not found then
    return '{}';
  end if;

  return public.admin_prune_permissions(
    array(
      select k from unnest(v_member.permissions) k
      where k <> 'team.manage'
        and k = any(v_manager.delegable)
        and k = any(v_manager.permissions)
    )
  );
end;
$$;

-- What the account may currently hand to subordinates.
create or replace function public.admin_effective_delegable(p_uid uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_level public.admin_level;
  v_delegable text[];
  v_effective text[] := public.admin_effective_permissions(p_uid);
begin
  if cardinality(v_effective) = 0 then
    return '{}';
  end if;

  select level, delegable into v_level, v_delegable
    from public.admin_memberships where user_id = p_uid;

  if v_level = 'super_admin' then
    return array(
      select key from public.admin_permission_registry
      where delegable = true order by sort_order
    );
  end if;

  if v_level = 'client_admin' then
    return public.admin_sorted_permissions(
      array(
        select k from unnest(v_delegable) k
        where k = any(v_effective)
          and exists (
            select 1 from public.admin_permission_registry r where r.key = k and r.delegable
          )
      )
    );
  end if;

  return '{}';
end;
$$;

create or replace function public.admin_has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p_permission = any(public.admin_effective_permissions(auth.uid())), false);
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = auth.uid()
      and m.level = 'super_admin'
      and m.status = 'active'
      and p.role = 'admin'
      and p.is_active = true
  );
$$;

-- Active admin profile + active membership, and for a team sub admin an active
-- client admin manager in the same team. Mirrors admin_effective_permissions.
create or replace function public.admin_membership_is_live(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = p_uid
      and m.status = 'active'
      and p.role = 'admin'
      and p.is_active = true
      and (
        m.level <> 'sub_admin'
        or m.manager_id is null
        or exists (
          select 1
          from public.admin_memberships mm
          join public.profiles mp on mp.id = mm.user_id
          where mm.user_id = m.manager_id
            and mm.level = 'client_admin'
            and mm.status = 'active'
            and mm.team_id = m.team_id
            and mp.role = 'admin'
            and mp.is_active = true
        )
      )
  );
$$;

-- Kept so older security-definer code paths fail closed for unmapped or
-- suspended admins and for sub admins whose manager is suspended.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.admin_membership_is_live(auth.uid());
$$;

create or replace function public.admin_can_edit_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.admin_has_permission('content.edit')
    and exists (
      select 1 from public.questions q
      where q.id = p_question_id
        and (q.status <> 'published' or public.admin_has_permission('content.publish'))
    );
$$;

-- Audit rows a viewer may read: super admins see everything; audit.view holders
-- see actions by non-super members of their own team, or actions targeting it.
create or replace function public.admin_can_view_audit(
  p_actor uuid,
  p_entity_type text,
  p_entity_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_team uuid;
begin
  if public.is_super_admin() then
    return true;
  end if;

  if not public.admin_has_permission('audit.view') then
    return false;
  end if;

  select team_id into v_team from public.admin_memberships where user_id = auth.uid();

  if exists (
    select 1 from public.admin_memberships a
    where a.user_id = p_actor
      and a.level <> 'super_admin'
      and a.team_id is not distinct from v_team
  ) then
    return true;
  end if;

  if p_entity_type = 'admin_memberships' and exists (
    select 1 from public.admin_memberships t
    where t.user_id = p_entity_id
      and t.level <> 'super_admin'
      and t.team_id is not distinct from v_team
  ) then
    return true;
  end if;

  if p_entity_type = 'admin_invitations' and exists (
    select 1 from public.admin_invitations i
    where i.id = p_entity_id
      and i.team_id is not distinct from v_team
  ) then
    return true;
  end if;

  return false;
end;
$$;

create or replace function public.admin_write_audit(
  p_actor uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (p_actor, p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb));
$$;

create or replace function public.admin_audit_logs_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_log_immutable' using errcode = '42501';
end;
$$;

create trigger admin_audit_logs_no_update
  before update or delete on public.admin_audit_logs
  for each row execute function public.admin_audit_logs_immutable();

-- Membership integrity that CHECK constraints cannot express.
create or replace function public.admin_memberships_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_problem text;
begin
  v_problem := public.admin_permissions_problem(new.permissions, new.level);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;

  if exists (
    select 1 from unnest(new.delegable) k
    join public.admin_permission_registry r on r.key = k
    where r.delegable = false
  ) then
    raise exception 'permission_not_delegable' using errcode = '22023';
  end if;

  if new.manager_id is not null and not exists (
    select 1 from public.admin_memberships m
    where m.user_id = new.manager_id
      and m.level = 'client_admin'
      and m.team_id = new.team_id
  ) then
    raise exception 'invalid_manager' using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger admin_memberships_validate
  before insert or update on public.admin_memberships
  for each row execute function public.admin_memberships_validate();

-- ---------------------------------------------------------------------------
-- RLS: replace every broad is_admin() policy with a specific permission
-- ---------------------------------------------------------------------------

alter table public.admin_permission_registry enable row level security;
alter table public.admin_teams enable row level security;
alter table public.admin_memberships enable row level security;
alter table public.admin_invitations enable row level security;

revoke all on table public.admin_permission_registry from anon, authenticated;
revoke all on table public.admin_teams from anon, authenticated;
revoke all on table public.admin_memberships from anon, authenticated;
revoke all on table public.admin_invitations from anon, authenticated;

-- Content
drop policy if exists subjects_admin_all on public.subjects;
create policy subjects_admin_select on public.subjects
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy subjects_admin_write on public.subjects
  for all to authenticated
  using ((select public.admin_has_permission('content.edit')))
  with check ((select public.admin_has_permission('content.edit')));

drop policy if exists topics_admin_all on public.topics;
create policy topics_admin_select on public.topics
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy topics_admin_write on public.topics
  for all to authenticated
  using ((select public.admin_has_permission('content.edit')))
  with check ((select public.admin_has_permission('content.edit')));

drop policy if exists questions_admin_all on public.questions;
create policy questions_admin_select on public.questions
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy questions_admin_insert on public.questions
  for insert to authenticated
  with check (
    (select public.admin_has_permission('content.edit'))
    and (status <> 'published' or (select public.admin_has_permission('content.publish')))
  );
create policy questions_admin_update on public.questions
  for update to authenticated
  using (
    (select public.admin_has_permission('content.edit'))
    and (status <> 'published' or (select public.admin_has_permission('content.publish')))
  )
  with check (
    (select public.admin_has_permission('content.edit'))
    and (status <> 'published' or (select public.admin_has_permission('content.publish')))
  );
create policy questions_super_admin_delete on public.questions
  for delete to authenticated
  using ((select public.is_super_admin()));

drop policy if exists question_options_admin_all on public.question_options;
create policy question_options_admin_select on public.question_options
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy question_options_admin_write on public.question_options
  for all to authenticated
  using (public.admin_can_edit_question(question_id))
  with check (public.admin_can_edit_question(question_id));

drop policy if exists theory_marking_points_admin_all on public.theory_marking_points;
create policy theory_marking_points_admin_select on public.theory_marking_points
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy theory_marking_points_admin_write on public.theory_marking_points
  for all to authenticated
  using (public.admin_can_edit_question(question_id))
  with check (public.admin_can_edit_question(question_id));

-- No admin UI yet: TabTech only.
drop policy if exists exams_admin_all on public.exams;
create policy exams_super_admin_all on public.exams
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists exam_questions_admin_all on public.exam_questions;
create policy exam_questions_super_admin_all on public.exam_questions
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- Identity: whole profile rows only for the owner and students.view holders.
-- Support staff read the limited ticket-contact fields via admin_support_students().
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_scoped on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (
      role = 'student'
      and (select public.admin_has_permission('students.view'))
    )
  );

-- Learning records
drop policy if exists exam_attempts_select_own_or_admin on public.exam_attempts;
create policy exam_attempts_select_scoped on public.exam_attempts
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('students.view')));

drop policy if exists attempt_questions_select_own_or_admin on public.attempt_questions;
create policy attempt_questions_select_scoped on public.attempt_questions
  for select to authenticated
  using (
    (select public.admin_has_permission('students.view'))
    or exists (
      select 1 from public.exam_attempts ea
      where ea.id = attempt_questions.attempt_id and ea.student_id = auth.uid()
    )
  );

drop policy if exists attempt_answer_keys_select_after_submit on public.attempt_answer_keys;
create policy attempt_answer_keys_select_after_submit on public.attempt_answer_keys
  for select to authenticated
  using (
    (select public.admin_has_permission('students.view'))
    or exists (
      select 1
      from public.attempt_questions aq
      join public.exam_attempts ea on ea.id = aq.attempt_id
      where aq.id = attempt_answer_keys.attempt_question_id
        and ea.student_id = auth.uid()
        and ea.status in ('submitted', 'auto_submitted')
    )
  );

drop policy if exists attempt_answers_select_own_or_admin on public.attempt_answers;
create policy attempt_answers_select_scoped on public.attempt_answers
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('students.view')));

drop policy if exists topic_performance_select_own_or_admin on public.topic_performance;
create policy topic_performance_select_scoped on public.topic_performance
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('students.view')));

-- Billing
drop policy if exists subscription_plans_admin_all on public.subscription_plans;
create policy subscription_plans_super_admin_all on public.subscription_plans
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists subscriptions_select_own_or_admin on public.subscriptions;
create policy subscriptions_select_scoped on public.subscriptions
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('payments.view')));

drop policy if exists payments_select_own_or_admin on public.payments;
create policy payments_select_scoped on public.payments
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('payments.view')));

drop policy if exists ai_usage_logs_select_own_or_admin on public.ai_usage_logs;
create policy ai_usage_logs_select_scoped on public.ai_usage_logs
  for select to authenticated
  using (student_id = auth.uid() or (select public.is_super_admin()));

-- Support (student paths from 014 unchanged)
drop policy if exists support_tickets_select_own_or_admin on public.support_tickets;
create policy support_tickets_select_scoped on public.support_tickets
  for select to authenticated
  using (student_id = auth.uid() or (select public.admin_has_permission('support.view')));

drop policy if exists support_ticket_replies_select_own_or_admin on public.support_ticket_replies;
create policy support_ticket_replies_select_scoped on public.support_ticket_replies
  for select to authenticated
  using (
    (select public.admin_has_permission('support.view'))
    or (
      is_internal = false
      and exists (
        select 1 from public.support_tickets t
        where t.id = support_ticket_replies.ticket_id
          and t.student_id = auth.uid()
      )
    )
  );

drop policy if exists contact_enquiries_admin_select on public.contact_enquiries;
create policy contact_enquiries_support_select on public.contact_enquiries
  for select to authenticated
  using ((select public.admin_has_permission('support.view')));

-- Communication and settings: no scoped admin UI yet, TabTech only.
drop policy if exists faqs_admin_all on public.faqs;
create policy faqs_super_admin_all on public.faqs
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists announcements_admin_all on public.announcements;
create policy announcements_super_admin_all on public.announcements
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists platform_settings_admin_select on public.platform_settings;
create policy platform_settings_super_admin_select on public.platform_settings
  for select to authenticated
  using ((select public.is_super_admin()));

drop policy if exists platform_settings_admin_update on public.platform_settings;
create policy platform_settings_super_admin_update on public.platform_settings
  for update to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists admin_audit_logs_admin_select on public.admin_audit_logs;
create policy admin_audit_logs_scoped_select on public.admin_audit_logs
  for select to authenticated
  using (public.admin_can_view_audit(admin_id, entity_type, entity_id));

drop policy if exists security_events_admin_select on public.security_events;
create policy security_events_super_admin_select on public.security_events
  for select to authenticated
  using ((select public.is_super_admin()));

-- ---------------------------------------------------------------------------
-- Existing admin RPCs: keep the audited implementations, add permission gates
-- ---------------------------------------------------------------------------

alter function public.admin_save_question(jsonb) rename to admin_save_question_core;
revoke all on function public.admin_save_question_core(jsonb) from public, anon, authenticated;

create or replace function public.admin_save_question(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
  v_target public.question_status := coalesce(nullif(payload ->> 'status', '')::public.question_status, 'draft');
  v_current public.question_status;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if v_id is not null then
    select status into v_current from public.questions where id = v_id for update;
  end if;

  if (v_target = 'published' or v_current = 'published')
     and not public.admin_has_permission('content.publish') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return public.admin_save_question_core(payload);
end;
$$;

revoke all on function public.admin_save_question(jsonb) from public, anon;
grant execute on function public.admin_save_question(jsonb) to authenticated;

alter function public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)
  rename to admin_update_support_ticket_core;
revoke all on function public.admin_update_support_ticket_core(uuid, public.ticket_status, public.ticket_priority, timestamptz)
  from public, anon, authenticated;

create or replace function public.admin_update_support_ticket(
  p_ticket_id uuid,
  p_status public.ticket_status,
  p_priority public.ticket_priority,
  p_expected_updated_at timestamptz
)
returns public.support_tickets
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_has_permission('support.view') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_status in ('resolved', 'closed') then
    if not public.admin_has_permission('support.close') then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
  elsif not public.admin_has_permission('support.reply') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return public.admin_update_support_ticket_core(p_ticket_id, p_status, p_priority, p_expected_updated_at);
end;
$$;

revoke all on function public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)
  from public, anon;
grant execute on function public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz)
  to authenticated;

alter function public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)
  rename to admin_reply_to_support_ticket_core;
revoke all on function public.admin_reply_to_support_ticket_core(uuid, text, boolean, uuid, timestamptz, boolean)
  from public, anon, authenticated;

create or replace function public.admin_reply_to_support_ticket(
  p_ticket_id uuid,
  p_message text,
  p_is_internal boolean,
  p_client_submission_id uuid,
  p_expected_updated_at timestamptz,
  p_reopen_if_closed boolean default false
)
returns public.support_ticket_replies
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_has_permission(
    case when coalesce(p_is_internal, false) then 'support.notes' else 'support.reply' end
  ) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return public.admin_reply_to_support_ticket_core(
    p_ticket_id, p_message, p_is_internal, p_client_submission_id, p_expected_updated_at, p_reopen_if_closed
  );
end;
$$;

revoke all on function public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)
  from public, anon;
grant execute on function public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean)
  to authenticated;

-- Contact fields support staff need for students who opened tickets. Phone is
-- returned only to students.view holders; avatar, role and timestamps never.
create or replace function public.admin_support_students(p_student_ids uuid[])
returns table (
  id uuid,
  full_name text,
  phone text,
  country_code text,
  candidate_type public.candidate_type,
  school_name text,
  is_active boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_phone boolean := public.admin_has_permission('students.view');
begin
  if not public.admin_has_permission('support.view') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_student_ids is null or cardinality(p_student_ids) = 0 then
    return;
  end if;

  if cardinality(p_student_ids) > 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  return query
    select p.id, p.full_name, case when v_phone then p.phone end,
      p.country_code, p.candidate_type, p.school_name, p.is_active
    from public.profiles p
    where p.id = any(p_student_ids)
      and p.role = 'student'
      and exists (select 1 from public.support_tickets t where t.student_id = p.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Current access (read by the app on every protected request)
-- ---------------------------------------------------------------------------

create or replace function public.admin_current_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.admin_memberships%rowtype;
  v_team_name text;
  v_manager_name text;
begin
  if v_uid is null then
    return jsonb_build_object('configured', false);
  end if;

  select * into v_member from public.admin_memberships where user_id = v_uid;
  if not found then
    return jsonb_build_object('configured', false);
  end if;

  select name into v_team_name from public.admin_teams where id = v_member.team_id;
  select full_name into v_manager_name from public.profiles where id = v_member.manager_id;

  return jsonb_build_object(
    'configured', true,
    'level', v_member.level,
    'status', case
      when v_member.status = 'active' and not public.admin_membership_is_live(v_uid) then 'suspended'
      else v_member.status::text
    end,
    'teamId', v_member.team_id,
    'teamName', v_team_name,
    'managerName', v_manager_name,
    'permissions', to_jsonb(public.admin_effective_permissions(v_uid)),
    'delegable', to_jsonb(public.admin_effective_delegable(v_uid))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard: aggregates only, each block gated by its own permission
-- ---------------------------------------------------------------------------

create or replace function public.admin_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if public.admin_has_permission('students.view') then
    v_out := v_out || jsonb_build_object(
      'registeredStudents',
      (select count(*) from public.profiles where role = 'student')
    );
  end if;

  if public.admin_has_permission('payments.view') then
    v_out := v_out || jsonb_build_object(
      'activePaidSubscriptions',
      (select count(*) from public.subscriptions
        where status = 'active' and source = 'payment'
          and starts_at <= now() and expires_at > now()),
      'activeTrials',
      (select count(*) from public.subscriptions
        where status = 'trial' and starts_at <= now() and expires_at > now())
    );
  end if;

  if public.admin_has_permission('content.view') then
    v_out := v_out || jsonb_build_object(
      'publishedQuestions',
      (select count(*) from public.questions where status = 'published'),
      'draftQuestions',
      (select count(*) from public.questions where status = 'draft'),
      'contentBySubject',
      coalesce((
        select jsonb_agg(row_to_json(s) order by s.published desc, s.name)
        from (
          select sub.id, sub.name, sub.slug,
            (select count(*) from public.questions q
              where q.subject_id = sub.id and q.status = 'published') as published,
            (select count(*) from public.questions q
              where q.subject_id = sub.id and q.status = 'draft') as drafts
          from public.subjects sub
          where sub.is_active
          order by published desc, sub.name
          limit 6
        ) s
      ), '[]'::jsonb)
    );
  end if;

  if public.admin_has_permission('support.view') then
    v_out := v_out || jsonb_build_object(
      'awaitingStaffReply',
      (select count(*) from public.support_tickets t
        where t.status in ('open', 'in_progress')
          and not exists (
            select 1 from public.support_ticket_replies r
            where r.ticket_id = t.id
              and r.is_admin_reply = true
              and r.is_internal = false
              and r.created_at >= coalesce((
                select max(s.created_at) from public.support_ticket_replies s
                where s.ticket_id = t.id and s.is_admin_reply = false
              ), t.created_at)
          )),
      'needsAttention',
      coalesce((
        select jsonb_agg(row_to_json(n))
        from (
          select t.id, t.reference, t.subject, t.category, t.status, t.priority,
            coalesce((
              select max(s.created_at) from public.support_ticket_replies s
              where s.ticket_id = t.id and s.is_admin_reply = false
            ), t.created_at) as waiting_since
          from public.support_tickets t
          where t.status in ('open', 'in_progress')
            and not exists (
              select 1 from public.support_ticket_replies r
              where r.ticket_id = t.id
                and r.is_admin_reply = true
                and r.is_internal = false
                and r.created_at >= coalesce((
                  select max(s.created_at) from public.support_ticket_replies s
                  where s.ticket_id = t.id and s.is_admin_reply = false
                ), t.created_at)
            )
          order by waiting_since asc
          limit 5
        ) n
      ), '[]'::jsonb)
    );
  end if;

  if public.admin_has_permission('audit.view') then
    v_out := v_out || jsonb_build_object(
      'recentActivity',
      coalesce((
        select jsonb_agg(row_to_json(a))
        from (
          select l.id, l.action, l.entity_type, l.created_at, p.full_name as actor_name
          from public.admin_audit_logs l
          left join public.profiles p on p.id = l.admin_id
          where public.admin_can_view_audit(l.admin_id, l.entity_type, l.entity_id)
          order by l.created_at desc
          limit 6
        ) a
      ), '[]'::jsonb)
    );
  end if;

  return v_out;
end;
$$;

-- Scoped audit history page (bounded, newest first).
create or replace function public.admin_list_audit(p_limit integer default 50, p_before timestamptz default null)
returns table (
  id uuid,
  action text,
  entity_type text,
  entity_id uuid,
  metadata jsonb,
  created_at timestamptz,
  actor_id uuid,
  actor_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.admin_has_permission('audit.view') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return query
    select l.id, l.action, l.entity_type, l.entity_id, l.metadata, l.created_at, l.admin_id, p.full_name
    from public.admin_audit_logs l
    left join public.profiles p on p.id = l.admin_id
    where (p_before is null or l.created_at < p_before)
      and public.admin_can_view_audit(l.admin_id, l.entity_type, l.entity_id)
    order by l.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

-- ---------------------------------------------------------------------------
-- Team directory and teams
-- ---------------------------------------------------------------------------

create or replace function public.admin_caller_can_manage()
returns public.admin_level
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_level public.admin_level;
begin
  if public.is_super_admin() then
    return 'super_admin';
  end if;

  select m.level into v_level from public.admin_memberships m where m.user_id = auth.uid();
  if v_level = 'client_admin' and public.admin_has_permission('team.manage') then
    return 'client_admin';
  end if;

  return null;
end;
$$;

create or replace function public.admin_team_directory()
returns table (
  user_id uuid,
  full_name text,
  email text,
  level public.admin_level,
  team_id uuid,
  team_name text,
  manager_id uuid,
  manager_name text,
  status public.admin_member_status,
  permissions text[],
  delegable text[],
  effective_permissions text[],
  updated_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level := public.admin_caller_can_manage();
begin
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return query
    select m.user_id, p.full_name, u.email::text, m.level, m.team_id, t.name, m.manager_id, mp.full_name,
      m.status, public.admin_sorted_permissions(m.permissions), public.admin_sorted_permissions(m.delegable),
      public.admin_effective_permissions(m.user_id), m.updated_at, m.created_at
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    left join auth.users u on u.id = m.user_id
    left join public.admin_teams t on t.id = m.team_id
    left join public.profiles mp on mp.id = m.manager_id
    where v_scope = 'super_admin'
       or m.user_id = v_uid
       or (m.level = 'sub_admin' and m.manager_id = v_uid)
    order by
      case m.level when 'super_admin' then 0 when 'client_admin' then 1 else 2 end,
      t.name nulls first,
      p.full_name
    limit 500;
end;
$$;

create or replace function public.admin_list_invitations()
returns table (
  id uuid,
  email text,
  full_name text,
  level public.admin_level,
  team_id uuid,
  team_name text,
  manager_id uuid,
  manager_name text,
  permissions text[],
  created_at timestamptz,
  expires_at timestamptz,
  invited_by_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level := public.admin_caller_can_manage();
begin
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return query
    select i.id, i.email, i.full_name, i.level, i.team_id, t.name, i.manager_id, mp.full_name,
      public.admin_sorted_permissions(i.permissions), i.created_at, i.expires_at, ip.full_name
    from public.admin_invitations i
    left join public.admin_teams t on t.id = i.team_id
    left join public.profiles mp on mp.id = i.manager_id
    left join public.profiles ip on ip.id = i.invited_by
    where i.accepted_at is null
      and i.revoked_at is null
      and (v_scope = 'super_admin' or i.manager_id = v_uid)
    order by i.created_at desc
    limit 200;
end;
$$;

create or replace function public.admin_list_teams()
returns table (id uuid, name text, member_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level := public.admin_caller_can_manage();
begin
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return query
    select t.id, t.name, (select count(*) from public.admin_memberships m where m.team_id = t.id)
    from public.admin_teams t
    where v_scope = 'super_admin'
       or t.id = (select m.team_id from public.admin_memberships m where m.user_id = v_uid)
    order by t.name
    limit 200;
end;
$$;

create or replace function public.admin_create_team(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_super_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'invalid_team_name' using errcode = '22023';
  end if;

  begin
    insert into public.admin_teams (name, created_by) values (v_name, v_uid) returning id into v_id;
  exception when unique_violation then
    raise exception 'team_exists' using errcode = '23505';
  end;

  perform public.admin_write_audit(v_uid, 'create_admin_team', 'admin_teams', v_id,
    jsonb_build_object('name', v_name));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permission and status changes (atomic, delegation-checked)
-- ---------------------------------------------------------------------------

create or replace function public.admin_update_member_access(
  p_user_id uuid,
  p_permissions text[],
  p_delegable text[],
  p_expected_updated_at timestamptz
)
returns public.admin_memberships
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level;
  v_target public.admin_memberships%rowtype;
  v_before public.admin_memberships%rowtype;
  v_perms text[] := public.admin_sorted_permissions(p_permissions);
  v_deleg text[] := public.admin_sorted_permissions(coalesce(p_delegable, '{}'));
  v_ceiling text[];
  v_problem text;
  v_pruned integer := 0;
begin
  if v_uid is null or p_user_id is null or p_expected_updated_at is null or p_permissions is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_user_id = v_uid then
    raise exception 'cannot_modify_self' using errcode = '42501';
  end if;

  if cardinality(v_perms) <> cardinality(p_permissions)
     or cardinality(v_deleg) <> cardinality(coalesce(p_delegable, '{}')) then
    raise exception 'unknown_permission' using errcode = '22023';
  end if;

  if public.admin_caller_can_manage() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select * into v_target from public.admin_memberships where user_id = p_user_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Lock managers before subordinates so concurrent delegation changes serialise.
  if v_target.manager_id is not null then
    perform 1 from public.admin_memberships where user_id = v_target.manager_id for update;
  end if;
  select * into v_target from public.admin_memberships where user_id = p_user_id for update;
  v_before := v_target;

  v_scope := public.admin_caller_can_manage();
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_target.updated_at is distinct from p_expected_updated_at then
    raise exception 'concurrent_modification' using errcode = 'P0001';
  end if;

  if v_target.level = 'super_admin' then
    raise exception 'target_not_allowed' using errcode = '42501';
  end if;

  if v_scope = 'client_admin' then
    if v_target.level <> 'sub_admin' or v_target.manager_id is distinct from v_uid then
      raise exception 'target_not_allowed' using errcode = '42501';
    end if;
  end if;

  v_problem := public.admin_permissions_problem(v_perms, v_target.level);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;

  if v_target.level = 'sub_admin' then
    if cardinality(v_deleg) > 0 then
      raise exception 'permission_not_delegable' using errcode = '22023';
    end if;

    if v_target.manager_id is not null then
      v_ceiling := public.admin_effective_delegable(v_target.manager_id);
      if not (v_perms <@ v_ceiling) then
        raise exception 'exceeds_delegation' using errcode = '42501';
      end if;
    end if;

    if v_scope = 'client_admin' and not (v_perms <@ public.admin_effective_delegable(v_uid)) then
      raise exception 'exceeds_delegation' using errcode = '42501';
    end if;
  else
    if not (v_deleg <@ v_perms) then
      raise exception 'delegable_not_granted' using errcode = '22023';
    end if;
    if exists (
      select 1 from unnest(v_deleg) k
      join public.admin_permission_registry r on r.key = k
      where not r.delegable
    ) then
      raise exception 'permission_not_delegable' using errcode = '22023';
    end if;
  end if;

  update public.admin_memberships
    set permissions = v_perms,
        delegable = case when v_target.level = 'client_admin' then v_deleg else '{}' end
    where user_id = p_user_id
    returning * into v_target;

  -- A client admin's reduced ceiling immediately trims their sub admins too.
  if v_target.level = 'client_admin' then
    with trimmed as (
      update public.admin_memberships s
        set permissions = public.admin_prune_permissions(
          array(select k from unnest(s.permissions) k where k = any(v_target.delegable))
        )
        where s.manager_id = p_user_id
          and not (s.permissions <@ v_target.delegable)
        returning s.user_id
    )
    select count(*) into v_pruned from trimmed;
  end if;

  perform public.admin_write_audit(v_uid, 'update_admin_permissions', 'admin_memberships', p_user_id,
    jsonb_build_object(
      'before', jsonb_build_object('permissions', v_before.permissions, 'delegable', v_before.delegable),
      'after', jsonb_build_object('permissions', v_target.permissions, 'delegable', v_target.delegable),
      'subordinates_trimmed', v_pruned
    ));

  return v_target;
end;
$$;

create or replace function public.admin_set_member_status(
  p_user_id uuid,
  p_status public.admin_member_status,
  p_expected_updated_at timestamptz
)
returns public.admin_memberships
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level;
  v_target public.admin_memberships%rowtype;
  v_before public.admin_member_status;
  v_other_supers integer;
begin
  if v_uid is null or p_user_id is null or p_status is null or p_expected_updated_at is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_user_id = v_uid then
    raise exception 'cannot_modify_self' using errcode = '42501';
  end if;

  if public.admin_caller_can_manage() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select * into v_target from public.admin_memberships where user_id = p_user_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_target.level = 'super_admin' then
    -- Serialise every change that could remove the last active super admin.
    perform 1 from public.admin_memberships
      where level = 'super_admin' and status = 'active'
      order by user_id
      for update;
  elsif v_target.manager_id is not null then
    perform 1 from public.admin_memberships where user_id = v_target.manager_id for update;
  end if;

  select * into v_target from public.admin_memberships where user_id = p_user_id for update;
  v_before := v_target.status;

  v_scope := public.admin_caller_can_manage();
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_target.updated_at is distinct from p_expected_updated_at then
    raise exception 'concurrent_modification' using errcode = 'P0001';
  end if;

  if v_scope = 'client_admin'
     and (v_target.level <> 'sub_admin' or v_target.manager_id is distinct from v_uid) then
    raise exception 'target_not_allowed' using errcode = '42501';
  end if;

  if v_before = p_status then
    return v_target;
  end if;

  if v_target.level = 'super_admin' and p_status = 'suspended' then
    select count(*) into v_other_supers
      from public.admin_memberships m
      join public.profiles p on p.id = m.user_id
      where m.level = 'super_admin' and m.status = 'active'
        and m.user_id <> p_user_id and p.role = 'admin' and p.is_active;
    if v_other_supers = 0 then
      raise exception 'last_super_admin' using errcode = '42501';
    end if;
  end if;

  update public.admin_memberships
    set status = p_status,
        suspended_at = case when p_status = 'suspended' then now() else null end,
        suspended_by = case when p_status = 'suspended' then v_uid else null end
    where user_id = p_user_id
    returning * into v_target;

  perform public.admin_write_audit(v_uid,
    case when p_status = 'suspended' then 'suspend_admin' else 'restore_admin' end,
    'admin_memberships', p_user_id,
    jsonb_build_object('before', v_before, 'after', p_status, 'level', v_target.level));

  return v_target;
end;
$$;

-- TabTech only. Resets explicit grants so a level change never carries old access.
create or replace function public.admin_change_member_level(
  p_user_id uuid,
  p_level public.admin_level,
  p_team_id uuid,
  p_manager_id uuid,
  p_expected_updated_at timestamptz
)
returns public.admin_memberships
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_target public.admin_memberships%rowtype;
  v_before public.admin_memberships%rowtype;
  v_other_supers integer;
begin
  if v_uid is null or p_user_id is null or p_level is null or p_expected_updated_at is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_user_id = v_uid then
    raise exception 'cannot_modify_self' using errcode = '42501';
  end if;

  if not public.is_super_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  perform 1 from public.admin_memberships
    where level = 'super_admin' and status = 'active'
    order by user_id
    for update;

  select * into v_target from public.admin_memberships where user_id = p_user_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_before := v_target;

  if not public.is_super_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_target.updated_at is distinct from p_expected_updated_at then
    raise exception 'concurrent_modification' using errcode = 'P0001';
  end if;

  if p_level = 'super_admin' then
    raise exception 'use_bootstrap_for_super_admin' using errcode = '42501';
  end if;

  if v_target.level = 'super_admin' then
    select count(*) into v_other_supers
      from public.admin_memberships m
      join public.profiles p on p.id = m.user_id
      where m.level = 'super_admin' and m.status = 'active'
        and m.user_id <> p_user_id and p.role = 'admin' and p.is_active;
    if v_other_supers = 0 then
      raise exception 'last_super_admin' using errcode = '42501';
    end if;
  end if;

  if v_target.level = 'client_admin' and exists (
    select 1 from public.admin_memberships where manager_id = p_user_id
  ) then
    raise exception 'has_subordinates' using errcode = 'P0001';
  end if;

  if p_level = 'client_admin' and (p_team_id is null or p_manager_id is not null) then
    raise exception 'invalid_team' using errcode = '22023';
  end if;

  if p_level = 'sub_admin' and ((p_team_id is null) <> (p_manager_id is null)) then
    raise exception 'invalid_team' using errcode = '22023';
  end if;

  if p_team_id is not null and not exists (select 1 from public.admin_teams where id = p_team_id) then
    raise exception 'invalid_team' using errcode = '22023';
  end if;

  update public.admin_memberships
    set level = p_level,
        team_id = p_team_id,
        manager_id = p_manager_id,
        permissions = '{}',
        delegable = '{}'
    where user_id = p_user_id
    returning * into v_target;

  perform public.admin_write_audit(v_uid, 'change_admin_level', 'admin_memberships', p_user_id,
    jsonb_build_object(
      'before', jsonb_build_object('level', v_before.level, 'team_id', v_before.team_id,
        'manager_id', v_before.manager_id, 'permissions', v_before.permissions),
      'after', jsonb_build_object('level', v_target.level, 'team_id', v_target.team_id,
        'manager_id', v_target.manager_id, 'permissions', v_target.permissions)
    ));

  return v_target;
end;
$$;

-- ---------------------------------------------------------------------------
-- Invitations (token is generated by the server; only its SHA-256 is stored)
-- ---------------------------------------------------------------------------

create or replace function public.admin_create_invitation(
  p_email text,
  p_full_name text,
  p_level public.admin_level,
  p_team_id uuid,
  p_manager_id uuid,
  p_permissions text[],
  p_delegable text[],
  p_token_hash text,
  p_expires_in_hours integer default 72
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_perms text[] := public.admin_sorted_permissions(p_permissions);
  v_deleg text[] := public.admin_sorted_permissions(coalesce(p_delegable, '{}'));
  v_team uuid := p_team_id;
  v_manager uuid := p_manager_id;
  v_problem text;
  v_existing_role public.user_role;
  v_id uuid;
begin
  if v_uid is null or p_level is null or p_permissions is null or p_token_hash is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'invalid_email' using errcode = '22023';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  if cardinality(v_perms) <> cardinality(p_permissions)
     or cardinality(v_deleg) <> cardinality(coalesce(p_delegable, '{}')) then
    raise exception 'unknown_permission' using errcode = '22023';
  end if;

  if public.admin_caller_can_manage() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  -- Client admins lock their own row so a concurrent ceiling reduction is seen.
  perform 1 from public.admin_memberships where user_id = v_uid for update;

  v_scope := public.admin_caller_can_manage();
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_level not in ('client_admin', 'sub_admin') then
    raise exception 'level_not_allowed' using errcode = '42501';
  end if;

  if v_scope = 'client_admin' then
    if p_level <> 'sub_admin' then
      raise exception 'level_not_allowed' using errcode = '42501';
    end if;
    select team_id into v_team from public.admin_memberships where user_id = v_uid;
    if p_team_id is not null and p_team_id is distinct from v_team then
      raise exception 'team_not_allowed' using errcode = '42501';
    end if;
    v_manager := v_uid;
  end if;

  if p_level = 'client_admin' then
    v_manager := null;
    if v_team is null or not exists (select 1 from public.admin_teams where id = v_team) then
      raise exception 'invalid_team' using errcode = '22023';
    end if;
  else
    if (v_team is null) <> (v_manager is null) then
      raise exception 'invalid_team' using errcode = '22023';
    end if;
    if v_manager is not null and not exists (
      select 1 from public.admin_memberships m
      where m.user_id = v_manager and m.level = 'client_admin'
        and m.team_id = v_team and m.status = 'active'
    ) then
      raise exception 'invalid_manager' using errcode = '22023';
    end if;
  end if;

  v_problem := public.admin_permissions_problem(v_perms, p_level);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;

  if p_level = 'sub_admin' then
    if cardinality(v_deleg) > 0 then
      raise exception 'permission_not_delegable' using errcode = '22023';
    end if;
    if v_manager is not null and not (v_perms <@ public.admin_effective_delegable(v_manager)) then
      raise exception 'exceeds_delegation' using errcode = '42501';
    end if;
  else
    if not (v_deleg <@ v_perms) then
      raise exception 'delegable_not_granted' using errcode = '22023';
    end if;
    if exists (
      select 1 from unnest(v_deleg) k
      join public.admin_permission_registry r on r.key = k where not r.delegable
    ) then
      raise exception 'permission_not_delegable' using errcode = '22023';
    end if;
  end if;

  if p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- Never convert or overwrite an existing account.
  select p.role into v_existing_role
    from auth.users u
    left join public.profiles p on p.id = u.id
    where lower(u.email) = v_email
    limit 1;
  if found then
    if v_existing_role = 'student' then
      raise exception 'email_registered_student' using errcode = '23505';
    end if;
    raise exception 'email_registered' using errcode = '23505';
  end if;

  update public.admin_invitations
    set revoked_at = now(), revoked_reason = 'expired'
    where email = v_email and accepted_at is null and revoked_at is null and expires_at <= now();

  if exists (
    select 1 from public.admin_invitations
    where email = v_email and accepted_at is null and revoked_at is null
  ) then
    raise exception 'invitation_pending' using errcode = '23505';
  end if;

  insert into public.admin_invitations (
    email, full_name, level, team_id, manager_id, permissions, delegable, token_hash, invited_by, expires_at
  ) values (
    v_email, v_name, p_level, v_team, v_manager, v_perms,
    case when p_level = 'client_admin' then v_deleg else '{}' end,
    p_token_hash, v_uid,
    now() + make_interval(hours => least(greatest(coalesce(p_expires_in_hours, 72), 1), 168))
  )
  returning id into v_id;

  perform public.admin_write_audit(v_uid, 'create_admin_invitation', 'admin_invitations', v_id,
    jsonb_build_object('email', v_email, 'level', p_level, 'team_id', v_team,
      'manager_id', v_manager, 'permissions', v_perms,
      'delegable', case when p_level = 'client_admin' then v_deleg else '{}' end));

  return v_id;
end;
$$;

create or replace function public.admin_revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_scope public.admin_level := public.admin_caller_can_manage();
  v_inv public.admin_invitations%rowtype;
begin
  if v_scope is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select * into v_inv from public.admin_invitations where id = p_invitation_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_scope = 'client_admin' and v_inv.manager_id is distinct from v_uid then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_inv.accepted_at is not null then
    raise exception 'invitation_used' using errcode = 'P0001';
  end if;

  if v_inv.revoked_at is not null then
    return;
  end if;

  update public.admin_invitations
    set revoked_at = now(), revoked_by = v_uid, revoked_reason = 'revoked'
    where id = p_invitation_id;

  perform public.admin_write_audit(v_uid, 'revoke_admin_invitation', 'admin_invitations', p_invitation_id,
    jsonb_build_object('email', v_inv.email, 'level', v_inv.level));
end;
$$;

-- Service role only: shows invitation state to the acceptance page.
create or replace function public.admin_invitation_preview(p_token_hash text)
returns table (
  invitation_id uuid,
  state text,
  email text,
  full_name text,
  level public.admin_level,
  team_name text,
  expires_at timestamptz,
  accepted_by uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select i.id,
    case
      when i.accepted_at is not null then 'accepted'
      when i.revoked_at is not null then 'revoked'
      when i.expires_at <= now() then 'expired'
      else 'pending'
    end,
    i.email, i.full_name, i.level, t.name, i.expires_at, i.accepted_by
  from public.admin_invitations i
  left join public.admin_teams t on t.id = i.team_id
  where i.token_hash = p_token_hash;
$$;

-- Service role only. The auth account that acceptance created for this exact
-- invitation (app_metadata.admin_invitation_id is writable only server-side),
-- and whether it is still an untouched, unbound account that acceptance may
-- resume with or discard. Unrelated accounts with the same email never match.
create or replace function public.admin_invitation_account(p_token_hash text)
returns table (user_id uuid, recoverable boolean)
language sql
stable
security definer
set search_path = public
as $$
  select u.id,
    not exists (select 1 from public.admin_memberships m where m.user_id = u.id)
      and coalesce(p.role = 'student', false)
      and not exists (select 1 from public.subscriptions s where s.student_id = u.id)
      and not exists (select 1 from public.exam_attempts a where a.student_id = u.id)
      and not exists (select 1 from public.support_tickets t where t.student_id = u.id)
  from public.admin_invitations i
  join auth.users u
    on lower(u.email) = i.email
   and u.raw_app_meta_data ->> 'admin_invitation_id' = i.id::text
  left join public.profiles p on p.id = u.id
  where i.token_hash = p_token_hash
  limit 1;
$$;

-- Service role only: called right after the server creates the invitee's auth
-- account. Rechecks everything against current rows before granting access.
create or replace function public.admin_accept_invitation(p_token_hash text, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.admin_invitations%rowtype;
  v_user_email text;
  v_user_created timestamptz;
  v_user_invitation text;
  v_inviter public.admin_memberships%rowtype;
  v_inviter_ok boolean := false;
  v_perms text[];
  v_deleg text[];
begin
  if p_token_hash is null or p_user_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into v_inv from public.admin_invitations where token_hash = p_token_hash for update;
  if not found then
    raise exception 'invitation_not_found' using errcode = 'P0002';
  end if;
  if v_inv.accepted_at is not null then
    raise exception 'invitation_used' using errcode = 'P0001';
  end if;
  if v_inv.revoked_at is not null then
    raise exception 'invitation_revoked' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'invitation_expired' using errcode = 'P0001';
  end if;

  select lower(email), created_at, raw_app_meta_data ->> 'admin_invitation_id'
    into v_user_email, v_user_created, v_user_invitation
    from auth.users where id = p_user_id;
  if v_user_email is distinct from v_inv.email then
    raise exception 'email_mismatch' using errcode = '42501';
  end if;

  -- Only the account the acceptance flow created for this invitation may be
  -- elevated. A matching email alone (e.g. a later self-registration) is not enough.
  if v_user_invitation is distinct from v_inv.id::text
     or v_user_created < v_inv.created_at
     or exists (select 1 from public.admin_memberships where user_id = p_user_id)
     or exists (select 1 from public.subscriptions where student_id = p_user_id)
     or exists (select 1 from public.exam_attempts where student_id = p_user_id)
     or exists (select 1 from public.support_tickets where student_id = p_user_id) then
    raise exception 'account_not_eligible' using errcode = '42501';
  end if;

  if v_inv.manager_id is not null then
    perform 1 from public.admin_memberships where user_id = v_inv.manager_id for update;
  end if;

  select m.* into v_inviter
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = v_inv.invited_by and m.status = 'active' and p.role = 'admin' and p.is_active;

  if found then
    if v_inviter.level = 'super_admin' then
      v_inviter_ok := true;
    elsif v_inviter.level = 'client_admin'
      and v_inv.level = 'sub_admin'
      and v_inviter.team_id = v_inv.team_id
      and v_inv.manager_id = v_inviter.user_id
      and 'team.manage' = any(public.admin_effective_permissions(v_inviter.user_id)) then
      v_inviter_ok := true;
    end if;
  end if;

  if not v_inviter_ok then
    raise exception 'inviter_not_authorized' using errcode = '42501';
  end if;

  if v_inv.team_id is not null and not exists (select 1 from public.admin_teams where id = v_inv.team_id) then
    raise exception 'invalid_team' using errcode = '22023';
  end if;

  if v_inv.level = 'client_admin' then
    v_perms := public.admin_sorted_permissions(v_inv.permissions);
    v_deleg := public.admin_sorted_permissions(v_inv.delegable);
  else
    v_deleg := '{}';
    if v_inv.manager_id is not null then
      if not exists (
        select 1 from public.admin_memberships m
        where m.user_id = v_inv.manager_id and m.level = 'client_admin'
          and m.team_id = v_inv.team_id and m.status = 'active'
      ) then
        raise exception 'invalid_manager' using errcode = '22023';
      end if;
      v_perms := public.admin_prune_permissions(
        array(select k from unnest(v_inv.permissions) k
          where k = any(public.admin_effective_delegable(v_inv.manager_id)))
      );
    else
      v_perms := public.admin_prune_permissions(
        array(select k from unnest(v_inv.permissions) k where k <> 'team.manage')
      );
    end if;
  end if;

  update public.profiles
    set role = 'admin', full_name = v_inv.full_name, is_active = true
    where id = p_user_id;

  if not found then
    raise exception 'profile_missing' using errcode = 'P0002';
  end if;

  insert into public.admin_memberships (
    user_id, level, team_id, manager_id, status, permissions, delegable, created_by
  ) values (
    p_user_id, v_inv.level, v_inv.team_id, v_inv.manager_id, 'active', v_perms, v_deleg, v_inv.invited_by
  );

  update public.admin_invitations
    set accepted_at = now(), accepted_by = p_user_id
    where id = v_inv.id;

  perform public.admin_write_audit(p_user_id, 'accept_admin_invitation', 'admin_invitations', v_inv.id,
    jsonb_build_object('level', v_inv.level, 'team_id', v_inv.team_id, 'manager_id', v_inv.manager_id,
      'permissions', v_perms, 'invited_by', v_inv.invited_by,
      'permissions_reduced', not (v_inv.permissions <@ v_perms)));

  return p_user_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Controlled bootstrap (service role / SQL editor only, reviewed mapping)
-- ---------------------------------------------------------------------------

create or replace function public.admin_bootstrap_membership(
  p_user_id uuid,
  p_level public.admin_level,
  p_team_id uuid default null,
  p_manager_id uuid default null,
  p_permissions text[] default '{}',
  p_delegable text[] default '{}',
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_active boolean;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_user_id;
  if not found then
    raise exception 'profile_missing' using errcode = 'P0002';
  end if;
  if v_role <> 'admin' or not v_active then
    raise exception 'profile_not_active_admin' using errcode = '42501';
  end if;
  if exists (select 1 from public.admin_memberships where user_id = p_user_id) then
    raise exception 'membership_exists' using errcode = '23505';
  end if;

  insert into public.admin_memberships (user_id, level, team_id, manager_id, permissions, delegable)
  values (
    p_user_id, p_level, p_team_id, p_manager_id,
    public.admin_sorted_permissions(p_permissions),
    public.admin_sorted_permissions(p_delegable)
  );

  perform public.admin_write_audit(p_user_id, 'bootstrap_admin_membership', 'admin_memberships', p_user_id,
    jsonb_build_object('level', p_level, 'team_id', p_team_id, 'manager_id', p_manager_id,
      'permissions', p_permissions, 'delegable', p_delegable, 'note', left(coalesce(p_note, ''), 200)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_permission_keys()',
    'public.admin_permissions_problem(text[], public.admin_level)',
    'public.admin_prune_permissions(text[])',
    'public.admin_sorted_permissions(text[])',
    'public.admin_effective_permissions(uuid)',
    'public.admin_effective_delegable(uuid)',
    'public.admin_membership_is_live(uuid)',
    'public.admin_has_permission(text)',
    'public.is_super_admin()',
    'public.admin_can_edit_question(uuid)',
    'public.admin_can_view_audit(uuid, text, uuid)',
    'public.admin_write_audit(uuid, text, text, uuid, jsonb)',
    'public.admin_audit_logs_immutable()',
    'public.admin_memberships_validate()',
    'public.admin_current_access()',
    'public.admin_dashboard_summary()',
    'public.admin_list_audit(integer, timestamptz)',
    'public.admin_caller_can_manage()',
    'public.admin_team_directory()',
    'public.admin_list_invitations()',
    'public.admin_list_teams()',
    'public.admin_create_team(text)',
    'public.admin_update_member_access(uuid, text[], text[], timestamptz)',
    'public.admin_set_member_status(uuid, public.admin_member_status, timestamptz)',
    'public.admin_change_member_level(uuid, public.admin_level, uuid, uuid, timestamptz)',
    'public.admin_create_invitation(text, text, public.admin_level, uuid, uuid, text[], text[], text, integer)',
    'public.admin_revoke_invitation(uuid)',
    'public.admin_invitation_preview(text)',
    'public.admin_invitation_account(text)',
    'public.admin_accept_invitation(text, uuid)',
    'public.admin_support_students(uuid[])',
    'public.admin_bootstrap_membership(uuid, public.admin_level, uuid, uuid, text[], text[], text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end;
$$;

-- Used inside RLS policies and by the portal for the signed-in user only.
grant execute on function public.admin_has_permission(text) to authenticated;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.admin_can_edit_question(uuid) to authenticated;
grant execute on function public.admin_can_view_audit(uuid, text, uuid) to authenticated;
grant execute on function public.admin_current_access() to authenticated;
grant execute on function public.admin_dashboard_summary() to authenticated;
grant execute on function public.admin_list_audit(integer, timestamptz) to authenticated;
grant execute on function public.admin_team_directory() to authenticated;
grant execute on function public.admin_list_invitations() to authenticated;
grant execute on function public.admin_list_teams() to authenticated;
grant execute on function public.admin_create_team(text) to authenticated;
grant execute on function public.admin_update_member_access(uuid, text[], text[], timestamptz) to authenticated;
grant execute on function public.admin_set_member_status(uuid, public.admin_member_status, timestamptz) to authenticated;
grant execute on function public.admin_change_member_level(uuid, public.admin_level, uuid, uuid, timestamptz) to authenticated;
grant execute on function public.admin_create_invitation(text, text, public.admin_level, uuid, uuid, text[], text[], text, integer) to authenticated;
grant execute on function public.admin_revoke_invitation(uuid) to authenticated;

grant execute on function public.admin_support_students(uuid[]) to authenticated;

grant execute on function public.admin_invitation_preview(text) to service_role;
grant execute on function public.admin_invitation_account(text) to service_role;
grant execute on function public.admin_accept_invitation(text, uuid) to service_role;
grant execute on function public.admin_bootstrap_membership(uuid, public.admin_level, uuid, uuid, text[], text[], text) to service_role;

comment on table public.admin_memberships is
  'Admin level, team scope, status and explicit permissions. Written only through audited security-definer RPCs.';
comment on table public.admin_invitations is
  'Single-use, expiring, revocable admin invitations. Stores only the SHA-256 of the invitation token.';
comment on function public.admin_effective_permissions(uuid) is
  'Current effective permissions: super admins get the full registry; sub admins are intersected with their manager''s live delegation ceiling. Suspended or inactive accounts get none.';
comment on function public.admin_bootstrap_membership(uuid, public.admin_level, uuid, uuid, text[], text[], text) is
  'Service-role bootstrap for reviewed account mappings. Never runs automatically.';
-- <<<<< END VERBATIM 20260927140000_018_admin_team_permissions.sql

-- -----------------------------------------------------------------------------
-- Bootstrap: the selected existing TabTech admin becomes the first super admin
-- -----------------------------------------------------------------------------
select public.admin_bootstrap_membership(
  p_user_id => '38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid,
  p_level   => 'super_admin',
  p_note    => 'Initial TabTech super admin (tabtechsystems@gmail.com); selected by the project owner from preflight Q7 on 2026-09-27'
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
    where user_id = '38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid
      and level = 'super_admin' and status = 'active'
      and team_id is null and manager_id is null
      and permissions = '{}' and delegable = '{}'
  ) then
    raise exception 'verify: 38e7ed75-a6d3-4123-bc54-24d087bdd60d is not an active TabTech super admin membership';
  end if;

  if (select count(*) from public.admin_memberships) <> 1
     or (select count(*) from public.admin_memberships where level = 'super_admin' and status = 'active') <> 1 then
    raise exception 'verify: expected exactly one membership, the active super admin';
  end if;

  if not public.admin_membership_is_live('38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid) then
    raise exception 'verify: membership for 38e7ed75-a6d3-4123-bc54-24d087bdd60d is not live';
  end if;

  if (select count(*) from public.admin_audit_logs
      where action = 'bootstrap_admin_membership' and entity_id = '38e7ed75-a6d3-4123-bc54-24d087bdd60d'::uuid) <> 1 then
    raise exception 'verify: expected exactly one bootstrap audit row';
  end if;

  -- Evaluate access exactly as the app will for this account's session.
  perform set_config('request.jwt.claim.sub', '38e7ed75-a6d3-4123-bc54-24d087bdd60d', true);
  perform set_config('request.jwt.claims', '{"sub":"38e7ed75-a6d3-4123-bc54-24d087bdd60d","role":"authenticated"}', true);

  select count(*) into v_keys from public.admin_permission_registry;
  v_access := public.admin_current_access();

  if not (public.is_admin() and public.is_super_admin() and public.admin_has_permission('team.manage')
          and public.admin_has_permission('audit.view') and public.admin_has_permission('students.view')) then
    raise exception 'verify: 38e7ed75-a6d3-4123-bc54-24d087bdd60d does not resolve to full super admin access';
  end if;

  if coalesce((v_access ->> 'configured')::boolean, false) is not true
     or v_access ->> 'level' <> 'super_admin'
     or v_access ->> 'status' <> 'active'
     or jsonb_array_length(v_access -> 'permissions') <> v_keys then
    raise exception 'verify: admin_current_access() for 38e7ed75-a6d3-4123-bc54-24d087bdd60d returned %', v_access;
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- The broad legacy check is gone from every policy.
  if exists (select 1 from pg_policies
             where coalesce(qual, '') ~ 'is_admin\(' or coalesce(with_check, '') ~ 'is_admin\(') then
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
