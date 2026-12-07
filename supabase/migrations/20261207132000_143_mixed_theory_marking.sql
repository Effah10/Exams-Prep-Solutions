-- Mixed attempts use the existing lazy draft and manual release workflow.
-- A frozen B start and close distinguish a sectioned submission from a skip.
-- Legacy mixed attempts qualify only when a theory response was saved.
create or replace function public.theory_marking_attempt_eligible(p_attempt public.exam_attempts)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    p_attempt.status in ('submitted', 'auto_submitted')
    and p_attempt.learning_mode in ('past_paper', 'mock')
    and (
      p_attempt.practice_setup ->> 'questionType' = 'theory'
      or (
        p_attempt.learning_mode = 'past_paper'
        and p_attempt.practice_setup ->> 'questionType' = 'mixed'
        and exists (
          select 1 from public.attempt_questions aq
          left join public.attempt_answers aa on aa.attempt_question_id = aq.id
          where aq.attempt_id = p_attempt.id
            and aq.question_snapshot ->> 'questionType' = 'theory'
            and (
              (p_attempt.section_mode = 'sectioned'
                and p_attempt.active_section = 'done'
                and p_attempt.section_b_expires_at is not null
                and p_attempt.section_b_closed_at is not null)
              or (p_attempt.section_mode is distinct from 'sectioned'
                and coalesce(aa.theory_responses, '{}'::jsonb) <> '{}'::jsonb)
            )
        )
      )
    ), false
  );
$$;
revoke all on function public.theory_marking_attempt_eligible(public.exam_attempts) from public, anon, authenticated;

create or replace function public.mixed_theory_response_counts(p_attempt_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('answered', count(*) filter (where answered),
                            'unanswered', count(*) filter (where not answered))
  from (
    select exists (
      select 1 from jsonb_each(coalesce(aa.theory_responses, '{}'::jsonb)) response
      where btrim(coalesce(response.value ->> 'text', '')) <> ''
    ) as answered
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot ->> 'questionType' = 'theory'
  ) items;
$$;
revoke all on function public.mixed_theory_response_counts(uuid) from public, anon, authenticated;

create or replace function public.theory_assessment_attempt(p_attempt_id uuid, p_lock boolean)
returns public.exam_attempts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
begin
  if p_lock then
    select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  else
    select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  end if;
  if not found or not public.theory_marking_attempt_eligible(v_attempt) then
    raise exception 'ASSESSMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_attempt;
end;
$$;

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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.selected_for_submission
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

create or replace function public.admin_theory_marking_queue(
  p_subject_id uuid default null,
  p_paper_id uuid default null,
  p_status text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_out jsonb;
begin
  if v_status is not null and v_status not in ('awaiting', 'in_progress', 'marked') then
    raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023';
  end if;

  with base as (
    select
      a.id,
      a.student_id,
      p.full_name,
      a.subject_id,
      s.name as subject_name,
      a.exam_paper_id,
      a.paper_snapshot,
      a.status,
      a.submitted_at,
      case when a.practice_setup ->> 'questionType' = 'mixed'
        then jsonb_build_object('resultCounts', public.mixed_theory_response_counts(a.id))
        else a.practice_setup end as practice_setup,
      case
        when ta.attempt_id is null then 'awaiting'
        when ta.status = 'marked' then 'marked'
        else 'in_progress'
      end as marking_status,
      ta.awarded_total,
      ta.maximum_total,
      ta.percentage,
      (
        select count(*)::integer from public.attempt_questions aq
        where aq.attempt_id = a.id and aq.selected_for_submission
          and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      ) as selected
    from public.exam_attempts a
    join public.profiles p on p.id = a.student_id
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.learning_mode = 'past_paper'
      and public.theory_marking_attempt_eligible(a)
  ),
  filtered as (
    select * from base
    where (p_subject_id is null or subject_id = p_subject_id)
      and (p_paper_id is null or exam_paper_id = p_paper_id)
      and (v_status is null or marking_status = v_status)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', p_limit,
    'offset', p_offset,
    'counts', (
      select jsonb_build_object(
        'awaiting', count(*) filter (where marking_status = 'awaiting'),
        'inProgress', count(*) filter (where marking_status = 'in_progress'),
        'marked', count(*) filter (where marking_status = 'marked')
      ) from base
    ),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object('id', subject_id, 'name', subject_name) order by subject_name)
      from (select distinct subject_id, subject_name from base) x
    ), '[]'::jsonb),
    'papers', coalesce((
      select jsonb_agg(jsonb_build_object('id', exam_paper_id, 'subjectId', subject_id, 'title', title, 'year', year) order by year desc nulls last, title)
      from (
        select distinct on (exam_paper_id) exam_paper_id, subject_id,
          paper_snapshot ->> 'title' as title,
          nullif(paper_snapshot ->> 'year', '')::integer as year
        from base
        where exam_paper_id is not null
        order by exam_paper_id, submitted_at desc
      ) x
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'attemptId', id,
        'studentId', student_id,
        'studentName', full_name,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'paperId', exam_paper_id,
        'paperTitle', paper_snapshot ->> 'title',
        'paperYear', nullif(paper_snapshot ->> 'year', '')::integer,
        'attemptStatus', status,
        'submittedAt', submitted_at,
        'selected', selected,
        'answered', coalesce(nullif(practice_setup #>> '{resultCounts,answered}', '')::integer, 0),
        'unanswered', coalesce(nullif(practice_setup #>> '{resultCounts,unanswered}', '')::integer, 0),
        'markingStatus', marking_status,
        'awardedTotal', awarded_total,
        'maximumTotal', maximum_total,
        'percentage', percentage
      ) order by sort_rank, submitted_at, id)
      from (
        select f.*, case marking_status when 'awaiting' then 0 when 'in_progress' then 1 else 2 end as sort_rank
        from filtered f
        order by sort_rank, submitted_at, id
        limit p_limit offset p_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.selected_for_submission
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
    'resultCounts', case when v_attempt.practice_setup ->> 'questionType' = 'mixed'
      then public.mixed_theory_response_counts(p_attempt_id)
      else v_attempt.practice_setup -> 'resultCounts' end,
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

create or replace function public.admin_save_theory_assessment_question(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_marks jsonb,
  p_comment text,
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
  v_question public.attempt_questions%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_scheme jsonb;
  v_desired jsonb := '{}'::jsonb;
  v_current jsonb;
  v_key text;
  v_value jsonb;
  v_mark numeric;
  v_max numeric;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_current_comment text;
  v_revision bigint;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_question.selected_for_submission
     or v_question.question_snapshot ->> 'questionType' = 'objective' then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_marks is not null and jsonb_typeof(p_marks) <> 'object' then
    raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
  end if;
  if v_comment is not null and char_length(v_comment) > 1000 then
    raise exception 'ASSESSMENT_COMMENT_TOO_LONG' using errcode = '22023';
  end if;

  v_scheme := public.theory_assessment_scheme(v_question.question_snapshot, v_question.maximum_marks);
  for v_key, v_value in select key, value from jsonb_each(coalesce(p_marks, '{}'::jsonb)) loop
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    if v_scheme ->> 'mode' = 'unconfigured' then
      raise exception 'ASSESSMENT_MARKS_NOT_CONFIGURED' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    select (t ->> 'maximum')::numeric into v_max
    from jsonb_array_elements(v_scheme -> 'targets') t
    where t ->> 'key' = v_key;
    if not found then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_mark := (v_value #>> '{}')::numeric;
    if v_mark < 0 then
      raise exception 'ASSESSMENT_MARK_NEGATIVE' using errcode = '22023';
    end if;
    if v_mark > v_max then
      raise exception 'ASSESSMENT_MARK_ABOVE_MAXIMUM' using errcode = '22023';
    end if;
    if v_mark <> round(v_mark, 2) then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_desired := v_desired || jsonb_build_object(v_key, v_mark);
  end loop;

  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;
  if found and v_assessment.status = 'marked' then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  v_revision := coalesce(v_assessment.revision, 0);

  select coalesce(jsonb_object_agg(m.node_key, m.marks_awarded), '{}'::jsonb) into v_current
  from public.theory_assessment_marks m where m.attempt_question_id = v_question.id;
  select c.comment into v_current_comment
  from public.theory_assessment_questions c where c.attempt_question_id = v_question.id;

  if v_current = v_desired and v_current_comment is not distinct from v_comment then
    return jsonb_build_object('revision', v_revision, 'changed', false);
  end if;
  if p_expected_revision is distinct from v_revision then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  if v_assessment.attempt_id is null then
    insert into public.theory_assessments (attempt_id, status, revision, created_by, updated_by, created_at, updated_at)
    values (p_attempt_id, 'in_progress', 1, v_uid, v_uid, v_now, v_now);
    v_revision := 1;
  else
    update public.theory_assessments
    set revision = revision + 1, updated_by = v_uid, updated_at = v_now
    where attempt_id = p_attempt_id
    returning revision into v_revision;
  end if;

  delete from public.theory_assessment_marks
  where attempt_question_id = v_question.id and not (v_desired ? node_key);
  insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
  select v_question.id, d.key, (d.value #>> '{}')::numeric, v_uid, v_now
  from jsonb_each(v_desired) d
  on conflict (attempt_question_id, node_key) do update
  set marks_awarded = excluded.marks_awarded, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  where public.theory_assessment_marks.marks_awarded is distinct from excluded.marks_awarded
     or public.theory_assessment_marks.updated_by is distinct from excluded.updated_by;

  if v_comment is null then
    delete from public.theory_assessment_questions where attempt_question_id = v_question.id;
  else
    insert into public.theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
    values (v_question.id, p_attempt_id, v_comment, v_uid, v_now)
    on conflict (attempt_question_id) do update
    set comment = excluded.comment, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;

  perform public.theory_auto_resolve_manual_question(p_attempt_id, p_attempt_question_id, v_uid);
  return jsonb_build_object('revision', v_revision, 'changed', true);
end;
$$;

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
  v_standalone boolean;
  v_assessment public.theory_assessments%rowtype;
  v_issues jsonb;
  v_awarded numeric := 0;
  v_maximum numeric;
  v_percentage numeric;
  v_breakdown jsonb;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  v_standalone := v_attempt.practice_setup ->> 'questionType' = 'theory';
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;

  if found and v_assessment.status = 'marked' then
    if v_standalone then
      perform public.ranking_sync_theory_scores(p_attempt_id);
      perform public.ranking_try_record(p_attempt_id);
    end if;
    return jsonb_build_object(
      'changed', false,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'scoreBreakdown', v_assessment.score_breakdown,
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
  where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.selected_for_submission;
  v_awarded := public.theory_paper_awarded_total(p_attempt_id);

  if v_maximum is null or v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = '[{"code":"total_inconsistent"}]';
  end if;

  if v_standalone then
    v_breakdown := public.attempt_marking_score_breakdown(p_attempt_id, v_awarded, v_maximum);
  end if;
  v_percentage := case
    when coalesce(v_breakdown ->> 'weightingMode', '') = 'components'
      then (v_breakdown ->> 'percentage')::numeric
    else round(100.0 * v_awarded / v_maximum, 2)
  end;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      score_breakdown = v_breakdown,
      assessed_by = v_uid,
      assessed_at = v_now,
      revision = revision + 1,
      updated_by = v_uid,
      updated_at = v_now
  where attempt_id = p_attempt_id
  returning * into v_assessment;

  if v_standalone then
    update public.exam_attempts set percentage = v_percentage, updated_at = v_now
    where id = p_attempt_id;
  end if;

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
      'scoreBreakdown', v_breakdown,
      'structureMaximum', true
    )
  );

  if v_standalone then
    perform public.ranking_sync_theory_scores(p_attempt_id);
    perform public.ranking_try_record(p_attempt_id);
  end if;

  return jsonb_build_object(
    'changed', true,
    'revision', v_assessment.revision,
    'awardedTotal', v_awarded,
    'maximumTotal', v_maximum,
    'percentage', v_percentage,
    'scoreBreakdown', v_breakdown,
    'assessedAt', v_now
  );
end;
$$;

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
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective';
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule = 'answer_any' then
    v_count := (v_config ->> 'count')::integer;
    select min(aq.maximum_marks) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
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
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text = any (v_required_ids);

    if v_additional = 0 then
      return case when v_required_sum > 0 then v_required_sum else null end;
    end if;

    select min(aq.maximum_marks) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text <> all (v_required_ids)
      and aq.maximum_marks is not null;
    return v_required_sum + (v_additional * v_common);
  end if;

  return null;
end;
$$;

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
$$;

create or replace function public.student_mixed_theory_result(p_attempt_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'status', 'marked',
    'awarded', ta.awarded_total,
    'maximum', ta.maximum_total,
    'percentage', ta.percentage,
    'assessedAt', ta.assessed_at
  )
  from public.exam_attempts a
  join public.theory_assessments ta on ta.attempt_id = a.id and ta.status = 'marked'
  where a.id = p_attempt_id and a.student_id = public.student_learning_active_student()
    and a.practice_setup ->> 'questionType' = 'mixed'
    and public.theory_marking_attempt_eligible(a);
$$;
revoke all on function public.student_mixed_theory_result(uuid) from public, anon;
grant execute on function public.student_mixed_theory_result(uuid) to authenticated;
