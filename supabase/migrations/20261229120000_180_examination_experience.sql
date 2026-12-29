-- Only the owner can request aggregates. Group by release day in UTC.
create function public.student_performance_trend()
returns table(day date, subject_id uuid, kind text, assessments integer, total_percent numeric)
language sql stable security definer set search_path = ''
as $$
  with eligible as (
    select a.subject_id, a.submitted_at, a.objective_score, a.maximum_score,
      a.practice_setup->>'questionType' as kind, ta.assessed_at, ta.awarded_total, ta.maximum_total
    from public.exam_attempts a
    left join public.theory_assessments ta on ta.attempt_id = a.id and ta.status = 'marked'
    where a.student_id = public.student_learning_active_student()
      and a.learning_mode in ('past_paper','mock')
      and a.status in ('submitted', 'auto_submitted')
      and not exists (select 1 from public.student_progress_hidden_attempts h
        where h.student_id = a.student_id and h.attempt_id = a.id)
      and (a.submitted_at >= current_date - 90 or ta.assessed_at >= current_date - 90)
  ), scores as (
    select e.subject_id, x.kind, (x.released at time zone 'UTC')::date as day,
      100.0 * x.awarded / nullif(x.maximum,0) as percent
    from eligible e
    cross join lateral (values
      ('objective', e.submitted_at, case when e.kind is distinct from 'theory' then e.objective_score end, e.maximum_score),
      ('theory', e.assessed_at, e.awarded_total, e.maximum_total)
    ) x(kind,released,awarded,maximum)
    where x.maximum > 0 and x.awarded between 0 and x.maximum
  )
  select s.day, s.subject_id, s.kind, count(*)::integer, sum(s.percent)
  from scores s
  where s.day between (now() at time zone 'UTC')::date - 89 and (now() at time zone 'UTC')::date
  group by s.day, s.subject_id, s.kind order by s.day;
$$;
revoke all on function public.student_performance_trend() from public, anon;
grant execute on function public.student_performance_trend() to authenticated;

-- Mixed papers with submitted theory become available at release.
create or replace function public.student_result_is_released(p_attempt public.exam_attempts)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_attempt.status in ('submitted','auto_submitted') and
    case when p_attempt.practice_setup->>'questionType' = 'theory'
      or (p_attempt.practice_setup->>'questionType' = 'mixed' and public.theory_marking_attempt_eligible(p_attempt))
    then exists (select 1 from public.theory_assessments a where a.attempt_id = p_attempt.id and a.status = 'marked')
    else p_attempt.objective_score is not null end;
$$;

create or replace function public.student_mark_result_viewed(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if not coalesce(public.student_result_is_released(v_attempt), false) then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
  end if;

  insert into public.student_result_views (student_id, attempt_id, viewed_at, progress_acknowledged_at)
  values (v_uid, p_attempt_id, v_now, v_now)
  on conflict (student_id, attempt_id) do update
    set viewed_at = coalesce(public.student_result_views.viewed_at, excluded.viewed_at),
        progress_acknowledged_at = coalesce(
          public.student_result_views.progress_acknowledged_at,
          excluded.progress_acknowledged_at
        );

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

-- Standalone drafts can carry a confirmed identity before association.
alter table public.exam_papers add column standalone_component text
  check (standalone_component is null or
    (char_length(standalone_component) between 1 and 60 and standalone_component = btrim(standalone_component)
      and standalone_component !~ '[[:cntrl:]<>]'));

create function public.admin_save_component_draft(payload jsonb, p_identity text, p_reuse boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_key text := nullif(btrim(regexp_replace(p_identity,'[[:space:]]+', ' ', 'g')), '');
  v_matches uuid[];
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if (v_key is null and nullif(payload->>'id','') is null) or (v_key !~ '^custom:[[:alnum:]][[:alnum:] .&''()/-]{0,51}$' and v_key not in ('objective','theory','practical','p1_part_a','p1_part_b','p1_complete','p2_complete','p2_complete_combined')) or char_length(v_key) > 60 or v_key ~ '[[:cntrl:]<>]' then
    raise exception 'EXAM_GROUP_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('eps.exam.organise:' || (payload->>'subject_id')::uuid::text, 0));
  if nullif(payload->>'id','') is not null then
    select id into strict v_id from public.exam_papers where id=(payload->>'id')::uuid for update;
    if exists(select 1 from public.exam_group_members where paper_id=v_id) then
      raise exception 'EXAM_GROUP_PAPER_ALREADY_LINKED';
    end if;
  end if;
  if nullif(btrim(payload->>'country_code'),'') is not null and nullif(payload->>'year','') is not null
     and payload->>'session' in ('may_june','nov_dec') and nullif(btrim(payload->>'examination'),'') is not null and nullif(btrim(payload->>'exam_body'),'') is not null then
    select array_agg(p.id) into v_matches from public.exam_papers p
    where p.id is distinct from v_id and p.status in ('draft','published')
      and p.subject_id = (payload->>'subject_id')::uuid and p.year=(payload->>'year')::integer
      and p.session = payload->>'session' and p.country_code=upper(btrim(payload->>'country_code'))
      and p.exam_body is not distinct from nullif(btrim(payload->>'exam_body'),'')
      and p.examination is not distinct from nullif(btrim(payload->>'examination'),'')
      and p.source_classification::text is not distinct from nullif(btrim(payload->>'source_classification'),'')
      and coalesce(p.exam_version::text,'') = coalesce(btrim(payload->>'exam_version'),'')
      and coalesce(p.candidate_category::text,'')=coalesce(btrim(payload->>'candidate_category'),'')
      and lower(p.standalone_component)=lower(v_key)
      and not exists(select 1 from public.exam_group_members m where m.paper_id=p.id);
    if cardinality(v_matches)=1 and p_reuse and v_id is null then
      perform 1 from public.exam_papers p where p.id=v_matches[1] and p.status='draft'
        and p.paper_type::text=payload->>'paper_type' for update;
      if found then return v_matches[1]; end if;
    end if;
    if cardinality(v_matches)>0 then raise exception 'EXAM_GROUP_DUPLICATE_COMPONENT'; end if;
  end if;
  v_id := public.admin_save_exam_paper(payload);
  if exists(select 1 from public.exam_group_members where paper_id=v_id) then raise exception 'EXAM_GROUP_PAPER_ALREADY_LINKED'; end if;
  update public.exam_papers set standalone_component=v_key where id=v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_save_component_draft(jsonb,text,boolean) from public, anon;
grant execute on function public.admin_save_component_draft(jsonb,text,boolean) to authenticated;

-- Preserve the component selected by staff through manual association.
create function public.exam_member_confirm_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_identity text;
  v_profile text;
begin
  select profile_key into strict v_profile from public.exam_groups where id=new.group_id for update;
  select standalone_component into strict v_identity from public.exam_papers where id=new.paper_id;
  if v_profile='custom' and (new.component_key like 'custom_%' or v_identity like 'custom:%') then
    if v_identity is distinct from ('custom:' || new.component_label)
        or new.component_key <> 'custom_' || replace(new.paper_id::text,'-','') then
      raise exception 'EXAM_GROUP_INVALID';
    end if;
    if exists(select 1 from public.exam_group_members m where m.group_id=new.group_id
              and lower(m.component_label)=lower(new.component_label) and m.paper_id<>new.paper_id) then
      raise exception 'EXAM_GROUP_DUPLICATE_COMPONENT';
    end if;
  elsif v_identity is not null and v_identity <> new.component_key
        and not (v_identity='p2_complete_combined' and new.component_key='p2_complete') then
    raise exception 'EXAM_GROUP_IDENTITY_CONFLICT';
  end if;
  return new;
end;
$$;
revoke all on function public.exam_member_confirm_identity() from public, anon, authenticated;
create trigger exam_member_confirm_identity before insert or update on public.exam_group_members
  for each row execute function public.exam_member_confirm_identity();

-- Disjoint, equal-weight objective options. Staff confirm display ranges, never
-- source numbers. Frozen membership is checked again under the start lock.
alter table public.exam_papers add column objective_options jsonb;
create function public.admin_confirm_objective_options(p_id uuid, p_rules jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_paper public.exam_papers;
  v_ids uuid[];
  v_seen uuid[] := '{}';
  v_group jsonb;
  v_option jsonb;
  v_slice uuid[];
  v_size int;
  v_first int;
  v_last int;
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode='42501';
  end if;
  select * into strict v_paper from public.exam_papers where id=p_id for update;
  if v_paper.status is distinct from 'draft' or v_paper.paper_type is distinct from 'objective' then raise exception 'INVALID_PAPER'; end if;
  select array_agg(question_id order by display_order) into v_ids from public.exam_paper_questions where paper_id=p_id;
  if p_rules is not null then
    if v_ids is null or jsonb_typeof(p_rules) is distinct from 'array' or jsonb_array_length(p_rules) not between 1 and 20 then
      raise exception 'INVALID_OPTIONS';
    end if;
    for v_group in select value from jsonb_array_elements(p_rules) loop
      if coalesce(length(btrim(v_group->>'label')),0) not between 1 and 80 or
         jsonb_typeof(v_group->'options') is distinct from 'array' or jsonb_array_length(v_group->'options') not between 2 and 12
         then raise exception 'INVALID_OPTIONS'; end if;
      v_size := null;
      for v_option in select value from jsonb_array_elements(v_group->'options') loop
        v_first := (v_option->>0)::int;
        v_last := (v_option->>1)::int;
        if v_first is null or v_last is null or v_first < 1 or v_last < v_first or v_last > cardinality(v_ids)
          or (v_size is not null and v_size <> v_last-v_first+1) then raise exception 'INVALID_OPTIONS'; end if;
        v_size := v_last-v_first+1;
        v_slice := v_ids[v_first:v_last];
        if v_seen && v_slice then raise exception 'OVERLAPPING_OPTIONS'; end if;
        v_seen := v_seen || v_slice;
      end loop;
    end loop;
  end if;
  update public.exam_papers set objective_options=case when p_rules is null then null else
    jsonb_build_object('ids',v_ids,'groups',p_rules) end, updated_at=now() where id=p_id;
end;
$$;
revoke all on function public.admin_confirm_objective_options(uuid,jsonb) from public, anon;
grant execute on function public.admin_confirm_objective_options(uuid,jsonb) to authenticated;

-- A change to the membership requires staff to review their ranges again.
create function public.exam_check_objective_options() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.objective_options is not null and (new.paper_type <> 'objective' or
    new.objective_options->'ids' is distinct from (select jsonb_agg(question_id order by display_order)
      from public.exam_paper_questions where paper_id=new.id)) then raise exception 'INVALID_OPTIONS'; end if;
  return new;
end;
$$;
revoke all on function public.exam_check_objective_options() from public, anon, authenticated;
create trigger exam_check_objective_options before update of status, paper_type, objective_options on public.exam_papers
for each row execute function public.exam_check_objective_options();

-- Resolve each section once. All unlisted questions are compulsory.
create function public.exam_required_objectives(p_config jsonb, p_selections jsonb)
returns uuid[] language plpgsql immutable set search_path='' as $$
declare
  v_group jsonb;
  v_option jsonb;
  v_index int := 0;
  v_picked int;
  v_number int;
  v_excluded integer[] := '{}';
  v_result uuid[];
begin
  if p_config is null then return null; end if;
  if jsonb_typeof(p_selections) is distinct from 'array' or jsonb_array_length(p_selections) <> jsonb_array_length(p_config->'groups') then
    raise exception 'SELECTION_REQUIRED';
  end if;
  for v_group in select value from jsonb_array_elements(p_config->'groups') loop
    if jsonb_typeof(p_selections->v_index) is distinct from 'number' then raise exception 'INVALID_SELECTION'; end if;
    v_picked := (p_selections->>v_index)::integer;
    if v_picked is null or v_picked < 0 or v_picked >= jsonb_array_length(v_group->'options') then raise exception 'INVALID_SELECTION'; end if;
    v_number := 0;
    for v_option in select value from jsonb_array_elements(v_group->'options') loop
      if v_number <> v_picked then
        v_excluded := v_excluded || array(select generate_series((v_option->>0)::int,(v_option->>1)::int));
      end if;
      v_number := v_number+1;
    end loop;
    v_index := v_index+1;
  end loop;
  select array_agg(q.id::uuid order by q.n) into v_result
    from jsonb_array_elements_text(p_config->'ids') with ordinality q(id,n)
    where not (q.n = any(v_excluded));
  if cardinality(v_result) is null then raise exception 'INVALID_SELECTION'; end if;
  return v_result;
end;
$$;
revoke all on function public.exam_required_objectives(jsonb,jsonb) from public, anon, authenticated;

-- Students see only ranges for published components. No question ids or keys.
create function public.student_objective_options(p_paper uuid, p_group uuid, p_previous uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'groups',p.objective_options->'groups',
    'available',jsonb_array_length(p.objective_options->'ids'))), '[]'::jsonb)
  from public.exam_papers p
  where public.student_practice_assert_access() is not null and p.status='published' and p.objective_options is not null
    and (p.id=p_paper or exists (
      select 1 from public.exam_group_members m where m.paper_id=p.id and
        (m.group_id=p_group or m.group_id in (
          select s.group_id from public.exam_sittings s join public.exam_sitting_steps st on st.sitting_id=s.id
          where s.student_id=auth.uid() and st.attempt_id=p_previous and s.status='in_progress'
            and exists(select 1 from public.exam_sitting_steps nx where nx.sitting_id=s.id and nx.paper_id=p.id and nx.attempt_id is null)
        ))));
$$;
revoke all on function public.student_objective_options(uuid,uuid,uuid) from public, anon;
grant execute on function public.student_objective_options(uuid,uuid,uuid) to authenticated;

-- Transaction-local input for existing start and progression paths. Only the
-- locked paper's validated ranges are authoritative, including on direct calls.
create function public.student_start_selected(p_request uuid, p_choices jsonb, p_paper uuid default null,
  p_follow uuid default null, p_scope text default null, p_group uuid default null, p_mode text default null,
  p_component text default null, p_previous uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.student_practice_assert_access();
  if jsonb_typeof(p_choices) is distinct from 'object' or pg_column_size(p_choices)>16384 then raise exception 'INVALID_SELECTION'; end if;
  perform set_config('eps.objective_choices',p_choices::text,true);
  if p_previous is not null then return public.student_continue_exam_sitting(p_previous,p_request); end if;
  if p_group is not null then return public.student_start_exam_sitting(p_group,p_mode,p_component,p_request); end if;
  return public.student_start_past_paper(p_paper,p_request,p_follow,p_scope);
end;
$$;
revoke all on function public.student_start_selected(uuid,jsonb,uuid,uuid,text,uuid,text,text,uuid) from public, anon;
grant execute on function public.student_start_selected(uuid,jsonb,uuid,uuid,text,uuid,text,text,uuid) to authenticated;

-- Retain 173's authorisation, locking, retry, scope and ranking code. Filter
-- BEFORE capture so every downstream denominator and resume uses the same set.
create or replace function public.student_start_past_paper(
  p_paper_id uuid,
  p_client_request_id uuid,
  p_follow_on_theory_paper_id uuid default null,
  p_scope text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_paper public.exam_papers%rowtype;
  v_theory public.exam_papers%rowtype;
  v_reason text;
  v_started timestamptz := clock_timestamp();
  v_attempt uuid;
  v_row record;
  v_order integer := 0;
  v_ids uuid[] := '{}';
  v_ids_now uuid[] := '{}';
  v_type text;
  v_sectioned boolean := false;
  v_paired boolean := false;
  v_follow_on uuid := null;
  v_expires timestamptz;
  v_a_mins integer;
  v_b_mins integer;
  v_scope text := nullif(lower(trim(coalesce(p_scope, ''))), '');
  v_scope_mins integer;
  v_required uuid[];
  v_choices jsonb;
  v_count integer;
  v_duration integer;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if v_scope is not null
     and (v_scope not in ('objective', 'theory') or p_follow_on_theory_paper_id is not null) then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select id into v_existing
  from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return public.student_learning_payload(v_existing);
  end if;

  select array_agg(epq.question_id order by epq.question_id) into v_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_ids := coalesce(v_ids, '{}'::uuid[]);
  perform 1 from public.questions where id = any(v_ids) order by id for update;
  perform 1 from public.theory_question_parts where question_id = any(v_ids) order by id for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(epq.question_id order by epq.question_id), '{}'::uuid[])
    into v_ids_now
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  if v_ids_now is distinct from v_ids then
    raise exception 'LEARNING_PAPER_CHANGED' using errcode = 'P0001';
  end if;

  v_reason := public.student_past_paper_reason(p_paper_id);
  if v_reason is not null then
    raise exception 'LEARNING_PAPER_%', upper(v_reason) using errcode = 'P0002';
  end if;

  v_count := cardinality(v_ids);
  if v_paper.objective_options is not null then
    if v_paper.paper_type <> 'objective' or v_paper.objective_options->'ids' is distinct from (
      select jsonb_agg(epq.question_id order by epq.display_order) from public.exam_paper_questions epq where epq.paper_id=p_paper_id
    ) then raise exception 'INVALID_OPTIONS'; end if;
    v_choices := nullif(current_setting('eps.objective_choices',true),'')::jsonb -> p_paper_id::text;
    v_required := public.exam_required_objectives(v_paper.objective_options,v_choices);
    v_count := cardinality(v_required);
  end if;

  if v_scope is not null then
    -- Section-only practice on a mixed paper uses that section's own time limit.
    if v_paper.paper_type is distinct from 'mixed' then
      raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
    end if;
    v_scope_mins := case
      when v_scope = 'objective' then v_paper.section_a_duration_minutes
      else v_paper.section_b_duration_minutes
    end;
    if not public.exam_paper_is_sectioned(v_paper) or v_scope_mins is null then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    select count(*)::integer into v_count
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
      and (case when q.question_type = 'theory' then 'theory' else 'objective' end) = v_scope;
    if v_count = 0 then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
  elsif p_follow_on_theory_paper_id is not null then
    -- Atomic paired full exam: Objective + validated Theory in one sectioned attempt.
    if v_paper.paper_type is distinct from 'objective' then
      raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
    end if;
    if not public.student_full_exam_pair_valid(p_paper_id, p_follow_on_theory_paper_id) then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    select * into v_theory from public.exam_papers where id = p_follow_on_theory_paper_id;
    if v_theory.duration_minutes is null or v_paper.duration_minutes is null then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    v_paired := true;
    v_follow_on := p_follow_on_theory_paper_id;
    v_sectioned := true;
    v_a_mins := v_paper.duration_minutes;
    v_b_mins := v_theory.duration_minutes;
  else
    -- Objective-only and theory unchanged; native mixed sectioned only when staff set A/B split.
    v_sectioned := public.exam_paper_is_sectioned(v_paper);
    if v_sectioned then
      v_a_mins := v_paper.section_a_duration_minutes;
      v_b_mins := v_paper.section_b_duration_minutes;
    end if;
  end if;

  v_started := clock_timestamp();
  v_type := case
    when v_scope is not null then v_scope
    when v_paired then 'mixed'
    when v_paper.paper_type = 'theory' then 'theory'
    when v_paper.paper_type = 'mixed' then 'mixed'
    else 'objective'
  end;
  v_duration := case
    when v_scope is not null then v_scope_mins
    when v_paired then coalesce(v_a_mins, 0) + coalesce(v_b_mins, 0)
    else v_paper.duration_minutes
  end;
  v_expires := case
    when v_sectioned then v_started + make_interval(mins => v_a_mins)
    when v_scope is not null then v_started + make_interval(mins => v_scope_mins)
    else v_started + make_interval(mins => v_paper.duration_minutes)
  end;

  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup,
    section_mode, active_section, section_a_expires_at, section_b_expires_at,
    section_a_duration_minutes, section_b_duration_minutes, follow_on_paper_id
  ) values (
    v_uid, v_paper.subject_id, 'practice', 'past_paper', 'in_progress', p_client_request_id,
    v_started, v_expires, p_paper_id,
    jsonb_strip_nulls(jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', case
        when v_scope is not null then v_scope
        when v_paired then 'mixed'
        else v_paper.paper_type::text
      end,
      'durationMinutes', v_duration,
      'instructions', v_paper.instructions,
      'objectiveChoices', v_choices,
      'questionCount', v_count,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', v_count
        ))
        else null
      end,
      'expectedQuestionCount', case when v_scope is null then v_paper.expected_question_count end,
      'sectionADurationMinutes', case
        when v_scope is not null then null
        when v_sectioned then v_a_mins
        else v_paper.section_a_duration_minutes
      end,
      'sectionBDurationMinutes', case
        when v_scope is not null then null
        when v_sectioned then v_b_mins
        else v_paper.section_b_duration_minutes
      end,
      'followOnPaperId', v_follow_on,
      'scope', v_scope,
      'sourcePaperType', case when v_scope is not null then v_paper.paper_type::text end
    )),
    jsonb_strip_nulls(jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', v_type,
      'untimed', false,
      'requestedCount', v_count,
      'actualCount', v_count,
      'availableCount', v_count,
      'durationMinutes', v_duration,
      'paperId', v_paper.id,
      'pairedFullExam', v_paired,
      'followOnPaperId', v_follow_on,
      'scope', v_scope,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', v_count
        ))
        else null
      end
    )),
    case when v_sectioned then 'sectioned' else 'legacy' end,
    case when v_sectioned then 'A' else null end,
    case when v_sectioned then v_expires else null end,
    null,
    case when v_sectioned then v_a_mins else null end,
    case when v_sectioned then v_b_mins else null end,
    v_follow_on
  )
  returning id into v_attempt;

  -- Paired starts capture the Objective paper only; a scoped start captures only its
  -- section; native mixed captures both but the payload shows the active section.
  for v_row in
    select epq.question_id, epq.source_number, epq.marks, q.question_type
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
      and (v_required is null or epq.question_id=any(v_required))
    order by epq.display_order
  loop
    if v_paired and v_row.question_type = 'theory' then
      continue;
    end if;
    if v_scope is not null
       and (case when v_row.question_type = 'theory' then 'theory' else 'objective' end) <> v_scope then
      continue;
    end if;
    if v_row.question_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if not v_paired and v_order is distinct from v_count then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  if v_type = 'theory' and v_paper.question_selection_rule = 'answer_any' then
    update public.attempt_questions
    set selected_for_submission = false
    where attempt_id = v_attempt;
  elsif v_type = 'theory' and v_paper.question_selection_rule = 'required_plus_any' then
    update public.attempt_questions aq
    set selected_for_submission = aq.question_id::text in (
      select value from jsonb_array_elements_text(coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb))
    )
    where aq.attempt_id = v_attempt;
  end if;

  perform public.ranking_freeze_attempt(v_attempt);
  return public.student_learning_payload(v_attempt);
exception
  when unique_violation then
    select id into v_existing
    from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return public.student_learning_payload(v_existing);
    end if;
    raise;
end;
$$;

-- Freeze supplemental material privately alongside the marking inputs. Match
-- approved sources only when the paper and topic supply an exact scope.
alter table public.theory_attempt_marking_inputs add column academic_context jsonb;
create function public.theory_freeze_academic_context()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  select (
    select jsonb_agg(jsonb_build_object('title', matched.title, 'text', matched.body))
    from (
      select k.document_title as title, left(sec.body_text,1000) as body
      from public.tutor_knowledge_sources k
      join public.tutor_knowledge_versions ver on ver.source_id=k.id and ver.status='approved'
      join public.tutor_knowledge_sections sec on sec.version_id=ver.id
      where k.subject_id=q.subject_id and k.country_code=p.country_code
        and k.curriculum_code='wassce' and lower(p.examination)='wassce'
        and k.level_code='shs' and k.language_code='en' and k.resource_kind='syllabus_objective'
        and lower(btrim(sec.section_label))=lower(btrim(t.name))
      order by k.id, sec.section_order
      limit 2
    ) matched
  ) into new.academic_context
  from public.attempt_questions aq
  join public.exam_attempts a on a.id=aq.attempt_id
  join public.questions q on q.id=aq.question_id
  join public.topics t on t.id=q.topic_id
  join public.exam_papers p on p.id=case when a.follow_on_paper_id is not null then a.follow_on_paper_id else a.exam_paper_id end
  where aq.id=new.attempt_question_id;
  return new;
end;
$$;
revoke all on function public.theory_freeze_academic_context() from public, anon, authenticated;
create trigger theory_freeze_academic_context before insert on public.theory_attempt_marking_inputs
for each row execute function public.theory_freeze_academic_context();

create function public.theory_attach_job_context()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_context jsonb;
  v_passage text;
begin
  if new.status <> 'queued' then return new; end if;
  select ap.body, i.academic_context into v_passage, v_context
  from public.attempt_questions aq
  left join public.attempt_passages ap on ap.attempt_id=aq.attempt_id
    and ap.passage_id::text=aq.question_snapshot->>'passageId'
  left join public.theory_attempt_marking_inputs i on i.attempt_question_id=aq.id
  where aq.id=new.attempt_question_id and aq.attempt_id=new.attempt_id;
  new.snapshot := new.snapshot || jsonb_strip_nulls(jsonb_build_object(
    'academicContext', v_context,
    'passage', case when char_length(v_passage) <= 16000 then v_passage end,
    'passageTooLong', case when char_length(v_passage) > 16000 then true end
  ));
  return new;
end;
$$;
revoke all on function public.theory_attach_job_context() from public, anon, authenticated;
create trigger theory_attach_job_context before insert on public.theory_auto_jobs
for each row execute function public.theory_attach_job_context();
