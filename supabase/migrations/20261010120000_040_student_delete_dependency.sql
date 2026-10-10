-- 040: Durable two-phase student deletion through Auth Admin.
-- 039 is already applied and is intentionally unchanged.
--
-- Auth Admin deleteUser is an HTTP call and cannot share the prepare
-- transaction. A durable pending row therefore closes the interval between
-- prepare and that HTTP call. While pending, database triggers prevent the
-- student from being reactivated, promoted, or acquiring any of the history
-- and shared rows that make deletion ineligible.
--
-- Each attempt issues exactly one operation a durable Auth-call lease. A
-- definitive Auth refusal may cancel only that operation and attempt. Ambiguous
-- network outcomes stay pending for reconciliation because the HTTP request may
-- still complete. If Auth deletion succeeds but completion auditing fails, the
-- pending row survives Auth/profile deletion and finish can be retried safely.
--
-- Read-only dependency inspection for the SQL editor (not run by this file):
--
-- select n.nspname as schema_name, rel.relname as table_name, c.conname,
--   case c.confdeltype when 'a' then 'NO ACTION' when 'r' then 'RESTRICT'
--     when 'c' then 'CASCADE' when 'n' then 'SET NULL' when 'd' then 'SET DEFAULT' end as on_delete,
--   pg_get_constraintdef(c.oid) as definition
-- from pg_constraint c
-- join pg_class rel on rel.oid = c.conrelid
-- join pg_namespace n on n.oid = rel.relnamespace
-- where c.contype = 'f'
--   and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
-- order by 1, 2, 3;

create table public.admin_student_deletion_requests (
  student_id uuid primary key,
  status text not null check (status in ('pending', 'cancelled', 'completed')),
  confirm_email text not null,
  snapshot jsonb not null,
  attempt_no integer not null default 1 check (attempt_no > 0),
  operation_id uuid not null,
  auth_started_at timestamptz not null,
  prepared_by uuid not null references public.profiles(id) on delete restrict,
  prepared_at timestamptz not null default now(),
  cancelled_at timestamptz,
  completed_at timestamptz,
  last_failure jsonb,
  updated_at timestamptz not null default now(),
  check (
    (status = 'pending' and cancelled_at is null and completed_at is null)
    or (status = 'cancelled' and cancelled_at is not null and completed_at is null)
    or (status = 'completed' and completed_at is not null)
  )
);

comment on table public.admin_student_deletion_requests is
  'Durable coordinator and single-operation lease for SQL prepare -> Auth Admin deleteUser -> SQL finish. student_id deliberately has no FK so pending/completed state survives Auth/profile deletion.';

alter table public.admin_student_deletion_requests enable row level security;
revoke all on table public.admin_student_deletion_requests from public, anon, authenticated;

-- Generic guard for every known history/shared-record relation used by 039's
-- deletion eligibility checks. The guard takes a profile key-share lock before
-- it inspects the durable request. That order is important: BEFORE triggers run
-- before the statement's FK check, so relying on the FK lock alone would allow
-- a concurrent insert to miss an uncommitted pending request and then continue
-- after prepare commits. With this explicit lock, either the write commits first
-- and prepare sees it, or the write waits and then sees STUDENT_DELETE_PENDING.
create or replace function public.block_pending_student_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student_id uuid;
begin
  if tg_nargs <> 1 then
    raise exception 'STUDENT_DELETE_GUARD_CONFIG' using errcode = '55000';
  end if;
  v_student_id := nullif(to_jsonb(new) ->> tg_argv[0], '')::uuid;
  if v_student_id is not null then
    perform 1
    from public.profiles p
    where p.id = v_student_id
    for key share;
  end if;
  if v_student_id is not null and exists (
    select 1 from public.admin_student_deletion_requests r
    where r.student_id = v_student_id and r.status = 'pending'
  ) then
    raise exception 'STUDENT_DELETE_PENDING' using errcode = '55000';
  end if;
  return new;
end;
$$;

revoke all on function public.block_pending_student_write() from public, anon, authenticated;

create or replace function public.block_pending_profile_eligibility_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.admin_student_deletion_requests r
    where r.student_id = old.id and r.status = 'pending'
  ) and (
    (new.is_active is true and old.is_active is distinct from true)
    or new.role is distinct from old.role
  ) then
    raise exception 'STUDENT_DELETE_PENDING' using errcode = '55000';
  end if;
  return new;
end;
$$;

revoke all on function public.block_pending_profile_eligibility_change() from public, anon, authenticated;

drop trigger if exists profiles_block_pending_deletion on public.profiles;
create trigger profiles_block_pending_deletion
  before update of is_active, role on public.profiles
  for each row execute function public.block_pending_profile_eligibility_change();

drop trigger if exists exam_attempts_block_pending_deletion on public.exam_attempts;
create trigger exam_attempts_block_pending_deletion before insert or update of student_id on public.exam_attempts
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists attempt_answers_block_pending_deletion on public.attempt_answers;
create trigger attempt_answers_block_pending_deletion before insert or update of student_id on public.attempt_answers
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists subscriptions_block_pending_deletion on public.subscriptions;
create trigger subscriptions_block_pending_deletion before insert or update of student_id on public.subscriptions
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists payments_block_pending_deletion on public.payments;
create trigger payments_block_pending_deletion before insert or update of student_id on public.payments
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists support_tickets_block_pending_deletion on public.support_tickets;
create trigger support_tickets_block_pending_deletion before insert or update of student_id on public.support_tickets
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists support_replies_block_pending_deletion on public.support_ticket_replies;
create trigger support_replies_block_pending_deletion before insert or update of author_id on public.support_ticket_replies
  for each row execute function public.block_pending_student_write('author_id');
drop trigger if exists ai_usage_block_pending_deletion on public.ai_usage_logs;
create trigger ai_usage_block_pending_deletion before insert or update of student_id on public.ai_usage_logs
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists audit_logs_block_pending_deletion on public.admin_audit_logs;
create trigger audit_logs_block_pending_deletion before insert or update of admin_id on public.admin_audit_logs
  for each row execute function public.block_pending_student_write('admin_id');
drop trigger if exists access_student_block_pending_deletion on public.admin_access_change_requests;
create trigger access_student_block_pending_deletion before insert or update of student_id on public.admin_access_change_requests
  for each row execute function public.block_pending_student_write('student_id');
drop trigger if exists access_actor_block_pending_deletion on public.admin_access_change_requests;
create trigger access_actor_block_pending_deletion before insert or update of actor_id on public.admin_access_change_requests
  for each row execute function public.block_pending_student_write('actor_id');
drop trigger if exists import_batches_block_pending_deletion on public.import_batches;
create trigger import_batches_block_pending_deletion before insert or update of created_by on public.import_batches
  for each row execute function public.block_pending_student_write('created_by');
drop trigger if exists invitations_block_pending_deletion on public.admin_invitations;
create trigger invitations_block_pending_deletion before insert or update of invited_by on public.admin_invitations
  for each row execute function public.block_pending_student_write('invited_by');
drop trigger if exists memberships_block_pending_deletion on public.admin_memberships;
create trigger memberships_block_pending_deletion before insert or update of user_id on public.admin_memberships
  for each row execute function public.block_pending_student_write('user_id');

-- Keep the unsafe 039 entry point fail-closed for servers not yet using the
-- two-phase workflow.
create or replace function public.admin_delete_student(p_student_id uuid, p_confirm_email text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  raise exception 'STUDENT_DELETE_REQUIRES_AUTH_ADMIN' using errcode = 'P0001';
end;
$$;

create or replace function public.admin_prepare_student_deletion(
  p_student_id uuid,
  p_confirm_email text,
  p_reason text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := trim(coalesce(p_reason, ''));
  v_email text := lower(trim(coalesce(p_confirm_email, '')));
  v_row record;
  v_request public.admin_student_deletion_requests%rowtype;
  v_history bigint;
  v_shared text := '';
  v_snapshot jsonb;
  v_attempt integer := 1;
begin
  if not public.is_super_admin() then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 5 and 500 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_operation_id is null then raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023'; end if;

  perform set_config('lock_timeout', '3000ms', true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eps-student-delete:' || p_student_id::text, 42));

  select * into v_request from public.admin_student_deletion_requests where student_id = p_student_id for update;
  if found and v_request.status = 'completed' then
    if v_email = '' or v_email <> v_request.confirm_email then
      raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'ok', true,
      'phase', 'completed',
      'avatarPath', v_request.snapshot -> 'avatarPath',
      'attempt', v_request.attempt_no,
      'operationId', v_request.operation_id,
      'ownsAuth', false
    );
  end if;
  if found and v_request.status = 'pending' then
    if v_email = '' or v_email <> v_request.confirm_email then
      raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
    end if;
    -- A different request may take over completion only after Auth is gone.
    -- While Auth still exists, nobody receives a second deleteUser lease.
    if not exists (select 1 from auth.users where id = p_student_id) then
      update public.admin_student_deletion_requests
      set operation_id = p_operation_id, updated_at = now()
      where student_id = p_student_id;
      return jsonb_build_object(
        'ok', true, 'phase', 'finishing', 'ownsAuth', false,
        'avatarPath', v_request.snapshot -> 'avatarPath', 'attempt', v_request.attempt_no,
        'operationId', p_operation_id
      );
    end if;
    return jsonb_build_object(
      'ok', true, 'phase', 'pending', 'ownsAuth', false,
      'avatarPath', v_request.snapshot -> 'avatarPath', 'attempt', v_request.attempt_no,
      'operationId', v_request.operation_id
    );
  end if;
  if found then v_attempt := v_request.attempt_no + 1; end if;

  select p.id, p.full_name, p.is_active, p.avatar_path, p.country_code, p.created_at, u.email
  into v_row
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = p_student_id and p.role = 'student'
  for update of p;
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_row.is_active then raise exception 'STUDENT_DELETE_ACTIVE' using errcode = 'P0001'; end if;
  if v_row.email is null or v_email <> lower(v_row.email) then
    raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
  end if;

  select
    (select count(*) from public.exam_attempts where student_id = p_student_id)
    + (select count(*) from public.attempt_answers where student_id = p_student_id)
    + (select count(*) from public.subscriptions where student_id = p_student_id)
    + (select count(*) from public.payments where student_id = p_student_id)
    + (select count(*) from public.support_tickets where student_id = p_student_id)
    + (select count(*) from public.support_ticket_replies where author_id = p_student_id)
    + (select count(*) from public.ai_usage_logs where student_id = p_student_id)
    + (select count(*) from public.admin_access_change_requests where student_id = p_student_id)
  into v_history;
  if v_history > 0 then raise exception 'STUDENT_DELETE_HAS_HISTORY' using errcode = 'P0001'; end if;

  if exists (select 1 from public.import_batches where created_by = p_student_id) then v_shared := v_shared || 'import_batches '; end if;
  if exists (select 1 from public.admin_audit_logs where admin_id = p_student_id) then v_shared := v_shared || 'admin_audit_logs '; end if;
  if exists (select 1 from public.admin_invitations where invited_by = p_student_id) then v_shared := v_shared || 'admin_invitations '; end if;
  if exists (select 1 from public.admin_access_change_requests where actor_id = p_student_id) then v_shared := v_shared || 'access_actor '; end if;
  if exists (select 1 from public.admin_memberships where user_id = p_student_id) then v_shared := v_shared || 'admin_memberships '; end if;
  if v_shared <> '' then raise exception 'STUDENT_DELETE_BLOCKED %', btrim(v_shared) using errcode = 'P0001'; end if;

  v_snapshot := jsonb_build_object(
    'studentId', p_student_id, 'fullName', v_row.full_name, 'email', v_row.email,
    'countryCode', v_row.country_code, 'joinedAt', v_row.created_at,
    'avatarPath', v_row.avatar_path, 'reason', v_reason
  );

  insert into public.admin_student_deletion_requests(
    student_id, status, confirm_email, snapshot, attempt_no, operation_id, auth_started_at, prepared_by,
    prepared_at, cancelled_at, completed_at, last_failure, updated_at
  ) values (
    p_student_id, 'pending', lower(v_row.email), v_snapshot, v_attempt, p_operation_id, now(), v_actor,
    now(), null, null, null, now()
  )
  on conflict (student_id) do update set
    status = 'pending', confirm_email = excluded.confirm_email, snapshot = excluded.snapshot,
    attempt_no = excluded.attempt_no, operation_id = excluded.operation_id,
    auth_started_at = excluded.auth_started_at, prepared_by = excluded.prepared_by,
    prepared_at = excluded.prepared_at, cancelled_at = null, completed_at = null,
    last_failure = null, updated_at = excluded.updated_at;

  perform public.admin_write_audit(v_actor, 'student.account.delete.prepared', 'profiles', p_student_id,
    v_snapshot || jsonb_build_object('attempt', v_attempt, 'operationId', p_operation_id));

  return jsonb_build_object(
    'ok', true, 'phase', 'pending', 'ownsAuth', true,
    'avatarPath', v_row.avatar_path, 'attempt', v_attempt, 'operationId', p_operation_id
  );
end;
$$;

create or replace function public.admin_cancel_student_deletion(
  p_student_id uuid,
  p_confirm_email text,
  p_operation_id uuid,
  p_attempt_no integer,
  p_failure jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.admin_student_deletion_requests%rowtype;
begin
  if not public.is_super_admin() then raise exception 'ADMIN_FORBIDDEN' using errcode = '42501'; end if;
  if p_operation_id is null or p_attempt_no is null or p_attempt_no < 1
     or p_failure is null or pg_catalog.octet_length(p_failure::text) > 4000 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  perform set_config('lock_timeout', '3000ms', true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eps-student-delete:' || p_student_id::text, 42));
  select * into v_request from public.admin_student_deletion_requests where student_id = p_student_id for update;
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if lower(trim(coalesce(p_confirm_email, ''))) <> v_request.confirm_email then
    raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
  end if;
  if v_request.attempt_no <> p_attempt_no or v_request.operation_id <> p_operation_id then
    raise exception 'STUDENT_DELETE_STALE_OPERATION' using errcode = '55000';
  end if;
  if v_request.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'changed', false, 'phase', 'cancelled');
  end if;
  if v_request.status <> 'pending' then raise exception 'STUDENT_DELETE_NOT_PENDING' using errcode = '55000'; end if;
  if not exists (select 1 from auth.users where id = p_student_id) then
    raise exception 'STUDENT_DELETE_AUTH_GONE' using errcode = '55000';
  end if;

  update public.admin_student_deletion_requests
  set status = 'cancelled', cancelled_at = now(), last_failure = p_failure, updated_at = now()
  where student_id = p_student_id;

  perform public.admin_write_audit(v_actor, 'student.account.delete.cancelled', 'profiles', p_student_id,
    v_request.snapshot || jsonb_build_object(
      'attempt', v_request.attempt_no, 'operationId', p_operation_id, 'failure', p_failure
    ));
  return jsonb_build_object('ok', true, 'changed', true, 'phase', 'cancelled');
end;
$$;

create or replace function public.admin_mark_student_deletion_uncertain(
  p_student_id uuid,
  p_confirm_email text,
  p_operation_id uuid,
  p_attempt_no integer,
  p_failure jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.admin_student_deletion_requests%rowtype;
begin
  if not public.is_super_admin() then raise exception 'ADMIN_FORBIDDEN' using errcode = '42501'; end if;
  if p_operation_id is null or p_attempt_no is null or p_attempt_no < 1
     or p_failure is null or pg_catalog.octet_length(p_failure::text) > 4000 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  perform set_config('lock_timeout', '3000ms', true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eps-student-delete:' || p_student_id::text, 42));
  select * into v_request from public.admin_student_deletion_requests where student_id = p_student_id for update;
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if lower(trim(coalesce(p_confirm_email, ''))) <> v_request.confirm_email then
    raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
  end if;
  if v_request.attempt_no <> p_attempt_no or v_request.operation_id <> p_operation_id then
    raise exception 'STUDENT_DELETE_STALE_OPERATION' using errcode = '55000';
  end if;
  if v_request.status = 'completed' then
    return jsonb_build_object('ok', true, 'changed', false, 'phase', 'completed');
  end if;
  if v_request.status <> 'pending' then raise exception 'STUDENT_DELETE_NOT_PENDING' using errcode = '55000'; end if;
  if v_request.last_failure is not distinct from p_failure then
    return jsonb_build_object('ok', true, 'changed', false, 'phase', 'pending');
  end if;

  update public.admin_student_deletion_requests
  set last_failure = p_failure, updated_at = now()
  where student_id = p_student_id;
  perform public.admin_write_audit(v_actor, 'student.account.delete.uncertain', 'profiles', p_student_id,
    v_request.snapshot || jsonb_build_object(
      'attempt', v_request.attempt_no, 'operationId', p_operation_id, 'failure', p_failure
    ));
  return jsonb_build_object('ok', true, 'changed', true, 'phase', 'pending');
end;
$$;

create or replace function public.admin_finish_student_deletion(
  p_student_id uuid,
  p_confirm_email text,
  p_operation_id uuid,
  p_attempt_no integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_request public.admin_student_deletion_requests%rowtype;
begin
  if not public.is_super_admin() then raise exception 'ADMIN_FORBIDDEN' using errcode = '42501'; end if;
  if p_operation_id is null or p_attempt_no is null or p_attempt_no < 1 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  perform set_config('lock_timeout', '3000ms', true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eps-student-delete:' || p_student_id::text, 42));
  select * into v_request from public.admin_student_deletion_requests where student_id = p_student_id for update;
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if lower(trim(coalesce(p_confirm_email, ''))) <> v_request.confirm_email then
    raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
  end if;
  if v_request.attempt_no <> p_attempt_no or v_request.operation_id <> p_operation_id then
    raise exception 'STUDENT_DELETE_STALE_OPERATION' using errcode = '55000';
  end if;
  if v_request.status = 'completed' then
    return jsonb_build_object('ok', true, 'recorded', false, 'avatarPath', v_request.snapshot -> 'avatarPath');
  end if;
  if v_request.status <> 'pending' then raise exception 'STUDENT_DELETE_NOT_PENDING' using errcode = '55000'; end if;
  if exists (select 1 from auth.users where id = p_student_id) then
    raise exception 'STUDENT_DELETE_STILL_PRESENT' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(v_actor, 'student.account.delete', 'profiles', p_student_id,
    v_request.snapshot || jsonb_build_object(
      'attempt', v_request.attempt_no, 'operationId', p_operation_id, 'finishedAt', now()
    ));
  update public.admin_student_deletion_requests
  set status = 'completed', completed_at = now(), updated_at = now()
  where student_id = p_student_id;

  return jsonb_build_object('ok', true, 'recorded', true, 'avatarPath', v_request.snapshot -> 'avatarPath');
end;
$$;

revoke all on function public.admin_prepare_student_deletion(uuid, text, text, uuid) from public, anon;
grant execute on function public.admin_prepare_student_deletion(uuid, text, text, uuid) to authenticated;
revoke all on function public.admin_cancel_student_deletion(uuid, text, uuid, integer, jsonb) from public, anon;
grant execute on function public.admin_cancel_student_deletion(uuid, text, uuid, integer, jsonb) to authenticated;
revoke all on function public.admin_mark_student_deletion_uncertain(uuid, text, uuid, integer, jsonb) from public, anon;
grant execute on function public.admin_mark_student_deletion_uncertain(uuid, text, uuid, integer, jsonb) to authenticated;
revoke all on function public.admin_finish_student_deletion(uuid, text, uuid, integer) from public, anon;
grant execute on function public.admin_finish_student_deletion(uuid, text, uuid, integer) to authenticated;

comment on function public.admin_delete_student(uuid, text, text) is
  'Retired 039 entry point. Always fails closed; use prepare, Auth Admin deleteUser, then finish.';
comment on function public.admin_prepare_student_deletion(uuid, text, text, uuid) is
  'Super admin only. Issues one durable Auth deletion lease for a new attempt. Other operations cannot call Auth; after Auth is gone one may take over completion.';
comment on function public.admin_cancel_student_deletion(uuid, text, uuid, integer, jsonb) is
  'Super admin only. Releases pending state only for the exact operation and attempt after a definitive Auth refusal while Auth still exists.';
comment on function public.admin_mark_student_deletion_uncertain(uuid, text, uuid, integer, jsonb) is
  'Super admin only. Records an ambiguous Auth/network outcome without releasing pending protection; exact operation and attempt must match.';
comment on function public.admin_finish_student_deletion(uuid, text, uuid, integer) is
  'Super admin only. With a 3s lock timeout, records completion for the owning operation after Auth deletion. Pending state and audit insertion are retry-safe.';
