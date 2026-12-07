-- 072 Theory mark-paper simplification.
-- One Mark paper action prepares guides (current policy v2), queues unfinished answers,
-- and retries eligible review jobs. Incomplete selection still releases against the
-- paper-structure denominator from the frozen selection rule (equal mark pools only;
-- unequal marks are a configuration issue, not an invented ceiling). Awarded totals
-- never let extra optionals replace omitted compulsory slots or inflate past the rule.
-- Historical marked assessments are never rewritten.
-- Does not edit 071.

-- ---------------------------------------------------------------------------
-- Paper-structure maximum (frozen selection rule; equal mark pools only)
-- ---------------------------------------------------------------------------

-- Returns a configuration issue code when the frozen paper cannot define a
-- structure maximum under its selection rule (for example unequal optional marks).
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
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_pool_min numeric;
  v_pool_max numeric;
  v_pool_n integer;
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb)
  into v_rule, v_config
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return 'paper_structure_invalid';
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
grant execute on function public.theory_paper_structure_issue(uuid) to authenticated, service_role;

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
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_required_sum numeric := 0;
  v_common numeric;
  v_sum numeric := 0;
  v_issue text;
begin
  v_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_issue is not null then
    return null;
  end if;

  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb)
  into v_rule, v_config
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return null;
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
grant execute on function public.theory_paper_structure_maximum(uuid) to authenticated, service_role;

-- Awarded total follows the frozen selection rule. Omitted required slots contribute 0
-- and cannot be replaced by extra optionals; excess selected answers do not inflate.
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
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_awarded numeric := 0;
  v_optional numeric := 0;
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb)
  into v_rule, v_config
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return 0;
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

    -- Required slots only: missing / unselected compulsory contributes 0 (never replaced).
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
    end if;
    return v_awarded + v_optional;
  end if;

  return 0;
end;
$$;

revoke all on function public.theory_paper_awarded_total(uuid) from public, anon, authenticated;
grant execute on function public.theory_paper_awarded_total(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Issues: selection_incomplete is informational only (not a release blocker)
-- ---------------------------------------------------------------------------

create or replace function public.theory_assessment_issues(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_issues jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_target jsonb;
  v_mark numeric;
  v_selected integer := 0;
  v_missing boolean;
  v_over boolean;
  v_structure_issue text;
begin
  -- Incomplete selection no longer blocks marking or release. Structure maximum
  -- covers missing required slots as zero. Keep nothing_selected only when there
  -- is also no structure maximum to score against.
  v_structure_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_structure_issue is not null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', v_structure_issue));
  end if;

  for v_row in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    if v_scheme ->> 'mode' = 'unconfigured' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'marks_not_configured', 'attemptQuestionId', v_row.id));
      continue;
    end if;
    if v_scheme ->> 'mode' = 'conflict' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'part_marks_conflict', 'attemptQuestionId', v_row.id));
    end if;
    v_missing := false;
    v_over := false;
    for v_target in select value from jsonb_array_elements(v_scheme -> 'targets') loop
      select m.marks_awarded into v_mark
      from public.theory_assessment_marks m
      where m.attempt_question_id = v_row.id and m.node_key = v_target ->> 'key';
      if not found then
        v_missing := true;
      elsif v_mark < 0 or v_mark > (v_target ->> 'maximum')::numeric then
        v_over := true;
      end if;
    end loop;
    if v_missing then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'not_reviewed', 'attemptQuestionId', v_row.id));
    end if;
    if v_over then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'above_maximum', 'attemptQuestionId', v_row.id));
    end if;
  end loop;

  if v_selected = 0 and public.theory_paper_structure_maximum(p_attempt_id) is null and v_structure_issue is null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'nothing_selected'));
  end if;
  return v_issues;
end;
$$;

revoke all on function public.theory_assessment_issues(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Auto release uses structure maximum; no selection_ready gate
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_try_release_attempt(
  p_attempt_id uuid,
  p_approver uuid,
  p_assume_satisfied uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_awarded numeric := 0;
  v_maximum numeric;
  v_percentage numeric;
  v_ready boolean;
  v_approver uuid := p_approver;
begin
  if v_approver is null then
    select g.approved_by into v_approver
    from public.attempt_questions aq
    join public.theory_auto_guides g on g.question_id = aq.question_id
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and g.approved_by is not null
    order by aq.display_order
    limit 1;
  end if;
  if v_approver is null then
    select nullif(job.snapshot #>> '{guide,approvedBy}', '')::uuid into v_approver
    from public.theory_auto_jobs job
    where job.attempt_id = p_attempt_id
      and nullif(job.snapshot #>> '{guide,approvedBy}', '') is not null
    order by job.created_at
    limit 1;
  end if;
  if v_approver is null then
    return false;
  end if;
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_attempt_id and ta.status = 'marked'
  ) then
    return false;
  end if;

  -- Every selected answer must be satisfied. Missing unselected slots count as zero.
  select not exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and aq.id is distinct from p_assume_satisfied
      and not public.theory_auto_question_satisfied(aq.id)
  ) into v_ready;
  if not v_ready then
    return false;
  end if;

  v_maximum := public.theory_paper_structure_maximum(p_attempt_id);
  if v_maximum is null or v_maximum <= 0 then
    return false;
  end if;

  v_awarded := public.theory_paper_awarded_total(p_attempt_id);
  if v_awarded < 0 or v_awarded > v_maximum then
    return false;
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_approver,
      assessed_at = v_now,
      revision = revision + 1,
      updated_at = v_now
  where attempt_id = p_attempt_id and status = 'in_progress';
  if not found then
    return false;
  end if;
  perform public.admin_write_audit(
    v_approver,
    'auto_release_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'origin', 'automatic',
      'structureMaximum', true
    )
  );
  return true;
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) to service_role;

create or replace function public.theory_auto_try_release_attempt(p_attempt_id uuid, p_approver uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.theory_auto_try_release_attempt(p_attempt_id, p_approver, null);
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Manual finalise also uses structure maximum
-- ---------------------------------------------------------------------------

create or replace function public.admin_finalise_theory_assessment(
  p_attempt_id uuid,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_issues jsonb;
  v_awarded numeric := 0;
  v_maximum numeric;
  v_percentage numeric;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;

  if found and v_assessment.status = 'marked' then
    return jsonb_build_object(
      'changed', false,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at
    );
  end if;
  if p_expected_revision is distinct from coalesce(v_assessment.revision, 0) then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  v_issues := public.theory_assessment_issues(p_attempt_id);
  if jsonb_array_length(v_issues) > 0 or v_assessment.attempt_id is null then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = v_issues::text;
  end if;

  v_maximum := public.theory_paper_structure_maximum(p_attempt_id);
  select count(*)::integer into v_count
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id and aq.selected_for_submission;
  v_awarded := public.theory_paper_awarded_total(p_attempt_id);

  if v_maximum is null or v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = '[{"code":"total_inconsistent"}]';
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_uid,
      assessed_at = v_now,
      revision = revision + 1,
      updated_by = v_uid,
      updated_at = v_now
  where attempt_id = p_attempt_id
  returning * into v_assessment;

  perform public.admin_write_audit(
    v_uid,
    'finalise_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'studentId', v_attempt.student_id,
      'paperId', v_attempt.exam_paper_id,
      'questions', v_count,
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'structureMaximum', true
    )
  );

  return jsonb_build_object(
    'changed', true,
    'revision', v_assessment.revision,
    'awardedTotal', v_awarded,
    'maximumTotal', v_maximum,
    'percentage', v_percentage,
    'assessedAt', v_now
  );
end;
$$;

revoke all on function public.admin_finalise_theory_assessment(uuid, bigint) from public, anon;
grant execute on function public.admin_finalise_theory_assessment(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin detail exposes structureMaximum for running totals
-- ---------------------------------------------------------------------------

create or replace function public.admin_theory_assessment(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_selected integer := 0;
  v_structure numeric;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, false);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;
  v_structure := public.theory_paper_structure_maximum(p_attempt_id);

  for v_row in
    select aq.id, aq.display_order, aq.question_id, aq.question_snapshot, aq.maximum_marks,
           aa.theory_responses,
           (
             q.id is null
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'maximumMarks', v_row.maximum_marks,
      'scheme', v_scheme,
      'marks', coalesce((
        select jsonb_object_agg(m.node_key, m.marks_awarded)
        from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
      ), '{}'::jsonb),
      'comment', (select c.comment from public.theory_assessment_questions c where c.attempt_question_id = v_row.id),
      'contentChanged', v_row.content_changed,
      'guide', coalesce((
        select jsonb_agg(jsonb_build_object(
          'pointText', mp.point_text,
          'marks', mp.marks,
          'partKey', part.stable_key,
          'partLabel', part.source_label
        ) order by mp.display_order, mp.id)
        from public.theory_marking_points mp
        left join public.theory_question_parts part on part.id = mp.part_id
        where mp.question_id = v_row.question_id
      ), '[]'::jsonb)
    ));
  end loop;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'attemptStatus', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'submittedAt', v_attempt.submitted_at,
    'timeUsedSeconds', v_attempt.time_used_seconds,
    'student', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = v_attempt.student_id),
    'subject', (select jsonb_build_object('id', s.id, 'name', s.name) from public.subjects s where s.id = v_attempt.subject_id),
    'paper', v_attempt.paper_snapshot,
    'selected', v_selected,
    'structureMaximum', v_structure,
    'resultCounts', v_attempt.practice_setup -> 'resultCounts',
    'assessment', jsonb_build_object(
      'status', case when v_assessment.attempt_id is null then 'awaiting' when v_assessment.status = 'marked' then 'marked' else 'in_progress' end,
      'revision', coalesce(v_assessment.revision, 0),
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', coalesce(v_assessment.maximum_total, v_structure),
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at,
      'assessedByName', (select p.full_name from public.profiles p where p.id = v_assessment.assessed_by),
      'updatedAt', v_assessment.updated_at,
      'updatedByName', (select p.full_name from public.profiles p where p.id = v_assessment.updated_by)
    ),
    'issues', public.theory_assessment_issues(p_attempt_id),
    'questions', v_items
  );
end;
$$;

revoke all on function public.admin_theory_assessment(uuid) from public, anon;
grant execute on function public.admin_theory_assessment(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Mark paper: prepare guides (v2), queue unfinished, retry eligible review
-- ---------------------------------------------------------------------------

create or replace function public.admin_mark_theory_paper(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_aq record;
  v_guide public.theory_auto_guides%rowtype;
  v_rev text;
  v_enabled jsonb;
  v_blockers jsonb := '[]'::jsonb;
  v_prepared integer := 0;
  v_queued integer := 0;
  v_retried integer := 0;
  v_waiting integer := 0;
  v_marking integer := 0;
  v_marked_q integer := 0;
  v_attention integer := 0;
  v_enqueue jsonb;
  v_ids uuid[] := '{}'::uuid[];
  v_job record;
  v_redispatch jsonb;
  v_phase text;
  v_assessment_status text;
  v_issue text;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status not in ('submitted', 'auto_submitted')
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001', detail = 'not_submitted';
  end if;
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_attempt_id and ta.status = 'marked'
  ) then
    return jsonb_build_object(
      'ok', true,
      'attemptId', p_attempt_id,
      'phase', 'marked',
      'prepared', 0,
      'queued', 0,
      'retried', 0,
      'waiting', 0,
      'marking', 0,
      'completed', 0,
      'needsAttention', 0,
      'blockers', '[]'::jsonb,
      'alreadyMarked', true
    );
  end if;

  v_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_issue is not null then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', v_issue));
    perform public.admin_write_audit(
      v_uid,
      'mark_theory_paper',
      'exam_attempt',
      p_attempt_id,
      jsonb_build_object('phase', 'needs_attention', 'blockerCount', 1, 'structureIssue', v_issue)
    );
    return jsonb_build_object(
      'ok', true,
      'attemptId', p_attempt_id,
      'phase', 'needs_attention',
      'prepared', 0,
      'queued', 0,
      'retried', 0,
      'waiting', 0,
      'marking', 0,
      'completed', 0,
      'needsAttention', 1,
      'blockers', v_blockers,
      'structureMaximum', null,
      'alreadyMarked', false
    );
  end if;

  for v_aq in
    select aq.id, aq.question_id, aq.selected_for_submission
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    select * into v_guide from public.theory_auto_guides where question_id = v_aq.question_id;
    if v_guide.question_id is null
       or v_guide.enabled is not true
       or v_guide.answer_kind is distinct from 'typed'
       or v_guide.approved_revision is distinct from v_guide.content_revision then
      begin
        v_rev := (
          select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id))
          from public.questions q where q.id = v_aq.question_id
        );
        v_enabled := public.admin_enable_theory_auto_from_bank(v_aq.question_id, v_rev, null, null, null);
        -- Mark paper always uses the current scoring policy for future jobs.
        update public.theory_auto_guides
        set policy_id = 'theory_auto_default_policy_v2',
            policy_version = 2,
            updated_at = clock_timestamp()
        where question_id = v_aq.question_id
          and (policy_id is distinct from 'theory_auto_default_policy_v2' or coalesce(policy_version, 1) < 2);
        v_prepared := v_prepared + 1;
      exception
        when others then
          get stacked diagnostics v_issue = pg_exception_detail;
          v_issue := coalesce(nullif(btrim(v_issue), ''), 'missing_reference_answer');
          if v_issue not in (
            'answer_not_approved', 'missing_reference_answer', 'papers_differ', 'marks',
            'structured_points_required', 'partial_credit_rules', 'units', 'rounding_rule', 'stale', 'question'
          ) then
            if sqlerrm like '%AUTO_MARK_STALE%' then
              v_issue := 'stale';
            else
              v_issue := 'missing_reference_answer';
            end if;
          end if;
          v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
            'attemptQuestionId', v_aq.id,
            'questionId', v_aq.question_id,
            'code', v_issue
          ));
          continue;
      end;
    else
      -- Existing enabled guide: bump to current policy for future enqueue snapshots.
      if v_guide.policy_id is distinct from 'theory_auto_default_policy_v2' or coalesce(v_guide.policy_version, 1) < 2 then
        update public.theory_auto_guides
        set policy_id = 'theory_auto_default_policy_v2',
            policy_version = 2,
            updated_at = clock_timestamp()
        where question_id = v_aq.question_id;
        v_prepared := v_prepared + 1;
      end if;
    end if;
    v_ids := array_append(v_ids, v_aq.id);
  end loop;

  -- Drop unfinished jobs frozen against an older (or missing) guide so enqueue uses the prepared revision.
  update public.theory_auto_jobs job
  set status = 'superseded',
      lease_owner = null,
      lease_until = null,
      updated_at = clock_timestamp()
  from public.attempt_questions aq
  join public.theory_auto_guides g on g.question_id = aq.question_id
  where job.attempt_question_id = aq.id
    and aq.attempt_id = p_attempt_id
    and aq.selected_for_submission
    and job.status in ('queued', 'needs_review', 'confirmed_failure')
    and job.guide_revision is distinct from g.content_revision
    and not exists (
      select 1 from public.theory_assessment_marks m
      where m.attempt_question_id = job.attempt_question_id and m.updated_by is not null
    );

  if coalesce(array_length(v_ids, 1), 0) > 0 then
    v_enqueue := public.admin_enqueue_theory_auto_bulk(v_ids);
    select coalesce(count(*) filter (where (r ->> 'ok')::boolean and (r ->> 'skipped')::boolean is not true), 0)::integer
      into v_queued
    from jsonb_array_elements(coalesce(v_enqueue -> 'results', '[]'::jsonb)) r;
  end if;

  -- Retry eligible review / confirmed_failure only (never unknown).
  for v_job in
    select job.id, job.status, job.review_reason, job.attempt_question_id
    from public.theory_auto_jobs job
    join public.attempt_questions aq on aq.id = job.attempt_question_id
    where job.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and job.status in ('needs_review', 'confirmed_failure')
      and coalesce(job.review_reason, '') is distinct from 'manual_intervention'
      and not exists (
        select 1 from public.theory_assessment_marks m
        where m.attempt_question_id = job.attempt_question_id and m.updated_by is not null
      )
  loop
    begin
      v_redispatch := public.admin_authorise_theory_auto_redispatch(v_job.id, 'theory_auto_default_policy_v2');
      v_retried := v_retried + 1;
    exception
      when others then
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
          'attemptQuestionId', v_job.attempt_question_id,
          'jobId', v_job.id,
          'code', 'retry_refused'
        ));
    end;
  end loop;

  v_waiting := 0;
  v_marking := 0;
  v_marked_q := 0;
  v_attention := 0;
  for v_job in
    select job.status
    from public.theory_auto_jobs job
    join public.attempt_questions aq on aq.id = job.attempt_question_id
    where job.attempt_id = p_attempt_id and aq.selected_for_submission
  loop
    if v_job.status = 'queued' then
      v_waiting := v_waiting + 1;
    elsif v_job.status in ('leased', 'dispatched') then
      v_marking := v_marking + 1;
    elsif v_job.status in ('successful', 'resolved_manual') then
      v_marked_q := v_marked_q + 1;
    elsif v_job.status = 'unknown' then
      v_attention := v_attention + 1;
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'provider_unknown'));
    else
      v_attention := v_attention + 1;
    end if;
  end loop;

  v_attention := v_attention + coalesce((
    select count(*)::integer
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and not exists (select 1 from public.theory_auto_jobs j where j.attempt_question_id = aq.id)
      and exists (
        select 1 from jsonb_array_elements(v_blockers) b
        where b ->> 'attemptQuestionId' = aq.id::text
      )
  ), 0);

  select status into v_assessment_status from public.theory_assessments where attempt_id = p_attempt_id;
  if v_assessment_status = 'marked' then
    v_phase := 'marked';
  elsif v_waiting > 0 then
    v_phase := 'waiting';
  elsif v_marking > 0 then
    v_phase := 'marking';
  elsif v_attention > 0 or jsonb_array_length(v_blockers) > 0 then
    v_phase := 'needs_attention';
  elsif v_marked_q > 0 then
    -- Selected answers done; release may already have run from the last complete.
    v_phase := case when v_assessment_status = 'marked' then 'marked' else 'marking' end;
  else
    v_phase := 'needs_attention';
  end if;

  perform public.admin_write_audit(
    v_uid,
    'mark_theory_paper',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'prepared', v_prepared,
      'queued', v_queued,
      'retried', v_retried,
      'phase', v_phase,
      'blockerCount', jsonb_array_length(v_blockers)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'attemptId', p_attempt_id,
    'phase', v_phase,
    'prepared', v_prepared,
    'queued', v_queued,
    'retried', v_retried,
    'waiting', v_waiting,
    'marking', v_marking,
    'completed', v_marked_q,
    'needsAttention', v_attention,
    'blockers', v_blockers,
    'structureMaximum', public.theory_paper_structure_maximum(p_attempt_id),
    'alreadyMarked', false
  );
end;
$$;

revoke all on function public.admin_mark_theory_paper(uuid) from public, anon;
grant execute on function public.admin_mark_theory_paper(uuid) to authenticated;
alter function public.admin_mark_theory_paper(uuid) set lock_timeout = '30s';

create or replace function public.admin_mark_theory_papers(p_attempt_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_one jsonb;
  v_seen uuid[] := '{}'::uuid[];
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_attempt_ids is null or coalesce(array_length(p_attempt_ids, 1), 0) < 1 then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001', detail = 'empty';
  end if;
  if coalesce(array_length(p_attempt_ids, 1), 0) > 100 then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001', detail = 'too_many';
  end if;

  foreach v_id in array p_attempt_ids loop
    if v_id = any (v_seen) then
      continue;
    end if;
    v_seen := array_append(v_seen, v_id);
    begin
      v_one := public.admin_mark_theory_paper(v_id);
      v_results := v_results || jsonb_build_array(v_one);
    exception
      when others then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'ok', false,
          'attemptId', v_id,
          'phase', 'needs_attention',
          'error', sqlerrm
        ));
    end;
  end loop;

  perform public.admin_write_audit(
    v_uid,
    'mark_theory_papers',
    'exam_attempt',
    v_seen[1],
    jsonb_build_object('attemptCount', coalesce(array_length(v_seen, 1), 0), 'results', v_results)
  );

  return jsonb_build_object('ok', true, 'results', v_results);
end;
$$;

revoke all on function public.admin_mark_theory_papers(uuid[]) from public, anon;
grant execute on function public.admin_mark_theory_papers(uuid[]) to authenticated;
alter function public.admin_mark_theory_papers(uuid[]) set lock_timeout = '60s';
