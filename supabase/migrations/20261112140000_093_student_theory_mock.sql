-- 093: Theory Mock (reuse Exams theory capture/save/close/auto-mark) + Mock unread parity.
-- Extends 037 objective Mock; requires 043/068/075/092.

-- ---------------------------------------------------------------------------
-- Pool helpers
-- ---------------------------------------------------------------------------

drop function if exists public.student_mock_pool_summary(uuid);

create or replace function public.student_mock_pool_summary(p_subject_id uuid, p_question_type text default 'objective')
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with eligible as (
    select q.id, q.difficulty, q.difficulty_reviewed_at,
      case
        when p_question_type = 'theory' then coalesce((
          select epq.marks
          from public.exam_paper_questions epq
          join public.exam_papers p on p.id = epq.paper_id
          where epq.question_id = q.id
            and p.status = 'published'
            and p.paper_type = 'theory'
            and epq.marks is not null
            and epq.marks > 0
          order by p.year desc nulls last, epq.paper_id
          limit 1
        ), null)
        else null
      end as paper_marks,
      coalesce((
        select min(p.year)
        from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = q.id
          and p.status = 'published'
          and p.paper_type = case when p_question_type = 'theory' then 'theory'::text else 'objective'::text end
          and p.year is not null
      ), q.year) as source_year
    from public.questions q
    left join public.topics t on t.id = q.topic_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = p_question_type
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
      and (
        (
          p_question_type = 'objective'
          and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
          and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
        )
        or (
          p_question_type = 'theory'
          and public.theory_question_is_deliverable(q.id)
        )
      )
  ),
  filtered as (
    select *
    from eligible
    where p_question_type = 'objective'
       or paper_marks is not null
  )
  select jsonb_build_object(
    'mixed', count(*),
    'easy', count(*) filter (where difficulty = 'easy' and difficulty_reviewed_at is not null),
    'standard', count(*) filter (where difficulty = 'medium' and difficulty_reviewed_at is not null),
    'challenging', count(*) filter (where difficulty = 'hard' and difficulty_reviewed_at is not null),
    'sourceYearCount', count(distinct source_year) filter (where source_year is not null),
    'averageMarks', case
      when p_question_type = 'theory' and count(*) > 0
        then round((sum(paper_marks) / count(*))::numeric, 2)
      else null
    end
  )
  from filtered;
$$;

revoke all on function public.student_mock_pool_summary(uuid) from public, anon, authenticated;
revoke all on function public.student_mock_pool_summary(uuid, text) from public, anon, authenticated;

create or replace function public.student_mock_recommended_minutes(
  p_question_type text,
  p_question_count integer,
  p_total_marks numeric
)
returns integer
language sql
immutable
as $$
  select greatest(5, least(180,
    (ceil((
      case
        when p_question_type = 'theory' then greatest(coalesce(p_total_marks, 0), 1) * 1.5
        else greatest(coalesce(p_question_count, 0), 1) * 1.5
      end
    ) / 5.0) * 5)::integer
  ));
$$;

revoke all on function public.student_mock_recommended_minutes(text, integer, numeric) from public, anon, authenticated;

create or replace function public.student_mock_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_latest public.exam_attempts%rowtype;
  v_has_latest boolean;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);

  for v_row in
    select s.id, s.name, s.slug
    from public.subjects s
    where s.is_active
    order by s.display_order, s.name
  loop
    select * into v_latest
    from public.exam_attempts a
    where a.student_id = v_uid
      and a.subject_id = v_row.id
      and a.learning_mode = 'mock'
      and a.status = 'in_progress'
    order by a.started_at desc
    limit 1;
    v_has_latest := found;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'slug', v_row.slug,
      'pools', public.student_mock_pool_summary(v_row.id, 'objective'),
      'theoryPools', public.student_mock_pool_summary(v_row.id, 'theory'),
      'resumeAttemptId', case when v_has_latest then v_latest.id else null end,
      'resumeQuestionType', case
        when v_has_latest then coalesce(v_latest.practice_setup ->> 'questionType', 'objective')
        else null
      end
    ));
  end loop;

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'minimumDurationMinutes', 5,
    'maximumDurationMinutes', 180,
    'maximumQuestionCount', 100,
    'objectiveMinutesPerQuestion', 1.5,
    'theoryMinutesPerMark', 1.5,
    'subjects', v_items
  );
end;
$$;

revoke all on function public.student_mock_catalogue() from public, anon;
grant execute on function public.student_mock_catalogue() to authenticated;

-- ---------------------------------------------------------------------------
-- Start mock (objective + theory) with recommended/custom/untimed timing
-- ---------------------------------------------------------------------------

drop function if exists public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid);

create or replace function public.student_start_mock(
  p_subject_id uuid,
  p_question_count integer,
  p_difficulty text,
  p_feedback_mode text,
  p_untimed boolean,
  p_duration_minutes integer,
  p_client_request_id uuid,
  p_question_type text default 'objective',
  p_timing_mode text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_started timestamptz;
  v_attempt uuid;
  v_available integer;
  v_selected integer;
  v_year_count integer;
  v_row record;
  v_order integer := 0;
  v_summary jsonb;
  v_qtype text := coalesce(nullif(p_question_type, ''), 'objective');
  v_feedback text;
  v_timing text;
  v_untimed boolean;
  v_duration integer;
  v_total_marks numeric := 0;
  v_paper_type text;
begin
  v_uid := public.student_practice_assert_access();
  if v_qtype not in ('objective', 'theory') then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  v_feedback := case when v_qtype = 'theory' then 'end' else p_feedback_mode end;
  v_timing := coalesce(nullif(p_timing_mode, ''), case when coalesce(p_untimed, false) then 'untimed' else 'custom' end);
  if v_timing not in ('recommended', 'custom', 'untimed') then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_client_request_id is null
     or p_question_count is null or p_question_count < 1 or p_question_count > 100
     or p_difficulty not in ('mixed', 'easy', 'standard', 'challenging')
     or v_feedback not in ('instant', 'end')
  then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if not exists (select 1 from public.subjects where id = p_subject_id and is_active) then
    raise exception 'PRACTICE_SUBJECT_UNAVAILABLE' using errcode = 'P0002';
  end if;

  select id into v_existing
  from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'session', public.student_learning_payload(v_existing));
  end if;

  v_summary := public.student_mock_pool_summary(p_subject_id, v_qtype);
  v_available := case p_difficulty
    when 'easy' then (v_summary ->> 'easy')::integer
    when 'standard' then (v_summary ->> 'standard')::integer
    when 'challenging' then (v_summary ->> 'challenging')::integer
    else (v_summary ->> 'mixed')::integer
  end;
  if v_available < p_question_count then
    return jsonb_build_object(
      'ok', false,
      'code', 'insufficient_pool',
      'requestedCount', p_question_count,
      'availableCount', v_available,
      'alternatives', v_summary
    );
  end if;

  v_paper_type := case when v_qtype = 'theory' then 'theory' else 'objective' end;

  create temporary table if not exists pg_temp.mock_selection (
    question_id uuid primary key,
    source_year integer,
    pick_order integer not null,
    paper_marks numeric
  ) on commit drop;
  truncate pg_temp.mock_selection;

  insert into pg_temp.mock_selection(question_id, source_year, pick_order, paper_marks)
  with eligible as (
    select q.id,
      coalesce((
        select min(p.year)
        from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = q.id
          and p.status = 'published'
          and p.paper_type = v_paper_type
          and p.year is not null
      ), q.year) as source_year,
      case when v_qtype = 'theory' then (
        select epq.marks
        from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = q.id
          and p.status = 'published'
          and p.paper_type = 'theory'
          and epq.marks is not null
          and epq.marks > 0
        order by p.year desc nulls last, epq.paper_id
        limit 1
      ) else null end as paper_marks
    from public.questions q
    left join public.topics t on t.id = q.topic_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = v_qtype
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
      and (
        (
          v_qtype = 'objective'
          and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
          and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
        )
        or (
          v_qtype = 'theory'
          and public.theory_question_is_deliverable(q.id)
        )
      )
      and (
        p_difficulty = 'mixed'
        or (q.difficulty_reviewed_at is not null and q.difficulty = case p_difficulty
          when 'easy' then 'easy'::public.difficulty_level
          when 'standard' then 'medium'::public.difficulty_level
          when 'challenging' then 'hard'::public.difficulty_level
        end)
      )
  ), filtered as (
    select * from eligible
    where v_qtype = 'objective' or paper_marks is not null
  ), balanced as (
    select id, source_year, paper_marks,
      row_number() over (
        partition by source_year
        order by md5(id::text || p_client_request_id::text)
      ) as year_rank
    from filtered
  ), chosen as (
    select id, source_year, paper_marks,
      row_number() over (
        order by year_rank,
          md5(coalesce(source_year::text, 'unknown') || p_client_request_id::text),
          md5(id::text || p_client_request_id::text)
      )::integer - 1 as pick_order
    from balanced
    order by year_rank,
      md5(coalesce(source_year::text, 'unknown') || p_client_request_id::text),
      md5(id::text || p_client_request_id::text)
    limit p_question_count
  )
  select id, source_year, pick_order, paper_marks from chosen;

  perform 1
  from public.questions q
  join pg_temp.mock_selection m on m.question_id = q.id
  order by q.id
  for update of q;

  select count(*)::integer,
         count(distinct source_year) filter (where source_year is not null)::integer,
         coalesce(sum(paper_marks), 0)
    into v_selected, v_year_count, v_total_marks
  from pg_temp.mock_selection;
  if v_selected is distinct from p_question_count then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from pg_temp.mock_selection m
    join public.questions q on q.id = m.question_id
    left join public.topics t on t.id = q.topic_id
    where q.subject_id is distinct from p_subject_id
       or q.status is distinct from 'published'
       or q.question_type is distinct from v_qtype
       or (q.topic_id is not null and (t.id is null or not t.is_active or t.subject_id is distinct from q.subject_id))
       or (v_qtype = 'theory' and (m.paper_marks is null or not public.theory_question_is_deliverable(q.id)))
       or (v_qtype = 'objective' and (
            (select count(*) from public.question_options o where o.question_id = q.id) < 2
            or (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) <> 1
          ))
       or (p_difficulty <> 'mixed' and (
         q.difficulty_reviewed_at is null
         or q.difficulty is distinct from case p_difficulty
           when 'easy' then 'easy'::public.difficulty_level
           when 'standard' then 'medium'::public.difficulty_level
           when 'challenging' then 'hard'::public.difficulty_level
         end
       ))
  ) then
    raise exception 'LEARNING_POOL_CHANGED' using errcode = 'P0001';
  end if;

  if v_timing = 'untimed' then
    v_untimed := true;
    v_duration := null;
  elsif v_timing = 'recommended' then
    v_untimed := false;
    v_duration := public.student_mock_recommended_minutes(v_qtype, p_question_count, v_total_marks);
  else
    v_untimed := false;
    if p_duration_minutes is null
       or p_duration_minutes <> trunc(p_duration_minutes)
       or p_duration_minutes < 5
       or p_duration_minutes > 180 then
      raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
    end if;
    v_duration := p_duration_minutes;
  end if;

  v_started := clock_timestamp();
  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, practice_setup, paper_snapshot
  ) values (
    v_uid, p_subject_id, 'mock', 'mock', 'in_progress', p_client_request_id,
    v_started,
    case when v_untimed then null else v_started + make_interval(mins => v_duration) end,
    jsonb_build_object(
      'delivery', 'mock',
      'feedbackMode', v_feedback,
      'questionType', v_qtype,
      'untimed', v_untimed,
      'timingMode', v_timing,
      'requestedCount', p_question_count,
      'actualCount', p_question_count,
      'availableCount', v_available,
      'durationMinutes', case when v_untimed then null else v_duration end,
      'difficulty', p_difficulty,
      'sourceYearCount', v_year_count,
      'totalMarks', case when v_qtype = 'theory' then v_total_marks else null end
    ),
    case when v_qtype = 'theory' then jsonb_build_object(
      'paperId', null,
      'title', null,
      'year', null,
      'paperType', 'theory',
      'durationMinutes', coalesce(v_duration, 0),
      'instructions', null,
      'questionCount', p_question_count,
      'questionSelectionRule', null,
      'questionSelectionConfig', null,
      'expectedQuestionCount', p_question_count
    ) else null end
  ) returning id into v_attempt;

  for v_row in
    select question_id, source_year, pick_order, paper_marks
    from pg_temp.mock_selection
    order by pick_order
  loop
    if v_qtype = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_order + 1, v_row.paper_marks);
      update public.attempt_questions
      set question_snapshot = question_snapshot || jsonb_build_object('sourceYear', v_row.source_year),
          selected_for_submission = true
      where attempt_id = v_attempt and display_order = v_order;
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_order + 1);
      update public.attempt_questions
      set question_snapshot = question_snapshot || jsonb_build_object('sourceYear', v_row.source_year)
      where attempt_id = v_attempt and display_order = v_order;
    end if;
    v_order := v_order + 1;
  end loop;

  return jsonb_build_object('ok', true, 'session', public.student_learning_payload(v_attempt));
exception
  when unique_violation then
    select id into v_existing
    from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return jsonb_build_object('ok', true, 'session', public.student_learning_payload(v_existing));
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid, text, text) from public, anon;
grant execute on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid, text, text) to authenticated;

comment on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid, text, text) is
  'Creates an idempotent frozen Mock for objective or theory. Theory forces end feedback and reuses theory capture/auto-mark.';

-- ---------------------------------------------------------------------------
-- Allow theory save / flag / assessment for mock learning_mode
-- ---------------------------------------------------------------------------

create or replace function public.student_learning_save_theory_response(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_node_key text,
  p_text text,
  p_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_aq public.attempt_questions%rowtype;
  v_existing public.attempt_answers%rowtype;
  v_now timestamptz;
  v_text text := coalesce(p_text, '');
  v_stored jsonb;
  v_prev bigint;
  v_answerable boolean := false;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock')
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if p_revision is null or p_revision < 1 or p_node_key is null
     or (p_node_key <> '' and p_node_key !~ '^[a-z0-9][a-z0-9/_-]{0,79}$')
     or char_length(v_text) > 20000 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select coalesce((node ->> 'answerable')::boolean, false)
    into v_answerable
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'nodes', '[]'::jsonb)) node
  where node ->> 'key' = p_node_key
  limit 1;
  if not coalesce(v_answerable, false) then
    raise exception 'THEORY_RESPONSE_NODE' using errcode = '22023';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    v_prev := coalesce((v_existing.theory_responses -> p_node_key ->> 'revision')::bigint, 0);
    if p_revision <= v_prev then
      return jsonb_build_object(
        'nodeKey', p_node_key,
        'text', coalesce(v_existing.theory_responses -> p_node_key ->> 'text', ''),
        'revision', v_prev,
        'ignoredStale', true
      );
    end if;
    v_stored := coalesce(v_existing.theory_responses, '{}'::jsonb)
      || jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision));
    update public.attempt_answers
    set theory_responses = v_stored,
        answered_at = case when nullif(trim(v_text), '') is null then answered_at else v_now end,
        updated_at = v_now
    where id = v_existing.id;
  else
    v_stored := jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision));
    insert into public.attempt_answers (
      attempt_question_id, student_id, theory_responses, selection_revision, answered_at
    ) values (
      p_attempt_question_id, v_uid, v_stored, 0,
      case when nullif(trim(v_text), '') is null then null else v_now end
    );
  end if;

  return jsonb_build_object('nodeKey', p_node_key, 'text', v_text, 'revision', p_revision, 'ignoredStale', false);
end;
$$;

revoke all on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) from public, anon;
grant execute on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) to authenticated;

create or replace function public.student_learning_flag(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_flagged boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_existing public.attempt_answers%rowtype;
  v_now timestamptz;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object(
      'closed', true,
      'reason', 'expired',
      'session', public.student_learning_payload(p_attempt_id)
    );
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object(
      'closed', true,
      'reason', 'closed',
      'session', public.student_learning_payload(p_attempt_id)
    );
  end if;
  if p_flagged is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.attempt_questions
    where id = p_attempt_question_id and attempt_id = p_attempt_id
  ) then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    update public.attempt_answers
    set flagged_at = case when p_flagged then coalesce(flagged_at, v_now) else null end,
        updated_at = v_now
    where id = v_existing.id;
  else
    insert into public.attempt_answers (attempt_question_id, student_id, selection_revision, flagged_at)
    values (p_attempt_question_id, v_uid, 0, case when p_flagged then v_now else null end);
  end if;

  return jsonb_build_object('flagged', p_flagged);
end;
$$;

revoke all on function public.student_learning_flag(uuid, uuid, boolean) from public, anon;
grant execute on function public.student_learning_flag(uuid, uuid, boolean) to authenticated;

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
  if not found
     or v_attempt.learning_mode not in ('past_paper', 'mock')
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') <> 'theory'
     or v_attempt.status not in ('submitted', 'auto_submitted') then
    raise exception 'ASSESSMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_attempt;
end;
$$;

revoke all on function public.theory_assessment_attempt(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Unread / ack / celebration include released Mock results
-- ---------------------------------------------------------------------------

create or replace function public.student_result_is_released(p_attempt public.exam_attempts)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_attempt.status not in ('submitted', 'auto_submitted') then
    return false;
  end if;
  if coalesce(p_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    return exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = p_attempt.id and ta.status = 'marked'
    );
  end if;
  return p_attempt.objective_score is not null;
end;
$$;

revoke all on function public.student_result_is_released(public.exam_attempts) from public, anon, authenticated;

create or replace function public.student_unread_result_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_count integer := 0;
begin
  select count(*)::integer into v_count
  from public.exam_attempts ea
  left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
  where ea.student_id = v_uid
    and ea.learning_mode in ('past_paper', 'mock')
    and ea.status in ('submitted', 'auto_submitted')
    and v.progress_acknowledged_at is null
    and public.student_result_is_released(ea);
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.student_unread_result_count() from public, anon;
grant execute on function public.student_unread_result_count() to authenticated;

create or replace function public.student_unread_result_notifications(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  return jsonb_build_object(
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
          s.name as "subjectName",
          s.slug as "subjectSlug",
          nullif(ea.paper_snapshot ->> 'title', '') as title,
          case
            when (ea.paper_snapshot ->> 'year') ~ '^[0-9]+$' then (ea.paper_snapshot ->> 'year')::integer
            else null
          end as year,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then 'theory'
            else 'objective'
          end as "paperType",
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.awarded_total
            else ea.objective_score
          end as awarded,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.maximum_total
            else ea.maximum_score
          end as maximum,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.percentage
            else ea.percentage
          end as percentage,
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt",
          ea.learning_mode as "learningMode"
        from public.exam_attempts ea
        join public.subjects s on s.id = ea.subject_id
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.learning_mode in ('past_paper', 'mock')
          and ea.status in ('submitted', 'auto_submitted')
          and v.progress_acknowledged_at is null
          and public.student_result_is_released(ea)
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last, ea.id desc
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_unread_result_notifications(integer) from public, anon;
grant execute on function public.student_unread_result_notifications(integer) to authenticated;

drop function if exists public.student_acknowledge_progress_results(uuid[]);

create function public.student_acknowledge_progress_results(p_attempt_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_id uuid;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
  v_attempt public.exam_attempts%rowtype;
begin
  if p_attempt_ids is null or coalesce(cardinality(p_attempt_ids), 0) = 0 then
    return jsonb_build_object(
      'ok', true,
      'acknowledged', 0,
      'remaining', public.student_unread_result_count(),
      'acknowledgedAt', v_now
    );
  end if;

  foreach v_id in array p_attempt_ids
  loop
    if v_id is null then
      continue;
    end if;

    select * into v_attempt from public.exam_attempts where id = v_id and student_id = v_uid;
    if not found
       or v_attempt.learning_mode not in ('past_paper', 'mock')
       or v_attempt.status not in ('submitted', 'auto_submitted')
       or not public.student_result_is_released(v_attempt) then
      continue;
    end if;

    insert into public.student_result_views (student_id, attempt_id, progress_acknowledged_at)
    values (v_uid, v_id, v_now)
    on conflict (student_id, attempt_id) do update
      set progress_acknowledged_at = coalesce(
        public.student_result_views.progress_acknowledged_at,
        excluded.progress_acknowledged_at
      );
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'acknowledged', v_count,
    'remaining', public.student_unread_result_count(),
    'acknowledgedAt', v_now
  );
end;
$$;

revoke all on function public.student_acknowledge_progress_results(uuid[]) from public, anon;
grant execute on function public.student_acknowledge_progress_results(uuid[]) to authenticated;

create or replace function public.student_consume_result_celebration(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_row public.student_result_views%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock')
     or v_attempt.status not in ('submitted', 'auto_submitted')
     or not public.student_result_is_released(v_attempt) then
    return jsonb_build_object('ok', true, 'celebrate', false, 'attemptId', p_attempt_id);
  end if;

  insert into public.student_result_views (student_id, attempt_id, celebrated_at)
  values (v_uid, p_attempt_id, v_now)
  on conflict (student_id, attempt_id) do update
    set celebrated_at = excluded.celebrated_at
    where public.student_result_views.celebrated_at is null
  returning * into v_row;

  if found then
    return jsonb_build_object('ok', true, 'celebrate', true, 'attemptId', p_attempt_id);
  end if;

  return jsonb_build_object('ok', true, 'celebrate', false, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_consume_result_celebration(uuid) from public, anon;
grant execute on function public.student_consume_result_celebration(uuid) to authenticated;


-- ---------------------------------------------------------------------------
-- Progress history + subject recent results: Mock unread parity
-- ---------------------------------------------------------------------------

create or replace function public.student_subject_recent_results(p_subject_id uuid, p_limit integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
begin
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'results', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
          nullif(ea.paper_snapshot ->> 'title', '') as title,
          case
            when (ea.paper_snapshot ->> 'year') ~ '^[0-9]+$' then (ea.paper_snapshot ->> 'year')::integer
            else null
          end as year,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then 'theory'
            else 'objective'
          end as "paperType",
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.awarded_total
            else ea.objective_score
          end as awarded,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.maximum_total
            else ea.maximum_score
          end as maximum,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.percentage
            else ea.percentage
          end as percentage,
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt",
          (v.viewed_at is null) as unread,
          ea.learning_mode as "learningMode"
        from public.exam_attempts ea
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.subject_id = p_subject_id
          and ea.learning_mode in ('past_paper', 'mock')
          and ea.status in ('submitted', 'auto_submitted')
          and public.student_result_is_released(ea)
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_subject_recent_results(uuid, integer) from public, anon;
grant execute on function public.student_subject_recent_results(uuid, integer) to authenticated;

create or replace function public.student_progress_history(
  p_mode text,
  p_subject_id uuid,
  p_limit integer,
  p_offset integer,
  p_hidden boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_mode text := nullif(trim(coalesce(p_mode, 'all')), '');
  v_limit integer;
  v_offset integer;
  v_hidden boolean := coalesce(p_hidden, false);
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 5;
  elsif p_limit between 1 and 20 then
    v_limit := p_limit;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_offset is null then
    v_offset := 0;
  elsif p_offset between 0 and 100000 then
    v_offset := p_offset;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  with rows as (
    select
      a.id,
      a.subject_id,
      s.name as subject_name,
      s.slug as subject_slug,
      a.learning_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'instant'
        when a.learning_mode = 'mock' then 'end'
        else null
      end as feedback_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.submitted_at,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then a.percentage
        when ta.status = 'marked' then ta.percentage
        else null
      end as percentage,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then null
        when ta.status = 'marked' then 'marked'
        else 'awaiting'
      end as assessment_status,
      (
        a.learning_mode in ('past_paper', 'mock')
        and a.status in ('submitted', 'auto_submitted')
        and v.viewed_at is null
        and public.student_result_is_released(a)
      ) as result_unread
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (
        case
          when v_hidden then exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
          else not exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
        end
      )
  ),
  filtered as (
    select * from rows where v_mode is null or delivery = v_mode
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', v_limit,
    'offset', v_offset,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'subjectSlug', subject_slug,
        'learningMode', learning_mode,
        'feedbackMode', feedback_mode,
        'submittedAt', submitted_at,
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status,
        'resultUnread', result_unread
      ) order by submitted_at desc, id desc)
      from (
        select * from filtered
        order by submitted_at desc, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 5,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.student_progress_history(p_mode, p_subject_id, p_limit, p_offset, false);
end;
$$;

revoke all on function public.student_progress_history(text, uuid, integer, integer, boolean) from public, anon;
revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer, boolean) to authenticated;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Progress history + subject recent results: Mock unread parity
-- ---------------------------------------------------------------------------

create or replace function public.student_subject_recent_results(p_subject_id uuid, p_limit integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
begin
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'results', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
          nullif(ea.paper_snapshot ->> 'title', '') as title,
          case
            when (ea.paper_snapshot ->> 'year') ~ '^[0-9]+$' then (ea.paper_snapshot ->> 'year')::integer
            else null
          end as year,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then 'theory'
            else 'objective'
          end as "paperType",
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.awarded_total
            else ea.objective_score
          end as awarded,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.maximum_total
            else ea.maximum_score
          end as maximum,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.percentage
            else ea.percentage
          end as percentage,
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt",
          (v.viewed_at is null) as unread,
          ea.learning_mode as "learningMode"
        from public.exam_attempts ea
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.subject_id = p_subject_id
          and ea.learning_mode in ('past_paper', 'mock')
          and ea.status in ('submitted', 'auto_submitted')
          and public.student_result_is_released(ea)
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_subject_recent_results(uuid, integer) from public, anon;
grant execute on function public.student_subject_recent_results(uuid, integer) to authenticated;

create or replace function public.student_progress_history(
  p_mode text,
  p_subject_id uuid,
  p_limit integer,
  p_offset integer,
  p_hidden boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_mode text := nullif(trim(coalesce(p_mode, 'all')), '');
  v_limit integer;
  v_offset integer;
  v_hidden boolean := coalesce(p_hidden, false);
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 5;
  elsif p_limit between 1 and 20 then
    v_limit := p_limit;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_offset is null then
    v_offset := 0;
  elsif p_offset between 0 and 100000 then
    v_offset := p_offset;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  with rows as (
    select
      a.id,
      a.subject_id,
      s.name as subject_name,
      s.slug as subject_slug,
      a.learning_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'instant'
        when a.learning_mode = 'mock' then 'end'
        else null
      end as feedback_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.submitted_at,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then a.percentage
        when ta.status = 'marked' then ta.percentage
        else null
      end as percentage,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then null
        when ta.status = 'marked' then 'marked'
        else 'awaiting'
      end as assessment_status,
      (
        a.learning_mode in ('past_paper', 'mock')
        and a.status in ('submitted', 'auto_submitted')
        and v.viewed_at is null
        and public.student_result_is_released(a)
      ) as result_unread
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (
        case
          when v_hidden then exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
          else not exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
        end
      )
  ),
  filtered as (
    select * from rows where v_mode is null or delivery = v_mode
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', v_limit,
    'offset', v_offset,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'subjectSlug', subject_slug,
        'learningMode', learning_mode,
        'feedbackMode', feedback_mode,
        'submittedAt', submitted_at,
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status,
        'resultUnread', result_unread
      ) order by submitted_at desc, id desc)
      from (
        select * from filtered
        order by submitted_at desc, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 5,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.student_progress_history(p_mode, p_subject_id, p_limit, p_offset, false);
end;
$$;

revoke all on function public.student_progress_history(text, uuid, integer, integer, boolean) from public, anon;
revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer, boolean) to authenticated;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;
