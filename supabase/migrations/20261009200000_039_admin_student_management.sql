-- 039: Admin student management.
-- Adds students.manage, a filtered student directory, a record summary, and audited
-- profile edits, account status changes and guarded deletion. 035-038 are unchanged.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('students.manage', '{students.view}', true, 22)
on conflict (key) do update
set requires = excluded.requires,
    delegable = excluded.delegable,
    sort_order = excluded.sort_order;

-- Signed-in callers still cannot change role, and cannot change is_active unless all
-- of these hold: admin_set_student_active raised its transaction-local flag, the caller
-- currently holds students.manage, and the row is (and stays) a student profile.
-- The flag alone grants nothing: any session can set a custom GUC, so authority is
-- re-checked here from the caller's live membership.
create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'Profile role cannot be changed from the client';
  end if;

  if new.is_active is distinct from old.is_active then
    if coalesce(current_setting('eps.admin_student_status', true), '') <> 'on'
       or old.role <> 'student'
       or old.id = auth.uid()
       or not public.admin_has_permission('students.manage') then
      raise exception 'Account status cannot be changed from the client';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.protect_profile_privileges() from public;

create or replace function public.admin_students_directory_filtered(
  p_search text default null,
  p_access text default 'all',
  p_candidate text default null,
  p_country text default null,
  p_status text default 'all',
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := lower(trim(coalesce(p_search, '')));
  v_access text := coalesce(nullif(trim(coalesce(p_access, '')), ''), 'all');
  v_status text := coalesce(nullif(trim(coalesce(p_status, '')), ''), 'all');
  v_candidate text := nullif(trim(coalesce(p_candidate, '')), '');
  v_country text := nullif(upper(trim(coalesce(p_country, ''))), '');
  v_now timestamptz := now();
  v_total integer;
  v_items jsonb;
  v_countries jsonb;
begin
  if not public.admin_has_permission('students.view') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200
     or p_offset is null or p_offset < 0 or p_offset > 1000000
     or char_length(v_search) > 120
     or v_access not in ('all', 'active', 'none')
     or v_status not in ('all', 'active', 'inactive')
     or (v_candidate is not null and v_candidate <> all (enum_range(null::public.candidate_type)::text[]))
     or (v_country is not null and v_country !~ '^[A-Z]{2}$') then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  with matched as (
    select p.id, p.full_name, u.email, p.country_code, p.candidate_type, p.avatar_path, p.is_active, p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'student'
      and (v_search = '' or lower(p.full_name) like '%' || v_search || '%' or lower(coalesce(u.email, '')) like '%' || v_search || '%')
      and (v_status = 'all' or p.is_active = (v_status = 'active'))
      and (v_candidate is null or p.candidate_type::text = v_candidate)
      and (v_country is null or p.country_code = v_country)
      and (
        v_access = 'all'
        or exists (
          select 1 from public.subscriptions s
          where s.student_id = p.id
            and s.status in ('trial', 'active')
            and s.starts_at <= v_now
            and s.expires_at > v_now
        ) = (v_access = 'active')
      )
  ),
  -- id breaks created_at ties so pages never overlap or skip rows.
  page as (
    select * from matched order by created_at desc, id desc limit p_limit offset p_offset
  )
  select
    (select count(*)::int from matched),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pg.id,
        'fullName', pg.full_name,
        'email', pg.email,
        'countryCode', pg.country_code,
        'candidateType', pg.candidate_type,
        'avatarPath', pg.avatar_path,
        'isActive', pg.is_active,
        'createdAt', pg.created_at,
        'access', public.admin_student_access_snapshot(pg.id)
      ) order by pg.created_at desc, pg.id desc)
      from page pg
    ), '[]'::jsonb)
  into v_total, v_items;

  select coalesce(jsonb_agg(code order by code), '[]'::jsonb)
  into v_countries
  from (select distinct country_code as code from public.profiles where role = 'student') codes;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', p_limit,
    'offset', p_offset,
    'countries', v_countries,
    'candidateTypes', to_jsonb(enum_range(null::public.candidate_type)::text[])
  );
end;
$$;

revoke all on function public.admin_students_directory_filtered(text, text, text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_students_directory_filtered(text, text, text, text, text, integer, integer) to authenticated;

-- Record summary for the admin student page. Never returns auth secrets.
create or replace function public.admin_student_record(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_learning jsonb;
  v_super boolean := public.is_super_admin();
  v_blockers jsonb := null;
begin
  if not public.admin_has_permission('students.view') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;

  select p.phone, p.avatar_path, p.updated_at, u.last_sign_in_at, u.email_confirmed_at
  into v_row
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = p_student_id and p.role = 'student';
  if not found then
    raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'total', count(*),
    'inProgress', count(*) filter (where a.status = 'in_progress'),
    'completed', count(*) filter (where a.status in ('submitted', 'auto_submitted')),
    'learn', count(*) filter (where coalesce(a.learning_mode, 'learn') not in ('past_paper', 'mock')),
    'pastPaper', count(*) filter (where a.learning_mode = 'past_paper'),
    'mock', count(*) filter (where a.learning_mode = 'mock')
  )
  into v_learning
  from public.exam_attempts a
  where a.student_id = p_student_id;

  if v_super then
    v_blockers := jsonb_build_object(
      'attempts', (select count(*) from public.exam_attempts where student_id = p_student_id),
      'subscriptions', (select count(*) from public.subscriptions where student_id = p_student_id),
      'payments', (select count(*) from public.payments where student_id = p_student_id),
      'supportTickets', (select count(*) from public.support_tickets where student_id = p_student_id),
      'supportReplies', (select count(*) from public.support_ticket_replies where author_id = p_student_id),
      'aiUsage', (select count(*) from public.ai_usage_logs where student_id = p_student_id),
      'accessChanges', (select count(*) from public.admin_access_change_requests where student_id = p_student_id)
    );
  end if;

  return jsonb_build_object(
    'phone', v_row.phone,
    'avatarPath', v_row.avatar_path,
    'updatedAt', v_row.updated_at,
    'lastSignInAt', v_row.last_sign_in_at,
    'emailConfirmedAt', v_row.email_confirmed_at,
    'learning', v_learning,
    'canEdit', public.admin_has_permission('students.manage'),
    'canDelete', v_super,
    'deletionBlockers', v_blockers
  );
end;
$$;

revoke all on function public.admin_student_record(uuid) from public, anon;
grant execute on function public.admin_student_record(uuid) to authenticated;

-- Updates only the student-owned profile fields. Email, role, status and avatar are untouched.
create or replace function public.admin_update_student_profile(
  p_student_id uuid,
  p_full_name text,
  p_phone text,
  p_country_code text,
  p_candidate_type text,
  p_school_name text,
  p_keep_phone boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_name text := trim(coalesce(p_full_name, ''));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_country text := upper(trim(coalesce(p_country_code, '')));
  v_candidate_text text := trim(coalesce(p_candidate_type, ''));
  v_candidate public.candidate_type;
  v_school text := nullif(trim(coalesce(p_school_name, '')), '');
  v_before record;
  v_changed text[] := '{}';
  v_before_json jsonb := '{}'::jsonb;
  v_after_json jsonb := '{}'::jsonb;
begin
  if not public.admin_has_permission('students.manage') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 80
     or v_country !~ '^[A-Z]{2}$'
     or (not coalesce(p_keep_phone, false) and v_phone is not null and v_phone !~ '^\+[0-9]{8,15}$')
     or v_candidate_text <> all (enum_range(null::public.candidate_type)::text[])
     or char_length(coalesce(v_school, '')) > 200 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;
  v_candidate := v_candidate_text::public.candidate_type;
  if v_candidate = 'private' then
    v_school := null;
  elsif v_school is null then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  select id, full_name, phone, country_code, candidate_type, school_name
  into v_before
  from public.profiles
  where id = p_student_id and role = 'student'
  for update;
  if not found then
    raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Legacy phone formats stay untouched unless the admin replaces the number.
  if coalesce(p_keep_phone, false) then
    v_phone := v_before.phone;
  end if;

  if v_before.full_name is distinct from v_name then
    v_changed := array_append(v_changed, 'fullName');
    v_before_json := v_before_json || jsonb_build_object('fullName', v_before.full_name);
    v_after_json := v_after_json || jsonb_build_object('fullName', v_name);
  end if;
  if v_before.phone is distinct from v_phone then
    v_changed := array_append(v_changed, 'phone');
  end if;
  if v_before.country_code is distinct from v_country then
    v_changed := array_append(v_changed, 'countryCode');
    v_before_json := v_before_json || jsonb_build_object('countryCode', v_before.country_code);
    v_after_json := v_after_json || jsonb_build_object('countryCode', v_country);
  end if;
  if v_before.candidate_type is distinct from v_candidate then
    v_changed := array_append(v_changed, 'candidateType');
    v_before_json := v_before_json || jsonb_build_object('candidateType', v_before.candidate_type);
    v_after_json := v_after_json || jsonb_build_object('candidateType', v_candidate);
  end if;
  if v_before.school_name is distinct from v_school then
    v_changed := array_append(v_changed, 'schoolName');
    v_before_json := v_before_json || jsonb_build_object('schoolName', v_before.school_name);
    v_after_json := v_after_json || jsonb_build_object('schoolName', v_school);
  end if;

  if cardinality(v_changed) = 0 then
    return jsonb_build_object('ok', true, 'changed', '[]'::jsonb);
  end if;

  update public.profiles
  set full_name = v_name,
      phone = v_phone,
      country_code = v_country,
      candidate_type = v_candidate,
      school_name = v_school
  where id = p_student_id;

  -- Phone values are personal data; the audit records that it changed, not the numbers.
  perform public.admin_write_audit(v_actor, 'student.profile.update', 'profiles', p_student_id,
    jsonb_build_object('studentId', p_student_id, 'changed', to_jsonb(v_changed), 'before', v_before_json, 'after', v_after_json));

  return jsonb_build_object('ok', true, 'changed', to_jsonb(v_changed));
end;
$$;

revoke all on function public.admin_update_student_profile(uuid, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_update_student_profile(uuid, text, text, text, text, text, boolean) to authenticated;

create or replace function public.admin_set_student_active(p_student_id uuid, p_active boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := trim(coalesce(p_reason, ''));
  v_current boolean;
begin
  if not public.admin_has_permission('students.manage') then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if p_active is null or char_length(v_reason) not between 5 and 500 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  select is_active into v_current
  from public.profiles
  where id = p_student_id and role = 'student'
  for update;
  if not found then
    raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_current = p_active then
    return jsonb_build_object('ok', true, 'changed', false, 'isActive', v_current);
  end if;

  perform set_config('eps.admin_student_status', 'on', true);
  update public.profiles set is_active = p_active where id = p_student_id;
  perform set_config('eps.admin_student_status', 'off', true);

  perform public.admin_write_audit(v_actor,
    case when p_active then 'student.account.reactivate' else 'student.account.deactivate' end,
    'profiles', p_student_id,
    jsonb_build_object('studentId', p_student_id, 'reason', v_reason, 'before', v_current, 'after', p_active));

  return jsonb_build_object('ok', true, 'changed', true, 'isActive', p_active);
end;
$$;

revoke all on function public.admin_set_student_active(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_student_active(uuid, boolean, text) to authenticated;

-- Hard deletion is limited to super admins, inactive accounts and accounts without
-- any learning, access, payment, AI or support history. Those rows reference the
-- student with ON DELETE RESTRICT and are never removed to make deletion succeed.
-- The audit row and the auth user removal commit or roll back together.
create or replace function public.admin_delete_student(p_student_id uuid, p_confirm_email text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := trim(coalesce(p_reason, ''));
  v_row record;
  v_history bigint;
begin
  if not public.is_super_admin() then
    raise exception 'ADMIN_FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 5 and 500 then
    raise exception 'ADMIN_BAD_REQUEST' using errcode = '22023';
  end if;

  select p.id, p.full_name, p.is_active, p.avatar_path, p.country_code, p.created_at, u.email
  into v_row
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = p_student_id and p.role = 'student'
  for update of p;
  if not found then
    raise exception 'ADMIN_STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.is_active then
    raise exception 'STUDENT_DELETE_ACTIVE' using errcode = 'P0001';
  end if;
  if v_row.email is null or lower(trim(coalesce(p_confirm_email, ''))) <> lower(v_row.email) then
    raise exception 'STUDENT_DELETE_CONFIRMATION' using errcode = '22023';
  end if;

  select
    (select count(*) from public.exam_attempts where student_id = p_student_id)
    + (select count(*) from public.subscriptions where student_id = p_student_id)
    + (select count(*) from public.payments where student_id = p_student_id)
    + (select count(*) from public.support_tickets where student_id = p_student_id)
    + (select count(*) from public.support_ticket_replies where author_id = p_student_id)
    + (select count(*) from public.ai_usage_logs where student_id = p_student_id)
    + (select count(*) from public.admin_access_change_requests where student_id = p_student_id)
  into v_history;
  if v_history > 0 then
    raise exception 'STUDENT_DELETE_HAS_HISTORY' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(v_actor, 'student.account.delete', 'profiles', p_student_id,
    jsonb_build_object('studentId', p_student_id, 'fullName', v_row.full_name, 'email', v_row.email,
      'countryCode', v_row.country_code, 'joinedAt', v_row.created_at, 'reason', v_reason));

  delete from auth.users where id = p_student_id;

  return jsonb_build_object('ok', true, 'avatarPath', v_row.avatar_path);
end;
$$;

revoke all on function public.admin_delete_student(uuid, text, text) from public, anon;
grant execute on function public.admin_delete_student(uuid, text, text) to authenticated;

comment on function public.admin_update_student_profile(uuid, text, text, text, text, text, boolean) is
  'students.manage: audited edit of student-owned profile fields only.';
comment on function public.admin_set_student_active(uuid, boolean, text) is
  'students.manage: audited deactivate/reactivate. History is preserved.';
comment on function public.admin_delete_student(uuid, text, text) is
  'Super admin only: deletes an inactive student with no history after email confirmation; audited atomically.';
