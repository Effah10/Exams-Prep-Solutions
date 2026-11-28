-- Prefer frozen markingScheme.selection (including sections) when computing theory
-- paper structure maximum and awarded totals. Unselected section questions stay out
-- of the denominator; pick × equal marks is the saved maximum.
-- Also align exam_paper_readiness with AI theory marking: missing manual guides on
-- mixed/theory papers are not ineligible when ai_theory_marking is on (same rule as
-- exam_paper_publication_check).
-- theory_paper_structure_issue / maximum / awarded_total are internal (service_role +
-- SECURITY DEFINER callers only). Students read results via student_attempt_score_breakdown
-- ownership and release checks — same pattern as attempt_marking_score_breakdown in 123.

create or replace function public.exam_paper_readiness(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_member_count integer;
  v_ineligible integer;
  v_order_ok boolean;
  v_referenced boolean;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
  v_attention jsonb := '[]'::jsonb;
  v_ai_theory boolean := false;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;
  v_ai_theory := coalesce(v_paper.ai_theory_marking, false);

  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;
  if v_paper.paper_type = 'theory' then
    if v_paper.expected_question_count is null then
      v_missing := array_append(v_missing, 'expected_question_count');
    end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null then
      v_missing := array_append(v_missing, 'question_selection_rule');
    else
      v_issues := v_issues || public.exam_paper_selection_issues(p_paper_id);
    end if;
  end if;

  select count(*)::integer into v_member_count
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_order_ok := public.exam_paper_display_order_ok(p_paper_id);

  if v_member_count = 0 then
    v_issues := array_append(v_issues, 'no_questions');
  elsif not v_order_ok then
    v_issues := array_append(v_issues, 'display_order_gaps');
  end if;
  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  elsif v_paper.paper_type is distinct from 'theory'
     and v_paper.expected_question_count is null
     and v_member_count > 0
     and not v_paper.questions_confirmed then
    v_issues := array_append(v_issues, 'confirm_questions');
  end if;

  select count(*)::integer,
         coalesce(jsonb_agg(epq.question_id order by epq.display_order), '[]'::jsonb)
    into v_ineligible, v_attention
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  join public.subjects s on s.id = q.subject_id
  left join public.topics t on t.id = q.topic_id
  where epq.paper_id = p_paper_id
    and (
      q.subject_id <> v_paper.subject_id
      or q.status <> 'published'
      or not s.is_active
      or (q.topic_id is not null and not coalesce(t.is_active, false))
      or (v_paper.paper_type = 'objective' and q.question_type <> 'objective')
      or (v_paper.paper_type = 'theory' and q.question_type <> 'theory')
      or v_paper.paper_type = 'practical'
      or (
        q.question_type = 'objective'
        and (
          nullif(trim(q.explanation), '') is null
          or (select count(*) from public.question_options qo where qo.question_id = q.id) < 2
          or (select count(*) from public.question_options qo where qo.question_id = q.id and qo.is_correct) <> 1
        )
      )
      or (
        q.question_type = 'theory'
        and v_paper.paper_type = 'theory'
        and not public.theory_question_is_deliverable(q.id)
      )
      or (
        q.question_type = 'theory'
        and v_paper.paper_type is distinct from 'theory'
        and not v_ai_theory
        and (
          nullif(trim(q.model_answer), '') is null
          or not exists (select 1 from public.theory_marking_points mp where mp.question_id = q.id)
        )
      )
    );

  if v_ineligible > 0 then v_issues := array_append(v_issues, 'ineligible_questions'); end if;
  v_referenced := public.exam_paper_is_referenced(p_paper_id);

  return jsonb_build_object(
    'ready', cardinality(v_missing) = 0 and cardinality(v_issues) = 0,
    'missingDetails', to_jsonb(v_missing),
    'issues', to_jsonb(v_issues),
    'memberCount', v_member_count,
    'ineligibleCount', v_ineligible,
    'expectedQuestionCount', v_paper.expected_question_count,
    'questionsConfirmed', v_paper.questions_confirmed,
    'referenced', v_referenced,
    'attentionQuestionIds', v_attention,
    'deleteBlocker', case
      when v_paper.status = 'published' then 'published'
      when v_referenced then 'referenced'
      when v_paper.status = 'archived' then 'archived'
      else null
    end
  );
end;
$$;

revoke all on function public.exam_paper_readiness(uuid) from public, anon, authenticated;
grant execute on function public.exam_paper_readiness(uuid) to authenticated, service_role;

comment on function public.exam_paper_readiness(uuid) is
  'Paper publish readiness. When ai_theory_marking is on, missing mixed-paper model answers or marking points do not make theory members ineligible.';


create or replace function public.theory_paper_structure_issue(p_attempt_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_config jsonb;
  v_sel jsonb;
  v_section jsonb;
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_pool_min numeric;
  v_pool_max numeric;
  v_pool_n integer;
  v_pick integer;
  v_ids text[];
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb),
    coalesce(paper_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
  into v_rule, v_config, v_sel
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return 'paper_structure_invalid';
  end if;

  if coalesce(v_sel ->> 'mode', '') = 'sections' then
    for v_section in select value from jsonb_array_elements(coalesce(v_sel -> 'sections', '[]'::jsonb))
    loop
      select coalesce(array_agg(value), '{}'::text[])
        into v_ids
      from jsonb_array_elements_text(coalesce(v_section -> 'questionIds', '[]'::jsonb)) as value;
      select min(aq.maximum_marks), max(aq.maximum_marks), count(*)::integer
        into v_pool_min, v_pool_max, v_pool_n
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id
        and aq.question_id::text = any (v_ids)
        and aq.maximum_marks is not null;
      if v_pool_n = 0 then
        continue; -- section not present on this attempt (e.g. objective-only)
      end if;
      begin
        v_pick := nullif(v_section ->> 'pick', '')::integer;
      exception
        when invalid_text_representation then
          return 'paper_structure_invalid';
      end;
      if v_pick is null or v_pick < 1 then
        return 'paper_structure_invalid';
      end if;
      if v_pool_n < v_pick or v_pool_min is null then
        return 'paper_structure_invalid';
      end if;
      if v_pool_min is distinct from v_pool_max then
        return 'unequal_question_marks';
      end if;
    end loop;
    return null;
  end if;

  if v_rule in ('answer_all', '') then
    return null;
  end if;

  if v_rule = 'answer_any' then
    begin
      v_count := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return 'paper_structure_invalid';
    end;
    if v_count is null or v_count < 1 then
      return 'paper_structure_invalid';
    end if;
    select min(aq.maximum_marks), max(aq.maximum_marks), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.maximum_marks is not null;
    if v_pool_n < v_count or v_pool_min is null then
      return 'paper_structure_invalid';
    end if;
    if v_pool_min is distinct from v_pool_max then
      return 'unequal_question_marks';
    end if;
    return null;
  end if;

  if v_rule = 'required_plus_any' then
    begin
      v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
    exception
      when invalid_text_representation then
        return 'paper_structure_invalid';
    end;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
    if v_additional is null or v_additional < 0 then
      return 'paper_structure_invalid';
    end if;
    if v_additional = 0 then
      return null;
    end if;
    select min(aq.maximum_marks), max(aq.maximum_marks), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.question_id::text <> all (v_required_ids)
      and aq.maximum_marks is not null;
    if v_pool_n < v_additional or v_pool_min is null then
      return 'paper_structure_invalid';
    end if;
    if v_pool_min is distinct from v_pool_max then
      return 'unequal_question_marks';
    end if;
    return null;
  end if;

  return 'paper_structure_invalid';
end;
$$;

revoke all on function public.theory_paper_structure_issue(uuid) from public, anon, authenticated;
grant execute on function public.theory_paper_structure_issue(uuid) to service_role;

comment on function public.theory_paper_structure_issue(uuid) is
  'Internal frozen selection-structure diagnostics. Callable only by trusted SECURITY DEFINER paths and service_role.';

create or replace function public.theory_paper_structure_maximum(p_attempt_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_config jsonb;
  v_sel jsonb;
  v_section jsonb;
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_required_sum numeric := 0;
  v_common numeric;
  v_sum numeric := 0;
  v_issue text;
  v_pick integer;
  v_ids text[];
begin
  v_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_issue is not null then
    return null;
  end if;

  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb),
    coalesce(paper_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
  into v_rule, v_config, v_sel
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return null;
  end if;

  if coalesce(v_sel ->> 'mode', '') = 'sections' then
    for v_section in select value from jsonb_array_elements(coalesce(v_sel -> 'sections', '[]'::jsonb))
    loop
      select coalesce(array_agg(value), '{}'::text[])
        into v_ids
      from jsonb_array_elements_text(coalesce(v_section -> 'questionIds', '[]'::jsonb)) as value;
      select min(aq.maximum_marks), count(*)::integer
        into v_common, v_count
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id
        and aq.question_id::text = any (v_ids)
        and aq.maximum_marks is not null;
      if coalesce(v_count, 0) = 0 then
        continue;
      end if;
      v_pick := least(coalesce(nullif(v_section ->> 'pick', '')::integer, 0), v_count);
      if v_pick < 1 or v_common is null then
        return null;
      end if;
      v_sum := v_sum + (v_pick * v_common);
    end loop;
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule in ('answer_all', '') then
    select coalesce(sum(aq.maximum_marks), 0) into v_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id;
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule = 'answer_any' then
    v_count := (v_config ->> 'count')::integer;
    select min(aq.maximum_marks) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.maximum_marks is not null;
    return v_count * v_common;
  end if;

  if v_rule = 'required_plus_any' then
    v_additional := (v_config ->> 'additionalCount')::integer;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;

    select coalesce(sum(aq.maximum_marks), 0) into v_required_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.question_id::text = any (v_required_ids);

    if v_additional = 0 then
      return case when v_required_sum > 0 then v_required_sum else null end;
    end if;

    select min(aq.maximum_marks) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.question_id::text <> all (v_required_ids)
      and aq.maximum_marks is not null;
    return v_required_sum + (v_additional * v_common);
  end if;

  return null;
end;
$$;

revoke all on function public.theory_paper_structure_maximum(uuid) from public, anon, authenticated;
grant execute on function public.theory_paper_structure_maximum(uuid) to service_role;

create or replace function public.theory_paper_awarded_total(p_attempt_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_config jsonb;
  v_sel jsonb;
  v_section jsonb;
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_awarded numeric := 0;
  v_optional numeric := 0;
  v_pick integer;
  v_ids text[];
  v_section_awarded numeric;
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb),
    coalesce(paper_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
  into v_rule, v_config, v_sel
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return 0;
  end if;

  if coalesce(v_sel ->> 'mode', '') = 'sections' then
    for v_section in select value from jsonb_array_elements(coalesce(v_sel -> 'sections', '[]'::jsonb))
    loop
      select coalesce(array_agg(value), '{}'::text[])
        into v_ids
      from jsonb_array_elements_text(coalesce(v_section -> 'questionIds', '[]'::jsonb)) as value;
      if not exists (
        select 1 from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id and aq.question_id::text = any (v_ids)
      ) then
        continue;
      end if;
      begin
        v_pick := nullif(v_section ->> 'pick', '')::integer;
      exception
        when invalid_text_representation then
          return 0;
      end;
      if v_pick is null or v_pick < 1 then
        return 0;
      end if;
      select coalesce(sum(q.marks), 0) into v_section_awarded
      from (
        select coalesce((
          select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = aq.id
        ), 0) as marks
        from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id
          and aq.question_id::text = any (v_ids)
          and aq.selected_for_submission
        order by 1 desc, aq.display_order
        limit v_pick
      ) q;
      -- Unfilled required picks contribute 0; denominator still uses pick × marks.
      v_awarded := v_awarded + coalesce(v_section_awarded, 0);
    end loop;
    return v_awarded;
  end if;

  if v_rule in ('answer_all', '') then
    select coalesce(sum(m.marks_awarded), 0) into v_awarded
    from public.attempt_questions aq
    join public.theory_assessment_marks m on m.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission;
    return v_awarded;
  end if;

  if v_rule = 'answer_any' then
    begin
      v_count := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return 0;
    end;
    if v_count is null or v_count < 1 then
      return 0;
    end if;
    select coalesce(sum(q.marks), 0) into v_awarded
    from (
      select coalesce((
        select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = aq.id
      ), 0) as marks
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id
        and aq.selected_for_submission
      order by aq.display_order
      limit v_count
    ) q;
    return v_awarded;
  end if;

  if v_rule = 'required_plus_any' then
    begin
      v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
    exception
      when invalid_text_representation then
        return 0;
    end;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
    if v_additional is null or v_additional < 0 then
      return 0;
    end if;

    select coalesce(sum(coalesce((
      select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = aq.id
    ), 0)), 0) into v_awarded
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.question_id::text = any (v_required_ids)
      and aq.selected_for_submission;

    if v_additional > 0 then
      select coalesce(sum(q.marks), 0) into v_optional
      from (
        select coalesce((
          select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = aq.id
        ), 0) as marks
        from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id
          and aq.selected_for_submission
          and aq.question_id::text <> all (v_required_ids)
        order by aq.display_order
        limit v_additional
      ) q;
      v_awarded := v_awarded + v_optional;
    end if;
    return v_awarded;
  end if;

  return 0;
end;
$$;

revoke all on function public.theory_paper_awarded_total(uuid) from public, anon, authenticated;
grant execute on function public.theory_paper_awarded_total(uuid) to service_role;

comment on function public.theory_paper_structure_maximum(uuid) is
  'Internal saved theory maximum from frozen markingScheme.selection (sections pick×marks) or legacy questionSelectionRule. Callable only by trusted SECURITY DEFINER paths and service_role; student results stay behind ownership and release checks.';
comment on function public.theory_paper_awarded_total(uuid) is
  'Internal awarded theory total under frozen scheme selection; unselected section questions do not count. Callable only by trusted SECURITY DEFINER paths and service_role; student results stay behind ownership and release checks.';
