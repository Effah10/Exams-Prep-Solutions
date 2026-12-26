-- Examination organisation, confirmation lifecycle and multi-component sittings.
-- Does not rewrite published questions, historical attempts, answers or frozen layouts.
-- Does not merge papers from subject and year alone.

-- ---------------------------------------------------------------------------
-- 1. Instruction confirmation is idempotent
-- ---------------------------------------------------------------------------
create or replace function public.admin_confirm_import_paper_setup(
  p_paper_id uuid,
  p_instructions text,
  p_duration_minutes integer,
  p_expected_question_count integer,
  p_structure jsonb,
  p_replace boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_instructions text := nullif(btrim(coalesce(p_instructions, '')), '');
  v_issues text[];
  v_next_instructions text;
  v_next_duration integer;
  v_next_expected integer;
  v_next_structure jsonb;
  v_changed boolean;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_paper.status <> 'draft' then
    raise exception 'PAPER_NOT_DRAFT' using errcode = 'P0001';
  end if;
  if v_instructions is not null and char_length(v_instructions) > 4000 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_duration_minutes is not null and (p_duration_minutes < 1 or p_duration_minutes > 1440) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_expected_question_count is not null and (p_expected_question_count < 1 or p_expected_question_count > 500) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_structure is not null then
    v_issues := public.exam_structure_issues(p_structure);
    if v_issues is not null and cardinality(v_issues) > 0 then
      raise exception 'EXAM_STRUCTURE_INVALID' using errcode = 'P0001';
    end if;
  end if;

  v_next_instructions := case
    when v_instructions is null then v_paper.instructions
    when v_paper.instructions is null or btrim(v_paper.instructions) = '' or p_replace then v_instructions
    else v_paper.instructions
  end;
  v_next_duration := case
    when p_duration_minutes is null then v_paper.duration_minutes
    when v_paper.duration_minutes is null or p_replace then p_duration_minutes
    else v_paper.duration_minutes
  end;
  v_next_expected := case
    when p_expected_question_count is null then v_paper.expected_question_count
    when v_paper.expected_question_count is null or p_replace then p_expected_question_count
    else v_paper.expected_question_count
  end;
  v_next_structure := case
    when p_structure is null then v_paper.structure
    when v_paper.structure is null or p_replace then p_structure
    else v_paper.structure
  end;

  v_changed := v_next_instructions is distinct from v_paper.instructions
    or v_next_duration is distinct from v_paper.duration_minutes
    or v_next_expected is distinct from v_paper.expected_question_count
    or v_next_structure is distinct from v_paper.structure;

  if not v_changed then
    return jsonb_build_object('ok', true, 'paperId', p_paper_id, 'unchanged', true);
  end if;

  if not coalesce(p_replace, false) and (
    (v_instructions is not null and nullif(btrim(coalesce(v_paper.instructions, '')), '') is not null
      and btrim(v_paper.instructions) is distinct from v_instructions)
    or (p_duration_minutes is not null and v_paper.duration_minutes is not null
      and v_paper.duration_minutes is distinct from p_duration_minutes)
    or (p_expected_question_count is not null and v_paper.expected_question_count is not null
      and v_paper.expected_question_count is distinct from p_expected_question_count)
    or (p_structure is not null and v_paper.structure is not null and v_paper.structure is distinct from p_structure)
  ) then
    raise exception 'IMPORT_SETUP_REPLACE_REQUIRED' using errcode = 'P0001';
  end if;

  update public.exam_papers
  set
    instructions = v_next_instructions,
    duration_minutes = v_next_duration,
    expected_question_count = v_next_expected,
    structure = v_next_structure,
    updated_at = now()
  where id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_paper_setup_confirmed',
    'exam_papers',
    p_paper_id,
    jsonb_build_object(
      'replace', coalesce(p_replace, false),
      'instructions', v_instructions is not null,
      'duration', p_duration_minutes is not null,
      'structure', p_structure is not null
    )
  );

  return jsonb_build_object('ok', true, 'paperId', p_paper_id, 'unchanged', false);
end;
$$;

revoke all on function public.admin_confirm_import_paper_setup(uuid, text, integer, integer, jsonb, boolean) from public, anon;
grant execute on function public.admin_confirm_import_paper_setup(uuid, text, integer, integer, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Confirmed examination groups
-- ---------------------------------------------------------------------------
create table if not exists public.exam_groups (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete restrict,
  year integer,
  session text,
  country_code text,
  exam_body text,
  examination text,
  source_classification text,
  candidate_category text,
  exam_version text,
  profile_key text not null,
  expected_components text[] not null default '{}',
  structure_confirmed boolean not null default false,
  created_by uuid references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint exam_groups_profile_check check (profile_key ~ '^[a-z0-9_]{1,60}$'),
  constraint exam_groups_session_check check (session is null or session in ('may_june', 'nov_dec', 'custom')),
  constraint exam_groups_year_check check (year is null or (year >= 1990 and year <= 2100))
);

create table if not exists public.exam_group_members (
  group_id uuid not null references public.exam_groups(id) on delete cascade,
  paper_id uuid not null references public.exam_papers(id) on delete restrict,
  component_key text not null,
  component_label text not null,
  component_order integer not null,
  primary key (group_id, component_key),
  constraint exam_group_members_paper_id_key unique (paper_id),
  constraint exam_group_members_key_check check (component_key ~ '^[a-z0-9_]{1,40}$'),
  constraint exam_group_members_label_check check (char_length(btrim(component_label)) between 1 and 80),
  constraint exam_group_members_order_check check (component_order between 1 and 20)
);

create index if not exists exam_groups_identity_idx
  on public.exam_groups (subject_id, year, session, country_code);
create index if not exists exam_group_members_group_order_idx
  on public.exam_group_members (group_id, component_order);

alter table public.exam_groups enable row level security;
alter table public.exam_group_members enable row level security;

drop policy if exists exam_groups_admin_select on public.exam_groups;
create policy exam_groups_admin_select on public.exam_groups
  for select to authenticated
  using (public.admin_has_permission('content.view'));

drop policy if exists exam_group_members_admin_select on public.exam_group_members;
create policy exam_group_members_admin_select on public.exam_group_members
  for select to authenticated
  using (public.admin_has_permission('content.view'));

revoke all on table public.exam_groups from public, anon;
revoke all on table public.exam_group_members from public, anon;
grant select on table public.exam_groups to authenticated;
grant select on table public.exam_group_members to authenticated;

create or replace function public.exam_group_identity_matches(p_group public.exam_groups, p_paper public.exam_papers)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_group.subject_id = p_paper.subject_id
    and p_group.year is not distinct from p_paper.year
    and p_group.session is not distinct from p_paper.session
    and p_group.country_code is not distinct from p_paper.country_code
    and p_group.exam_body is not distinct from p_paper.exam_body
    and p_group.examination is not distinct from p_paper.examination
    and p_group.source_classification is not distinct from p_paper.source_classification
    and p_group.candidate_category is not distinct from p_paper.candidate_category
    and coalesce(p_group.exam_version, '') = coalesce(p_paper.exam_version, '')
    and p_paper.session is not null
    and p_paper.year is not null;
$$;

revoke all on function public.exam_group_identity_matches(public.exam_groups, public.exam_papers) from public, anon;
grant execute on function public.exam_group_identity_matches(public.exam_groups, public.exam_papers) to authenticated;

create or replace function public.admin_confirm_exam_group(
  p_profile_key text,
  p_expected_components text[],
  p_members jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_member jsonb;
  v_paper public.exam_papers%rowtype;
  v_first public.exam_papers%rowtype;
  v_group uuid;
  v_key text;
  v_label text;
  v_order integer;
  v_seen text[] := '{}';
  v_orders integer[] := '{}';
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_profile_key is null or p_profile_key !~ '^[a-z0-9_]{1,60}$' then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  if p_members is null or jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) < 1 then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  if p_expected_components is null or cardinality(p_expected_components) < 1 or cardinality(p_expected_components) > 12 then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from unnest(p_expected_components) as component(key)
    where component.key is null or component.key !~ '^[a-z0-9_]{1,40}$'
  ) or cardinality(p_expected_components) <> (select count(distinct key) from unnest(p_expected_components) as component(key)) then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;

  for v_member in select value from jsonb_array_elements(p_members)
  loop
    v_key := nullif(btrim(coalesce(v_member ->> 'componentKey', '')), '');
    v_label := nullif(btrim(coalesce(v_member ->> 'componentLabel', '')), '');
    v_order := nullif(v_member ->> 'componentOrder', '')::integer;
    if v_key is null or v_label is null or v_order is null or not (v_key = any(p_expected_components)) then
      raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
    end if;
    if v_key = any(v_seen) or v_order = any(v_orders) then
      raise exception 'EXAM_GROUP_DUPLICATE_COMPONENT' using errcode = 'P0001';
    end if;
    v_seen := array_append(v_seen, v_key);
    v_orders := array_append(v_orders, v_order);
    select * into v_paper from public.exam_papers where id = (v_member ->> 'paperId')::uuid for update;
    if not found then
      raise exception 'PAPER_NOT_FOUND' using errcode = 'P0001';
    end if;
    if v_paper.session is null or v_paper.year is null then
      raise exception 'EXAM_GROUP_IDENTITY_INCOMPLETE' using errcode = 'P0001';
    end if;
    if v_first.id is null then
      v_first := v_paper;
    elsif v_paper.subject_id is distinct from v_first.subject_id
       or v_paper.year is distinct from v_first.year
       or v_paper.session is distinct from v_first.session
       or v_paper.country_code is distinct from v_first.country_code
       or v_paper.exam_body is distinct from v_first.exam_body
       or v_paper.examination is distinct from v_first.examination
       or v_paper.source_classification is distinct from v_first.source_classification
       or v_paper.candidate_category is distinct from v_first.candidate_category
       or coalesce(v_paper.exam_version, '') is distinct from coalesce(v_first.exam_version, '') then
      raise exception 'EXAM_GROUP_IDENTITY_CONFLICT' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.exam_group_members m where m.paper_id = v_paper.id) then
      raise exception 'EXAM_GROUP_PAPER_ALREADY_LINKED' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.exam_groups (
    subject_id, year, session, country_code, exam_body, examination,
    source_classification, candidate_category, exam_version,
    profile_key, expected_components, structure_confirmed, created_by
  ) values (
    v_first.subject_id, v_first.year, v_first.session, v_first.country_code, v_first.exam_body, v_first.examination,
    v_first.source_classification, v_first.candidate_category, v_first.exam_version,
    p_profile_key, p_expected_components, true, v_uid
  ) returning id into v_group;

  for v_member in select value from jsonb_array_elements(p_members)
  loop
    insert into public.exam_group_members (group_id, paper_id, component_key, component_label, component_order)
    values (
      v_group,
      (v_member ->> 'paperId')::uuid,
      btrim(v_member ->> 'componentKey'),
      btrim(v_member ->> 'componentLabel'),
      (v_member ->> 'componentOrder')::integer
    );
  end loop;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'exam_group_confirmed',
    'exam_groups',
    v_group,
    jsonb_build_object('profile', p_profile_key, 'members', p_members, 'expected', to_jsonb(p_expected_components))
  );

  return jsonb_build_object('ok', true, 'groupId', v_group);
end;
$$;

revoke all on function public.admin_confirm_exam_group(text, text[], jsonb) from public, anon;
grant execute on function public.admin_confirm_exam_group(text, text[], jsonb) to authenticated;

create or replace function public.admin_add_exam_group_member(
  p_group_id uuid,
  p_paper_id uuid,
  p_component_key text,
  p_component_label text,
  p_component_order integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.exam_groups%rowtype;
  v_paper public.exam_papers%rowtype;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_group from public.exam_groups where id = p_group_id for update;
  if not found or not v_group.structure_confirmed then
    raise exception 'EXAM_GROUP_NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0001';
  end if;
  if not public.exam_group_identity_matches(v_group, v_paper) then
    raise exception 'EXAM_GROUP_IDENTITY_CONFLICT' using errcode = 'P0001';
  end if;
  if p_component_key is null or not (p_component_key = any(v_group.expected_components)) then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_component_label, '')), '') is null
     or p_component_order is null or p_component_order < 1 or p_component_order > 20 then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.exam_group_members
    where paper_id = p_paper_id
       or (group_id = p_group_id and component_key = p_component_key)
       or (group_id = p_group_id and component_order = p_component_order)
  ) then
    raise exception 'EXAM_GROUP_DUPLICATE_COMPONENT' using errcode = 'P0001';
  end if;

  insert into public.exam_group_members (group_id, paper_id, component_key, component_label, component_order)
  values (p_group_id, p_paper_id, p_component_key, btrim(p_component_label), p_component_order);

  update public.exam_groups set updated_at = now() where id = p_group_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'exam_group_member_added',
    'exam_groups',
    p_group_id,
    jsonb_build_object('paperId', p_paper_id, 'component', p_component_key)
  );

  return jsonb_build_object('ok', true, 'groupId', p_group_id);
end;
$$;

revoke all on function public.admin_add_exam_group_member(uuid, uuid, text, text, integer) from public, anon;
grant execute on function public.admin_add_exam_group_member(uuid, uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Student catalogue includes confirmed groups
-- ---------------------------------------------------------------------------
create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
  v_pairs jsonb;
  v_groups jsonb;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'subjectId', s.id,
    'subjectName', s.name,
    'subjectSlug', s.slug,
    'year', p.year,
    'paperType', p.paper_type,
    'paperNumber', p.paper_number,
    'examBody', p.exam_body,
    'examination', p.examination,
    'session', p.session,
    'countryCode', p.country_code,
    'sourceClassification', p.source_classification,
    'candidateCategory', p.candidate_category,
    'examVersion', p.exam_version,
    'structure', public.exam_structure_summary(p.structure),
    'componentOnly', public.exam_structure_is_component_only(p.structure),
    'staffPaired', exists (
      select 1 from public.exam_paper_full_exam_pairs fp
      where fp.objective_paper_id = p.id or fp.theory_paper_id = p.id),
    'durationMinutes', p.duration_minutes,
    'sectionADurationMinutes', p.section_a_duration_minutes,
    'sectionBDurationMinutes', p.section_b_duration_minutes,
    'instructions', p.instructions,
    'answerCount', coalesce(public.exam_structure_required_answers(p.structure), case when p.question_selection_rule = 'answer_all' then counts.total when p.question_selection_rule = 'answer_any' then nullif(p.question_selection_config ->> 'count', '')::integer else null end),
    'questionCount', coalesce(counts.total, 0),
    'objectiveCount', coalesce(counts.objective, 0),
    'theoryCount', coalesce(counts.theory, 0),
    'publishedAt', coalesce(p.first_published_at, p.created_at),
    'startable', availability.reason is null,
    'reason', availability.reason,
    'resumeAttemptId', resume.id
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  left join lateral (
    select
      count(*)::integer as total,
      count(*) filter (where q.question_type = 'objective')::integer as objective,
      count(*) filter (where q.question_type = 'theory')::integer as theory
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p.id
  ) counts on true
  cross join lateral (select public.student_past_paper_reason(p.id) as reason) availability
  left join lateral (
    select ea.id from public.exam_attempts ea
    where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
    order by ea.started_at desc limit 1
  ) resume on true
  where p.status = 'published'
    and p.paper_type in ('objective', 'theory', 'mixed');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', pair.id,
    'objectivePaperId', pair.objective_paper_id,
    'theoryPaperId', pair.theory_paper_id
  ) order by pair.created_at), '[]'::jsonb)
  into v_pairs
  from public.exam_paper_full_exam_pairs pair
  join public.exam_papers obj
    on obj.id = pair.objective_paper_id
   and obj.status = 'published'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where public.exam_full_exam_pair_compatible(obj, th);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id,
    'profileKey', g.profile_key,
    'expectedComponents', to_jsonb(g.expected_components),
    'structureConfirmed', g.structure_confirmed,
    'subjectId', g.subject_id,
    'year', g.year,
    'session', g.session,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'paperId', m.paper_id,
        'componentKey', m.component_key,
        'componentLabel', m.component_label,
        'componentOrder', m.component_order,
        'paperType', p.paper_type,
        'status', p.status
      ) order by m.component_order)
      from public.exam_group_members m
      join public.exam_papers p on p.id = m.paper_id
      where m.group_id = g.id
    ), '[]'::jsonb)
  ) order by g.year desc nulls last, g.created_at), '[]'::jsonb)
  into v_groups
  from public.exam_groups g
  join public.subjects s on s.id = g.subject_id and s.is_active
  where g.structure_confirmed
    and exists (
      select 1
      from public.exam_group_members m
      join public.exam_papers p on p.id = m.paper_id
      where m.group_id = g.id and p.status = 'published'
    );

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs,
    'examGroups', v_groups
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Multi-component sittings
-- ---------------------------------------------------------------------------
create table if not exists public.exam_sittings (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  group_id uuid not null references public.exam_groups(id) on delete restrict,
  mode text not null,
  status text not null default 'in_progress',
  created_at timestamptz not null default now(),
  constraint exam_sittings_mode_check check (mode in ('full', 'objectives', 'component', 'theory')),
  constraint exam_sittings_status_check check (status in ('in_progress', 'completed'))
);

create table if not exists public.exam_sitting_steps (
  sitting_id uuid not null references public.exam_sittings(id) on delete cascade,
  component_order integer not null,
  paper_id uuid not null references public.exam_papers(id) on delete restrict,
  component_key text not null,
  attempt_id uuid references public.exam_attempts(id) on delete set null,
  primary key (sitting_id, component_order)
);

alter table public.exam_sittings enable row level security;
alter table public.exam_sitting_steps enable row level security;

drop policy if exists exam_sittings_owner_select on public.exam_sittings;
create policy exam_sittings_owner_select on public.exam_sittings
  for select to authenticated
  using (student_id = auth.uid());

drop policy if exists exam_sitting_steps_owner_select on public.exam_sitting_steps;
create policy exam_sitting_steps_owner_select on public.exam_sitting_steps
  for select to authenticated
  using (exists (
    select 1 from public.exam_sittings s
    where s.id = sitting_id and s.student_id = auth.uid()
  ));

revoke all on table public.exam_sittings from public, anon;
revoke all on table public.exam_sitting_steps from public, anon;
grant select on table public.exam_sittings to authenticated;
grant select on table public.exam_sitting_steps to authenticated;

create or replace function public.exam_group_is_complete(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select g.structure_confirmed
    and cardinality(g.expected_components) > 0
    and not exists (
      select 1
      from unnest(g.expected_components) as expected(component_key)
      where not exists (
        select 1
        from public.exam_group_members m
        join public.exam_papers p on p.id = m.paper_id
        where m.group_id = g.id
          and m.component_key = expected.component_key
          and p.status = 'published'
          and public.student_past_paper_reason(p.id) is null
          and p.duration_minutes is not null
      )
    )
  from public.exam_groups g
  where g.id = p_group_id;
$$;

revoke all on function public.exam_group_is_complete(uuid) from public, anon;
grant execute on function public.exam_group_is_complete(uuid) to authenticated;

create or replace function public.student_start_exam_sitting(
  p_group_id uuid,
  p_mode text,
  p_component_key text,
  p_client_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid;
  v_group public.exam_groups%rowtype;
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_keys text[] := '{}';
  v_paper uuid;
  v_started jsonb;
  v_attempt uuid;
  v_sitting uuid;
  v_member record;
  v_order integer := 0;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null or v_mode not in ('full', 'objectives', 'component', 'theory') then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  select * into v_group from public.exam_groups where id = p_group_id;
  if not found or not v_group.structure_confirmed then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;

  if v_mode = 'full' then
    if not public.exam_group_is_complete(p_group_id) then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    select coalesce(array_agg(m.component_key order by m.component_order), '{}')
      into v_keys
    from public.exam_group_members m
    where m.group_id = p_group_id;
  elsif v_mode = 'objectives' then
    select coalesce(array_agg(m.component_key order by m.component_order), '{}')
      into v_keys
    from public.exam_group_members m
    join public.exam_papers p on p.id = m.paper_id
    where m.group_id = p_group_id and p.paper_type = 'objective' and p.status = 'published';
  elsif v_mode = 'theory' then
    select coalesce(array_agg(m.component_key order by m.component_order), '{}')
      into v_keys
    from public.exam_group_members m
    join public.exam_papers p on p.id = m.paper_id
    where m.group_id = p_group_id and p.paper_type = 'theory' and p.status = 'published';
  else
    if p_component_key is null or not (p_component_key = any(v_group.expected_components)) then
      raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
    end if;
    v_keys := array[p_component_key];
  end if;

  if cardinality(v_keys) < 1 then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;

  select m.paper_id into v_paper
  from public.exam_group_members m
  join public.exam_papers p on p.id = m.paper_id
  where m.group_id = p_group_id and m.component_key = v_keys[1] and p.status = 'published';
  if v_paper is null then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;

  v_started := public.student_start_past_paper(v_paper, p_client_request_id, null, null);
  v_attempt := nullif(v_started ->> 'attemptId', '')::uuid;
  if v_attempt is null then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;

  insert into public.exam_sittings (student_id, group_id, mode, status)
  values (v_uid, p_group_id, v_mode, case when cardinality(v_keys) = 1 then 'in_progress' else 'in_progress' end)
  returning id into v_sitting;

  for v_member in
    select m.paper_id, m.component_key, m.component_order
    from public.exam_group_members m
    where m.group_id = p_group_id and m.component_key = any(v_keys)
    order by m.component_order
  loop
    v_order := v_order + 1;
    insert into public.exam_sitting_steps (sitting_id, component_order, paper_id, component_key, attempt_id)
    values (v_sitting, v_order, v_member.paper_id, v_member.component_key, case when v_order = 1 then v_attempt else null end);
  end loop;

  update public.exam_attempts
  set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
    'examSittingId', v_sitting,
    'examSittingMode', v_mode,
    'examComponentPractice', v_mode <> 'full',
    'examSittingComplete', false
  )
  where id = v_attempt and student_id = v_uid;

  return v_started || jsonb_build_object(
    'examSittingId', v_sitting,
    'nextComponent', case when cardinality(v_keys) > 1 then v_keys[2] else null end
  );
end;
$$;

revoke all on function public.student_start_exam_sitting(uuid, text, text, uuid) from public, anon;
grant execute on function public.student_start_exam_sitting(uuid, text, text, uuid) to authenticated;

create or replace function public.student_exam_sitting_status(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_step public.exam_sitting_steps%rowtype;
  v_sitting public.exam_sittings%rowtype;
  v_next public.exam_sitting_steps%rowtype;
  v_paper public.exam_papers%rowtype;
begin
  v_uid := public.student_learning_active_student();
  select st.* into v_step
  from public.exam_sitting_steps st
  join public.exam_sittings s on s.id = st.sitting_id
  where st.attempt_id = p_attempt_id and s.student_id = v_uid;
  if not found then
    return jsonb_build_object('sitting', false);
  end if;
  select * into v_sitting from public.exam_sittings where id = v_step.sitting_id;
  select * into v_next
  from public.exam_sitting_steps
  where sitting_id = v_sitting.id and component_order = v_step.component_order + 1;
  if found then
    select * into v_paper from public.exam_papers where id = v_next.paper_id;
  end if;
  return jsonb_build_object(
    'sitting', true,
    'sittingId', v_sitting.id,
    'mode', v_sitting.mode,
    'status', v_sitting.status,
    'nextPaperId', v_next.paper_id,
    'nextComponentKey', v_next.component_key,
    'nextInstructions', v_paper.instructions,
    'nextDurationMinutes', v_paper.duration_minutes,
    'nextPaperType', v_paper.paper_type
  );
end;
$$;

revoke all on function public.student_exam_sitting_status(uuid) from public, anon;
grant execute on function public.student_exam_sitting_status(uuid) to authenticated;

create or replace function public.student_continue_exam_sitting(
  p_attempt_id uuid,
  p_client_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_step public.exam_sitting_steps%rowtype;
  v_sitting public.exam_sittings%rowtype;
  v_next public.exam_sitting_steps%rowtype;
  v_started jsonb;
  v_next_attempt uuid;
  v_remaining integer;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found or v_attempt.status not in ('submitted', 'auto_submitted') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  select st.* into v_step
  from public.exam_sitting_steps st
  join public.exam_sittings s on s.id = st.sitting_id
  where st.attempt_id = p_attempt_id and s.student_id = v_uid
  for update of st;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_sitting from public.exam_sittings where id = v_step.sitting_id for update;
  select * into v_next
  from public.exam_sitting_steps
  where sitting_id = v_sitting.id and component_order = v_step.component_order + 1
  for update;
  if not found then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_next.attempt_id is not null then
    return public.student_learning_payload(v_next.attempt_id);
  end if;

  v_started := public.student_start_past_paper(v_next.paper_id, p_client_request_id, null, null);
  v_next_attempt := nullif(v_started ->> 'attemptId', '')::uuid;
  if v_next_attempt is null then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;

  update public.exam_sitting_steps
  set attempt_id = v_next_attempt
  where sitting_id = v_sitting.id and component_order = v_next.component_order;

  select count(*)::integer into v_remaining
  from public.exam_sitting_steps
  where sitting_id = v_sitting.id and component_order > v_next.component_order;

  update public.exam_attempts
  set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
    'examSittingId', v_sitting.id,
    'examSittingMode', v_sitting.mode,
    'examComponentPractice', v_sitting.mode <> 'full',
    'examSittingComplete', false
  )
  where id = v_next_attempt and student_id = v_uid;

  return v_started || jsonb_build_object(
    'examSittingId', v_sitting.id,
    'remainingComponents', v_remaining
  );
end;
$$;

revoke all on function public.student_continue_exam_sitting(uuid, uuid) from public, anon;
grant execute on function public.student_continue_exam_sitting(uuid, uuid) to authenticated;

create or replace function public.exam_sitting_mark_complete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sitting uuid;
  v_open integer;
  v_attempt uuid;
begin
  if new.status not in ('submitted', 'auto_submitted') then
    return new;
  end if;
  select sitting_id into v_sitting from public.exam_sitting_steps where attempt_id = new.id;
  if v_sitting is null then
    return new;
  end if;
  select count(*)::integer into v_open
  from public.exam_sitting_steps st
  left join public.exam_attempts ea on ea.id = st.attempt_id
  where st.sitting_id = v_sitting
    and (st.attempt_id is null or ea.status not in ('submitted', 'auto_submitted'));
  if v_open = 0 then
    update public.exam_sittings set status = 'completed' where id = v_sitting;
    update public.exam_attempts
    set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object('examSittingComplete', true)
    where id in (select attempt_id from public.exam_sitting_steps where sitting_id = v_sitting and attempt_id is not null);
    -- Earlier components freeze before the sitting is complete. Re-evaluate a finished full sitting.
    if exists (select 1 from public.exam_sittings where id = v_sitting and mode = 'full') then
      update public.exam_attempts
      set ranking_opt_in = null
      where ranking_opt_in is false
        and id in (select attempt_id from public.exam_sitting_steps where sitting_id = v_sitting and attempt_id is not null);
      for v_attempt in
        select attempt_id from public.exam_sitting_steps
        where sitting_id = v_sitting and attempt_id is not null
      loop
        perform public.ranking_freeze_attempt(v_attempt);
      end loop;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists exam_sitting_mark_complete on public.exam_attempts;
create trigger exam_sitting_mark_complete
after update of status on public.exam_attempts
for each row execute function public.exam_sitting_mark_complete();

-- Partial component attempts and unfinished multi-component sittings stay outside official rankings.
create or replace function public.ranking_freeze_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
  v_rankable boolean;
  v_has_objective boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  select exists (
    select 1 from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
  ) into v_has_objective;

  v_rankable := v_attempt.learning_mode = 'past_paper' and (
    (
      coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
      and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
    )
    or (
      v_attempt.section_mode = 'sectioned'
      and v_has_objective
    )
  );

  if v_rankable and (
    coalesce(v_attempt.practice_setup ->> 'scope', '') <> ''
    or coalesce(v_attempt.practice_setup ->> 'examComponentPractice', '') = 'true'
    or (
      coalesce(v_attempt.practice_setup ->> 'examSittingId', '') <> ''
      and coalesce(v_attempt.practice_setup ->> 'examSittingComplete', '') <> 'true'
    )
    or exists (
      select 1 from public.exam_papers p
      where p.id in (v_attempt.exam_paper_id, v_attempt.follow_on_paper_id)
        and (public.exam_paper_is_practice_material(p.source_classification)
          or public.exam_structure_is_component_only(p.structure))
    )
  ) then
    v_rankable := false;
  end if;

  if not v_rankable then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null or v_attempt.started_at < v_launch then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  begin
    perform public.ranking_set_lock_timeout();
    select * into v_part
    from public.student_ranking_participation
    where student_id = v_attempt.student_id
    for share;
  exception
    when lock_not_available then
      raise exception 'RANKING_BUSY' using errcode = 'P0001';
  end;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if not found
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or v_problem is not null
     or v_hash is null
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  update public.exam_attempts
  set ranking_opt_in = true,
      ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
      ranking_conditions_hash = v_hash
  where id = p_attempt_id;
end;
$$;

revoke all on function public.ranking_freeze_attempt(uuid) from public, anon, authenticated;
revoke all on function public.exam_sitting_mark_complete() from public, anon, authenticated;
