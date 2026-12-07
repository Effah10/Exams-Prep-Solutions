-- 035: Permission-scoped manual student access management.
-- 034 may already be installed and is intentionally not changed.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('subscriptions.manage', '{students.view}', true, 21)
on conflict (key) do update
set requires = excluded.requires,
    delegable = excluded.delegable,
    sort_order = excluded.sort_order;

create table public.admin_access_change_requests (
  request_id uuid primary key,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  student_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('assign', 'extend', 'revoke')),
  plan_id uuid references public.subscription_plans(id) on delete restrict,
  expires_at timestamptz,
  reason text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.admin_access_change_requests enable row level security;
revoke all on table public.admin_access_change_requests from public, anon, authenticated;

create or replace function public.admin_student_access_snapshot(p_student_id uuid)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'entitled', public.has_active_entitlement(p_student_id),
    'subscriptionId', s.id,
    'planId', s.plan_id,
    'planName', sp.name,
    'planSlug', sp.slug,
    'status', s.status,
    'source', s.source,
    'startsAt', s.starts_at,
    'expiresAt', s.expires_at,
    'cancelledAt', s.cancelled_at,
    'providerManaged', coalesce(s.source = 'payment', false),
    'manual', coalesce(s.source = 'admin', false)
  )
  from (select 1) seed
  left join lateral (
    select x.*
    from public.subscriptions x
    where x.student_id = p_student_id
    order by
      (x.status in ('trial','active') and x.starts_at <= clock_timestamp() and x.expires_at > clock_timestamp()) desc,
      x.created_at desc
    limit 1
  ) s on true
  left join public.subscription_plans sp on sp.id = s.plan_id;
$$;

revoke all on function public.admin_student_access_snapshot(uuid) from public, anon, authenticated;

create or replace function public.admin_students_directory(p_search text default null, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := lower(trim(coalesce(p_search, '')));
  v_items jsonb;
begin
  if not public.admin_has_permission('students.view') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', row.id,
    'fullName', row.full_name,
    'email', row.email,
    'countryCode', row.country_code,
    'isActive', row.is_active,
    'createdAt', row.created_at,
    'access', public.admin_student_access_snapshot(row.id)
  ) order by row.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select p.id, p.full_name, u.email, p.country_code, p.is_active, p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'student'
      and (v_search = '' or lower(p.full_name) like '%' || v_search || '%' or lower(coalesce(u.email,'')) like '%' || v_search || '%')
    order by p.created_at desc
    limit p_limit
  ) row;
  return v_items;
end;
$$;

revoke all on function public.admin_students_directory(text, integer) from public, anon;
grant execute on function public.admin_students_directory(text, integer) to authenticated;

create or replace function public.admin_student_access(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile record;
  v_history jsonb;
  v_plans jsonb;
begin
  if not public.admin_has_permission('students.view') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  select p.id, p.full_name, u.email, p.country_code, p.candidate_type, p.school_name, p.is_active, p.created_at
    into v_profile
  from public.profiles p join auth.users u on u.id = p.id
  where p.id = p_student_id and p.role = 'student';
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'planId', s.plan_id, 'planName', sp.name, 'planSlug', sp.slug,
    'status', s.status, 'source', s.source, 'startsAt', s.starts_at,
    'expiresAt', s.expires_at, 'cancelledAt', s.cancelled_at, 'createdAt', s.created_at
  ) order by s.created_at desc), '[]'::jsonb)
  into v_history
  from public.subscriptions s join public.subscription_plans sp on sp.id=s.plan_id
  where s.student_id=p_student_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'slug', slug, 'billingInterval', billing_interval,
    'currency', currency, 'price', price
  ) order by display_order), '[]'::jsonb)
  into v_plans from public.subscription_plans where is_active;

  return jsonb_build_object(
    'student', jsonb_build_object('id',v_profile.id,'fullName',v_profile.full_name,'email',v_profile.email,
      'countryCode',v_profile.country_code,'candidateType',v_profile.candidate_type,'schoolName',v_profile.school_name,
      'isActive',v_profile.is_active,'createdAt',v_profile.created_at),
    'access', public.admin_student_access_snapshot(p_student_id),
    'history', v_history,
    'plans', v_plans,
    'canManage', public.admin_has_permission('subscriptions.manage')
  );
end;
$$;

revoke all on function public.admin_student_access(uuid) from public, anon;
grant execute on function public.admin_student_access(uuid) to authenticated;

create or replace function public.admin_manage_student_access(
  p_student_id uuid,
  p_action text,
  p_plan_id uuid,
  p_expires_at timestamptz,
  p_reason text,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz;
  v_reason text := trim(coalesce(p_reason,''));
  v_existing public.admin_access_change_requests%rowtype;
  v_current public.subscriptions%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_subscription uuid;
begin
  if not public.admin_has_permission('subscriptions.manage') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_request_id is null or p_action not in ('assign','extend','revoke') or char_length(v_reason) not between 5 and 500 then
    raise exception 'ACCESS_BAD_REQUEST' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));

  select * into v_existing from public.admin_access_change_requests where request_id=p_request_id;
  if found then
    if v_existing.actor_id is distinct from v_actor or v_existing.student_id is distinct from p_student_id
       or v_existing.action is distinct from p_action or v_existing.plan_id is distinct from p_plan_id
       or v_existing.expires_at is distinct from p_expires_at or v_existing.reason is distinct from v_reason then
      raise exception 'ACCESS_REQUEST_REUSED' using errcode = 'P0001';
    end if;
    return v_existing.result;
  end if;

  perform 1 from public.profiles where id=p_student_id and role='student' and is_active for update;
  if not found then raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode='P0002'; end if;
  v_now := clock_timestamp();

  -- Close stale current markers without deleting or rewriting their history.
  update public.subscriptions set status='expired'
  where student_id=p_student_id and status in ('trial','active') and expires_at <= v_now;

  select * into v_current from public.subscriptions
  where student_id=p_student_id and status in ('trial','active')
  order by created_at desc limit 1 for update;
  v_before := public.admin_student_access_snapshot(p_student_id);

  if p_action in ('assign','extend') then
    if p_expires_at is null or p_expires_at <= v_now then raise exception 'ACCESS_EXPIRY_REQUIRED' using errcode='22023'; end if;
    select * into v_plan from public.subscription_plans where id=p_plan_id and is_active for share;
    if not found then raise exception 'ACCESS_PLAN_UNAVAILABLE' using errcode='P0002'; end if;
  end if;

  if v_current.id is not null and v_current.source = 'payment' then
    raise exception 'ACCESS_PROVIDER_MANAGED' using errcode='P0001';
  end if;

  if p_action='assign' then
    if v_current.id is not null then raise exception 'ACCESS_CURRENT_EXISTS' using errcode='P0001'; end if;
    insert into public.subscriptions(student_id,plan_id,status,source,starts_at,expires_at)
    values(p_student_id,p_plan_id,case when v_plan.billing_interval='trial' then 'trial'::public.subscription_status else 'active'::public.subscription_status end,
      'admin',v_now,p_expires_at) returning id into v_subscription;
  elsif p_action='extend' then
    if v_current.id is null or v_current.source <> 'admin' then raise exception 'ACCESS_MANUAL_NOT_FOUND' using errcode='P0001'; end if;
    if v_current.plan_id is distinct from p_plan_id then raise exception 'ACCESS_EXTEND_PLAN_MISMATCH' using errcode='P0001'; end if;
    if p_expires_at <= v_current.expires_at then raise exception 'ACCESS_EXTENSION_REQUIRED' using errcode='22023'; end if;
    update public.subscriptions set expires_at=p_expires_at where id=v_current.id returning id into v_subscription;
  else
    if v_current.id is null or v_current.source <> 'admin' then raise exception 'ACCESS_MANUAL_NOT_FOUND' using errcode='P0001'; end if;
    update public.subscriptions set status='cancelled',cancelled_at=v_now where id=v_current.id returning id into v_subscription;
  end if;

  v_after := public.admin_student_access_snapshot(p_student_id);
  perform public.admin_write_audit(v_actor,'student.access.'||p_action,'subscriptions',v_subscription,
    jsonb_build_object('studentId',p_student_id,'reason',v_reason,'before',v_before,'after',v_after,'requestId',p_request_id));

  insert into public.admin_access_change_requests(request_id,actor_id,student_id,action,plan_id,expires_at,reason,result)
  values(p_request_id,v_actor,p_student_id,p_action,p_plan_id,p_expires_at,v_reason,
    jsonb_build_object('ok',true,'action',p_action,'subscriptionId',v_subscription,'access',v_after));
  return jsonb_build_object('ok',true,'action',p_action,'subscriptionId',v_subscription,'access',v_after);
end;
$$;

revoke all on function public.admin_manage_student_access(uuid,text,uuid,timestamptz,text,uuid) from public, anon;
grant execute on function public.admin_manage_student_access(uuid,text,uuid,timestamptz,text,uuid) to authenticated;

comment on function public.admin_manage_student_access(uuid,text,uuid,timestamptz,text,uuid) is
  'Atomic, idempotent manual access assignment/extension/revocation. Provider-managed current access is never changed.';
