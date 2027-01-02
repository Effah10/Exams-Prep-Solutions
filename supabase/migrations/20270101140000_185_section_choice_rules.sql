-- 185: section choice rules for every subject, and one operation to save them.
--
-- Papers such as "Section A: answer one, Section B: answer three" could not be enforced,
-- because only one optional section was supported. The rule and counts are unchanged; a
-- paper with several optional sections also records which questions belong to each one.
-- Existing papers and attempts have no groups and behave exactly as before.

create function public.exam_selection_group_issues(p_rule text, p_config jsonb, p_members uuid[])
returns text[] language plpgsql immutable set search_path = '' as $$
declare v_ids text[]; v_picks integer;
begin
  if p_rule not in ('answer_any', 'required_plus_any') or jsonb_typeof(p_config -> 'groups') is distinct from 'array'
     or jsonb_array_length(p_config -> 'groups') not between 2 and 20 or exists (
       select 1 from jsonb_array_elements(p_config -> 'groups') g
       where jsonb_typeof(g -> 'questionIds') is distinct from 'array' or jsonb_typeof(g -> 'pick') is distinct from 'number'
         or (g ->> 'pick') !~ '^\d{1,3}$'
         or (g ->> 'pick')::integer not between 1 and jsonb_array_length(g -> 'questionIds')
     ) then
    return array['selection_config_invalid'];
  end if;
  select array_agg(id), sum((g ->> 'pick')::integer) filter (where n = 1) into v_ids, v_picks
  from jsonb_array_elements(p_config -> 'groups') g, jsonb_array_elements_text(g -> 'questionIds') with ordinality q(id, n);
  if p_rule = 'required_plus_any' then
    v_ids := v_ids || array(select jsonb_array_elements_text(p_config -> 'requiredQuestionIds'));
  end if;
  -- Every question on the paper belongs to exactly one section.
  if cardinality(v_ids) <> cardinality(p_members) or exists (select 1 from unnest(p_members) m where m::text <> all (v_ids)) then
    return array['selection_required_missing'];
  end if;
  if v_picks::text is distinct from p_config ->> (case p_rule when 'answer_any' then 'count' else 'additionalCount' end) then
    return array['selection_count_invalid'];
  end if;
  return '{}';
end;
$$;

-- Scoring already understands sections. This describes the frozen choice in that form.
create function public.theory_selection_sections(p_snapshot jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p_snapshot -> 'questionSelectionConfig' -> 'groups') is distinct from 'array'
      then coalesce(p_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
    else jsonb_build_object('mode', 'sections', 'sections', (
      select jsonb_agg(section) from (
        select jsonb_build_object('pick', 1, 'questionIds', jsonb_build_array(id)) as section
        from jsonb_array_elements_text(coalesce(p_snapshot -> 'questionSelectionConfig' -> 'requiredQuestionIds', '[]'::jsonb)) id
        union all
        select jsonb_build_object('pick', g -> 'pick', 'questionIds', g -> 'questionIds')
        from jsonb_array_elements(p_snapshot -> 'questionSelectionConfig' -> 'groups') g
      ) sections))
  end;
$$;

CREATE OR REPLACE FUNCTION public.exam_paper_selection_issues(p_paper_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paper public.exam_papers%rowtype;
  v_members integer := 0;
  v_member_ids uuid[] := '{}';
  v_rule text;
  v_config jsonb;
  v_count integer;
  v_additional integer;
  v_required uuid[] := '{}';
  v_raw_count integer := 0;
  v_distinct integer := 0;
  v_on_paper integer := 0;
  v_issues text[] := '{}';
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found or v_paper.paper_type is distinct from 'theory' then
    return '{}';
  end if;

  v_rule := nullif(trim(v_paper.question_selection_rule), '');
  if v_rule is null then
    return '{}';
  end if;
  if v_rule not in ('answer_all', 'answer_any', 'required_plus_any') then
    return array['unsupported_selection_rule'];
  end if;

  select count(*)::integer, coalesce(array_agg(epq.question_id), '{}'::uuid[])
    into v_members, v_member_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  v_config := v_paper.question_selection_config;

  if v_rule = 'answer_all' then
    if v_config is not null and v_config <> '{}'::jsonb then
      v_issues := array_append(v_issues, 'selection_config_invalid');
    end if;
    return v_issues;
  end if;

  if v_config is null or jsonb_typeof(v_config) is distinct from 'object' then
    return array['selection_config_invalid'];
  end if;

  if v_config ? 'groups' then
    v_issues := public.exam_selection_group_issues(v_rule, v_config, v_member_ids);
    if cardinality(v_issues) > 0 then return v_issues; end if;
  end if;

  if v_rule = 'answer_any' then
    begin
      v_count := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return array['selection_count_invalid'];
    end;
    if v_count is null or v_count < 1 or v_count > v_members then
      v_issues := array_append(v_issues, 'selection_count_invalid');
    end if;
    return v_issues;
  end if;

  if jsonb_typeof(v_config -> 'requiredQuestionIds') is distinct from 'array' then
    return array['selection_required_missing'];
  end if;

  v_raw_count := jsonb_array_length(v_config -> 'requiredQuestionIds');
  begin
    select coalesce(array_agg(value::uuid), '{}'::uuid[])
      into v_required
    from jsonb_array_elements_text(v_config -> 'requiredQuestionIds') as value;
  exception
    when invalid_text_representation then
      return array['selection_required_missing'];
  end;

  if cardinality(v_required) is distinct from v_raw_count or cardinality(v_required) < 1 then
    v_issues := array_append(v_issues, 'selection_required_missing');
  end if;

  select count(distinct required_id)::integer
    into v_distinct
  from unnest(v_required) as required_id;
  if v_distinct is distinct from cardinality(v_required) then
    v_issues := array_append(v_issues, 'selection_required_duplicate');
  end if;

  select count(distinct required_id)::integer
    into v_on_paper
  from unnest(v_required) as required_id
  where required_id = any(v_member_ids);
  if v_on_paper is distinct from v_distinct then
    v_issues := array_append(v_issues, 'selection_required_missing');
  end if;

  begin
    v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
  exception
    when invalid_text_representation then
      v_additional := null;
  end;
  if v_additional is null or v_additional < 1 or v_additional > greatest(v_members - v_on_paper, 0) then
    v_issues := array_append(v_issues, 'selection_additional_invalid');
  end if;
  if coalesce(cardinality(v_required), 0) + coalesce(v_additional, 0) > v_members then
    v_issues := array_append(v_issues, 'selection_total_exceeds');
  end if;
  return v_issues;
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_paper_structure_issue(p_attempt_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    public.theory_selection_sections(paper_snapshot)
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
      select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
        into v_pool_min, v_pool_max, v_pool_n
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
        and aq.question_id::text = any (v_ids)
        and public.theory_effective_maximum(aq.id) is not null;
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
    select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and public.theory_effective_maximum(aq.id) is not null;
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
    select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text <> all (v_required_ids)
      and public.theory_effective_maximum(aq.id) is not null;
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
$function$;

CREATE OR REPLACE FUNCTION public.theory_paper_structure_maximum(p_attempt_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    public.theory_selection_sections(paper_snapshot)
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
      select min(public.theory_effective_maximum(aq.id)), count(*)::integer
        into v_common, v_count
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
        and aq.question_id::text = any (v_ids)
        and public.theory_effective_maximum(aq.id) is not null;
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
    select coalesce(sum(public.theory_effective_maximum(aq.id)), 0) into v_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective';
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule = 'answer_any' then
    v_count := (v_config ->> 'count')::integer;
    select min(public.theory_effective_maximum(aq.id)) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and public.theory_effective_maximum(aq.id) is not null;
    return v_count * v_common;
  end if;

  if v_rule = 'required_plus_any' then
    v_additional := (v_config ->> 'additionalCount')::integer;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;

    select coalesce(sum(public.theory_effective_maximum(aq.id)), 0) into v_required_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text = any (v_required_ids);

    if v_additional = 0 then
      return case when v_required_sum > 0 then v_required_sum else null end;
    end if;

    select min(public.theory_effective_maximum(aq.id)) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text <> all (v_required_ids)
      and public.theory_effective_maximum(aq.id) is not null;
    return v_required_sum + (v_additional * v_common);
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_paper_awarded_total(p_attempt_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    public.theory_selection_sections(paper_snapshot)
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
        where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.question_id::text = any (v_ids)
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
        where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
          and aq.question_id::text = any (v_ids)
          and aq.selected_for_submission
        order by 1 desc, aq.display_order
        limit v_pick
      ) q;
      -- Unfilled required picks contribute 0; denominator still uses pick Ã— marks.
      v_awarded := v_awarded + coalesce(v_section_awarded, 0);
    end loop;
    return v_awarded;
  end if;

  if v_rule in ('answer_all', '') then
    select coalesce(sum(m.marks_awarded), 0) into v_awarded
    from public.attempt_questions aq
    join public.theory_assessment_marks m on m.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text = any (v_required_ids)
      and aq.selected_for_submission;

    if v_additional > 0 then
      select coalesce(sum(q.marks), 0) into v_optional
      from (
        select coalesce((
          select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = aq.id
        ), 0) as marks
        from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
$function$;

CREATE OR REPLACE FUNCTION public.student_theory_selection_ready(p_attempt_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule text;
  v_config jsonb;
  v_selected integer;
  v_required_total integer;
  v_required_selected integer;
  v_optional_selected integer;
  v_additional integer;
  v_target integer;
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb)
  into v_rule, v_config
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return false;
  end if;

  select count(*) filter (where selected_for_submission)::integer
    into v_selected
  from public.attempt_questions
  where attempt_id = p_attempt_id;

  if v_rule in ('answer_all', '') then
    return not exists (
      select 1 from public.attempt_questions
      where attempt_id = p_attempt_id and not selected_for_submission
    );
  end if;

  -- Several optional sections: each one needs its own number of chosen questions.
  if jsonb_typeof(v_config -> 'groups') = 'array' then
    return not exists (
      select 1 from jsonb_array_elements(v_config -> 'groups') g
      where (g ->> 'pick')::integer is distinct from (
        select count(*)::integer from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id and aq.selected_for_submission and (g -> 'questionIds') ? aq.question_id::text)
    ) and not exists (
      select 1 from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id and not aq.selected_for_submission
        and coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb) ? aq.question_id::text
    );
  end if;

  if v_rule = 'answer_any' then
    begin
      v_target := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return false;
    end;
    return v_target is not null and v_selected = v_target;
  end if;

  if v_rule = 'required_plus_any' then
    begin
      v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
    exception
      when invalid_text_representation then
        return false;
    end;
    select count(*)::integer into v_required_total
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb));
    select
      count(*) filter (
        where aq.selected_for_submission
          and aq.question_id::text in (
            select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
          )
      )::integer,
      count(*) filter (
        where aq.selected_for_submission
          and aq.question_id::text not in (
            select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
          )
      )::integer
    into v_required_selected, v_optional_selected
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id;
    return v_additional is not null
      and v_required_selected = v_required_total
      and v_optional_selected = v_additional;
  end if;

  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_learning_set_theory_selection(p_attempt_id uuid, p_attempt_question_id uuid, p_selected boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_rule text;
  v_config jsonb;
  v_required boolean := false;
  v_selected integer;
  v_limit integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_selected is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  v_uid := public.student_practice_assert_access();
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id and student_id = v_uid
  for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode is distinct from 'past_paper'
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id
  for update;
  if not found then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  v_rule := coalesce(v_attempt.paper_snapshot ->> 'questionSelectionRule', 'answer_all');
  v_config := coalesce(v_attempt.paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb);
  if v_rule in ('answer_all', '') then
    raise exception 'THEORY_SELECTION_LOCKED' using errcode = 'P0001';
  end if;

  v_required := v_rule = 'required_plus_any' and v_question.question_id::text in (
    select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
  );
  if v_required and not p_selected then
    raise exception 'THEORY_SELECTION_REQUIRED' using errcode = 'P0001';
  end if;

  select count(*) filter (where selected_for_submission)::integer
    into v_selected
  from public.attempt_questions
  where attempt_id = p_attempt_id;

  if v_rule = 'answer_any' then
    v_limit := nullif(v_config ->> 'count', '')::integer;
  else
    v_limit := coalesce(jsonb_array_length(v_config -> 'requiredQuestionIds'), 0)
      + coalesce(nullif(v_config ->> 'additionalCount', '')::integer, 0);
  end if;
  if v_limit is null or v_limit < 1 then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;
  if p_selected and not v_question.selected_for_submission and v_selected >= v_limit then
    raise exception 'THEORY_SELECTION_LIMIT' using errcode = 'P0001';
  end if;

  if p_selected and not v_question.selected_for_submission and jsonb_typeof(v_config -> 'groups') = 'array' and exists (
    select 1 from jsonb_array_elements(v_config -> 'groups') g
    where (g -> 'questionIds') ? v_question.question_id::text
      and (g ->> 'pick')::integer <= (
        select count(*) from public.attempt_questions aq
        where aq.attempt_id = p_attempt_id and aq.selected_for_submission and (g -> 'questionIds') ? aq.question_id::text)
  ) then
    raise exception 'THEORY_SELECTION_LIMIT' using errcode = 'P0001';
  end if;

  if v_question.selected_for_submission is distinct from p_selected then
    update public.attempt_questions
    set selected_for_submission = p_selected
    where id = v_question.id;
    v_selected := v_selected + case when p_selected then 1 else -1 end;
  end if;

  return jsonb_build_object(
    'selected', p_selected,
    'required', v_required,
    'selectedCount', v_selected,
    'limit', v_limit
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_start_past_paper(p_paper_id uuid, p_client_request_id uuid, p_follow_on_theory_paper_id uuid DEFAULT NULL::uuid, p_scope text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          'groups', v_paper.question_selection_config -> 'groups',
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
          'groups', v_paper.question_selection_config -> 'groups',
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_apply_exam_structure_selection(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_section jsonb;
  v_optional jsonb := '[]'::jsonb;
  v_required uuid[];
  v_optional_ids uuid[];
  v_all uuid[];
  v_pick integer;
  v_rule text;
  v_config jsonb;
  v_issues text[];
  v_groups jsonb := '[]'::jsonb;
  v_picks integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_paper.paper_type is distinct from 'theory' then
    raise exception 'STRUCTURE_SELECTION_THEORY_ONLY' using errcode = '22023';
  end if;
  if v_paper.structure is null then
    raise exception 'EXAM_STRUCTURE_MISSING' using errcode = '22023';
  end if;

  for v_section in
    select s.value
    from jsonb_array_elements(v_paper.structure -> 'parts') p,
         jsonb_array_elements(p.value -> 'sections') s
  loop
    if coalesce(v_section -> 'rule' ->> 'mode', 'all') = 'choose' then
      v_optional := v_optional || jsonb_build_array(v_section);
    end if;
  end loop;
  select coalesce(array_agg(epq.question_id order by epq.display_order), '{}') into v_all
  from public.exam_paper_questions epq where epq.paper_id = p_paper_id;
  if cardinality(v_all) = 0 then
    raise exception 'STRUCTURE_SELECTION_NO_QUESTIONS' using errcode = '22023';
  end if;

  if jsonb_array_length(v_optional) = 0 then
    v_rule := 'answer_all';
    v_config := '{}'::jsonb;
  else
    v_optional_ids := '{}';
    for v_section in select value from jsonb_array_elements(v_optional) loop
      v_pick := floor((v_section -> 'rule' ->> 'pick')::numeric)::integer;
      select coalesce(array_agg(epq.question_id order by epq.display_order), '{}') into v_required
      from public.exam_paper_questions epq
      where epq.paper_id = p_paper_id
        and epq.source_number between (v_section ->> 'from')::integer and (v_section ->> 'to')::integer;
      if cardinality(v_required) < v_pick then
        raise exception 'STRUCTURE_SELECTION_INCOMPLETE' using errcode = '22023',
          detail = format('Optional section has %s question(s); %s must be chosen.', cardinality(v_required), v_pick);
      end if;
      v_optional_ids := v_optional_ids || v_required;
      v_picks := v_picks + v_pick;
      v_groups := v_groups || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'label', v_section ->> 'label', 'pick', v_pick, 'questionIds', to_jsonb(v_required))));
    end loop;
    v_pick := v_picks;
    select coalesce(array_agg(id), '{}') into v_required
    from unnest(v_all) id where id <> all (v_optional_ids);
    if cardinality(v_required) = 0 then
      v_rule := 'answer_any';
      v_config := jsonb_build_object('count', v_pick);
    else
      v_rule := 'required_plus_any';
      v_config := jsonb_build_object('requiredQuestionIds', to_jsonb(v_required), 'additionalCount', v_pick);
    end if;
    -- One optional section is already described by the counts above.
    if jsonb_array_length(v_groups) > 1 then
      v_config := v_config || jsonb_build_object('groups', v_groups);
    end if;
  end if;

  update public.exam_papers
  set question_selection_rule = v_rule,
      question_selection_config = v_config,
      updated_by = v_uid,
      updated_at = now()
  where id = p_paper_id;

  -- Printed per-question marks fill gaps only; marks already recorded are never overwritten.
  update public.exam_paper_questions epq
  set marks = (s.value ->> 'questionMarks')::numeric
  from jsonb_array_elements(v_paper.structure -> 'parts') p,
       jsonb_array_elements(p.value -> 'sections') s
  where epq.paper_id = p_paper_id
    and epq.marks is null
    and s.value ? 'questionMarks'
    and epq.source_number between (s.value ->> 'from')::integer and (s.value ->> 'to')::integer;

  v_issues := public.exam_paper_selection_issues(p_paper_id);
  if cardinality(v_issues) > 0 then
    raise exception 'STRUCTURE_SELECTION_INVALID' using errcode = '22023', detail = array_to_string(v_issues, ',');
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'exam_paper_structure_selection_applied', 'exam_papers', p_paper_id, jsonb_build_object(
    'from', jsonb_build_object('rule', v_paper.question_selection_rule, 'config', v_paper.question_selection_config),
    'to', jsonb_build_object('rule', v_rule, 'config', v_config)
  ));

  return jsonb_build_object('rule', v_rule, 'config', v_config);
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_subject_papers(p_subject_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_reason text;
  v_count integer;
  v_answer_count integer;
  v_total_marks numeric;
  v_rule text;
  v_config jsonb;
  v_additional integer;
  v_required_ids text[];
  v_pool_min numeric;
  v_pool_max numeric;
  v_req_sum numeric;
begin
  v_uid := public.student_learning_active_student();
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'entitled', public.has_active_entitlement(v_uid), 'papers', '[]'::jsonb);
  end if;

  for v_row in
    select p.id, p.title, p.year, p.paper_type, p.duration_minutes, p.instructions, p.paper_number,
           p.question_selection_rule, coalesce(p.question_selection_config, '{}'::jsonb) as question_selection_config
    from public.exam_papers p
    where p.subject_id = p_subject_id
      and p.status = 'published'
    order by p.year desc nulls last, p.paper_number nulls last, p.created_at
  loop
    v_reason := public.student_past_paper_reason(v_row.id);
    select count(*)::integer into v_count from public.exam_paper_questions epq where epq.paper_id = v_row.id;
    v_rule := coalesce(v_row.question_selection_rule, 'answer_all');
    v_config := v_row.question_selection_config;
    v_answer_count := v_count;
    v_total_marks := null;
    v_additional := null;
    v_req_sum := 0;
    v_required_ids := '{}'::text[];

    if v_row.paper_type = 'theory' then
      if v_rule in ('answer_all', '') then
        select coalesce(sum(epq.marks), 0) into v_total_marks
        from public.exam_paper_questions epq where epq.paper_id = v_row.id;
        v_answer_count := v_count;
      elsif v_rule = 'answer_any' then
        begin
          v_answer_count := nullif(v_config ->> 'count', '')::integer;
        exception when invalid_text_representation then
          v_answer_count := null;
        end;
        select min(epq.marks), max(epq.marks) into v_pool_min, v_pool_max
        from public.exam_paper_questions epq where epq.paper_id = v_row.id and epq.marks is not null;
        if v_answer_count is not null and v_pool_min is not null and v_pool_min = v_pool_max then
          v_total_marks := v_answer_count * v_pool_min;
        else
          v_total_marks := null;
        end if;
      elsif v_rule = 'required_plus_any' then
        begin
          v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
        exception when invalid_text_representation then
          v_additional := null;
        end;
        select coalesce(array_agg(value), '{}'::text[])
          into v_required_ids
        from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
        if v_additional is not null then
          v_answer_count := coalesce(array_length(v_required_ids, 1), 0) + v_additional;
          select coalesce(sum(epq.marks), 0) into v_req_sum
          from public.exam_paper_questions epq
          where epq.paper_id = v_row.id and epq.question_id::text = any (v_required_ids);
          select min(epq.marks), max(epq.marks) into v_pool_min, v_pool_max
          from public.exam_paper_questions epq
          where epq.paper_id = v_row.id
            and epq.question_id::text <> all (v_required_ids)
            and epq.marks is not null;
          if v_additional = 0 then
            v_total_marks := nullif(v_req_sum, 0);
          elsif v_pool_min is not null and v_pool_min = v_pool_max then
            v_total_marks := v_req_sum + (v_additional * v_pool_min);
          else
            v_total_marks := null;
          end if;
        else
          v_answer_count := null;
          v_total_marks := null;
        end if;
      end if;
    else
      v_answer_count := v_count;
      v_total_marks := v_count;
    end if;

    if v_row.paper_type = 'theory' and v_config ? 'groups' then
      select case when bool_and(g.low = g.high) then coalesce(v_req_sum, 0) + sum(g.pick * g.low) end into v_total_marks
      from (
        select (x.value ->> 'pick')::integer as pick, min(epq.marks) as low, max(epq.marks) as high
        from jsonb_array_elements(v_config -> 'groups') with ordinality x(value, n)
        join public.exam_paper_questions epq on epq.paper_id = v_row.id and (x.value -> 'questionIds') ? epq.question_id::text
        group by x.n, x.value
      ) g;
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'title', v_row.title,
      'year', v_row.year,
      'paperType', v_row.paper_type,
      'paperNumber', v_row.paper_number,
      'durationMinutes', v_row.duration_minutes,
      'instructions', v_row.instructions,
      'questionCount', v_count,
      'answerCount', v_answer_count,
      'totalMarks', v_total_marks,
      'questionSelectionRule', v_rule,
      'startable', v_reason is null,
      'reason', v_reason
    ));
  end loop;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items
  );
end;
$function$;

-- One save for instructions, sections and the answer rule, so they cannot disagree.
create function public.admin_save_exam_sections(p_paper_id uuid, p_updated_at timestamptz, p_instructions text, p_structure jsonb)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_paper public.exam_papers%rowtype; v_applied boolean := false; v_text text := nullif(btrim(coalesce(p_instructions, '')), '');
begin
  if not public.admin_has_permission('content.edit') then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.updated_at is distinct from p_updated_at then raise exception 'PAPER_CONFLICT' using errcode = 'P0001'; end if;
  if char_length(coalesce(v_text, '')) > 4000 then raise exception 'EXAM_STRUCTURE_INVALID' using errcode = '22023', detail = 'structure_text_too_long'; end if;
  -- Checks the status, publish permission and structure.
  perform public.admin_set_exam_paper_profile(p_paper_id, p_structure, v_paper.candidate_category, v_paper.exam_version);
  update public.exam_papers set instructions = v_text where id = p_paper_id;
  if v_paper.paper_type = 'theory' and p_structure is not null then
    begin
      perform public.admin_apply_exam_structure_selection(p_paper_id);
      v_applied := true;
    exception when sqlstate '22023' then
      -- A draft may be described before all of its questions are added; publishing still needs the rule.
      if v_paper.status = 'published' or sqlerrm not in ('STRUCTURE_SELECTION_INCOMPLETE', 'STRUCTURE_SELECTION_NO_QUESTIONS') then raise; end if;
      update public.exam_papers set question_selection_rule = null, question_selection_config = null where id = p_paper_id;
    end;
  end if;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'exam_paper_sections_saved', 'exam_papers', p_paper_id, jsonb_build_object(
    'fromInstructions', v_paper.instructions, 'fromStructure', v_paper.structure, 'ruleApplied', v_applied));
  return jsonb_build_object('ruleApplied', v_applied);
end;
$$;

revoke all on function public.exam_selection_group_issues(text, jsonb, uuid[]), public.theory_selection_sections(jsonb) from public, anon, authenticated;
revoke all on function public.admin_save_exam_sections(uuid, timestamptz, text, jsonb) from public, anon;
grant execute on function public.admin_save_exam_sections(uuid, timestamptz, text, jsonb) to authenticated;
