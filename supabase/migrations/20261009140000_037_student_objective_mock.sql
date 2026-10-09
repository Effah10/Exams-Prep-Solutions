-- 037: Objective Mock delivery. Requires 034.
--
-- Mock attempts are generated and frozen on the server. Specific difficulty
-- pools contain only deliberately reviewed classifications; Mixed may include
-- unreviewed and unclassified published objective questions. Timed attempts
-- use the same database-owned, lazily-finalised deadline model as Past Papers.

create or replace function public.student_mock_pool_summary(p_subject_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with eligible as (
    select q.id, q.difficulty, q.difficulty_reviewed_at,
      coalesce((
        select min(p.year)
        from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = q.id
          and p.status = 'published'
          and p.paper_type = 'objective'
          and p.year is not null
      ), q.year) as source_year
    from public.questions q
    left join public.topics t on t.id = q.topic_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = 'objective'
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
      and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
      and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
  )
  select jsonb_build_object(
    'mixed', count(*),
    'easy', count(*) filter (where difficulty = 'easy' and difficulty_reviewed_at is not null),
    'standard', count(*) filter (where difficulty = 'medium' and difficulty_reviewed_at is not null),
    'challenging', count(*) filter (where difficulty = 'hard' and difficulty_reviewed_at is not null),
    'sourceYearCount', count(distinct source_year) filter (where source_year is not null)
  )
  from eligible;
$$;

revoke all on function public.student_mock_pool_summary(uuid) from public, anon, authenticated;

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
      'pools', public.student_mock_pool_summary(v_row.id),
      'resumeAttemptId', case when v_has_latest then v_latest.id else null end
    ));
  end loop;

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'minimumDurationMinutes', 5,
    'maximumDurationMinutes', 180,
    'maximumQuestionCount', 100,
    'subjects', v_items
  );
end;
$$;

revoke all on function public.student_mock_catalogue() from public, anon;
grant execute on function public.student_mock_catalogue() to authenticated;

create or replace function public.student_start_mock(
  p_subject_id uuid,
  p_question_count integer,
  p_difficulty text,
  p_feedback_mode text,
  p_untimed boolean,
  p_duration_minutes integer,
  p_client_request_id uuid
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
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null
     or p_question_count is null or p_question_count < 1 or p_question_count > 100
     or p_difficulty not in ('mixed', 'easy', 'standard', 'challenging')
     or p_feedback_mode not in ('instant', 'end')
     or p_untimed is null
     or (not p_untimed and (p_duration_minutes is null or p_duration_minutes < 5 or p_duration_minutes > 180))
     or (p_untimed and p_duration_minutes is not null)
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

  v_summary := public.student_mock_pool_summary(p_subject_id);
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

  create temporary table if not exists pg_temp.mock_selection (
    question_id uuid primary key,
    source_year integer,
    pick_order integer not null
  ) on commit drop;
  truncate pg_temp.mock_selection;

  insert into pg_temp.mock_selection(question_id, source_year, pick_order)
  with eligible as (
    select q.id,
      coalesce((
        select min(p.year)
        from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = q.id
          and p.status = 'published'
          and p.paper_type = 'objective'
          and p.year is not null
      ), q.year) as source_year
    from public.questions q
    left join public.topics t on t.id = q.topic_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = 'objective'
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
      and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
      and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
      and (
        p_difficulty = 'mixed'
        or (q.difficulty_reviewed_at is not null and q.difficulty = case p_difficulty
          when 'easy' then 'easy'::public.difficulty_level
          when 'standard' then 'medium'::public.difficulty_level
          when 'challenging' then 'hard'::public.difficulty_level
        end)
      )
  ), balanced as (
    select id, source_year,
      row_number() over (
        partition by source_year
        order by md5(id::text || p_client_request_id::text)
      ) as year_rank
    from eligible
  ), chosen as (
    select id, source_year,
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
  select id, source_year, pick_order from chosen;

  perform 1
  from public.questions q
  join pg_temp.mock_selection m on m.question_id = q.id
  order by q.id
  for update of q;

  select count(*)::integer, count(distinct source_year) filter (where source_year is not null)::integer
    into v_selected, v_year_count
  from pg_temp.mock_selection;
  if v_selected is distinct from p_question_count then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  -- Revalidate the mutable question pool after acquiring the same question locks
  -- used by publication. A concurrent withdrawal therefore finishes first or waits.
  if exists (
    select 1
    from pg_temp.mock_selection m
    join public.questions q on q.id = m.question_id
    left join public.topics t on t.id = q.topic_id
    where q.subject_id is distinct from p_subject_id
       or q.status is distinct from 'published'
       or q.question_type is distinct from 'objective'
       or (q.topic_id is not null and (t.id is null or not t.is_active or t.subject_id is distinct from q.subject_id))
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

  v_started := clock_timestamp();
  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, practice_setup
  ) values (
    v_uid, p_subject_id, 'mock', 'mock', 'in_progress', p_client_request_id,
    v_started,
    case when p_untimed then null else v_started + make_interval(mins => p_duration_minutes) end,
    jsonb_build_object(
      'delivery', 'mock',
      'feedbackMode', p_feedback_mode,
      'questionType', 'objective',
      'untimed', p_untimed,
      'requestedCount', p_question_count,
      'actualCount', p_question_count,
      'availableCount', v_available,
      'durationMinutes', case when p_untimed then null else p_duration_minutes end,
      'difficulty', p_difficulty,
      'sourceYearCount', v_year_count
    )
  ) returning id into v_attempt;

  for v_row in
    select question_id, source_year, pick_order
    from pg_temp.mock_selection
    order by pick_order
  loop
    perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_order + 1);
    update public.attempt_questions
    set question_snapshot = question_snapshot || jsonb_build_object('sourceYear', v_row.source_year)
    where attempt_id = v_attempt and display_order = v_order;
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

revoke all on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid) from public, anon;
grant execute on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid) to authenticated;

create or replace function public.student_learning_finalize_due(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    select id
    from public.exam_attempts
    where student_id = p_student_id
      and status = 'in_progress'
      and learning_mode in ('past_paper', 'mock')
      and expires_at is not null
      and expires_at <= clock_timestamp()
    order by id
    for update
  loop
    perform public.student_learning_score(v_id, 'auto_submitted', 'time_expired');
  end loop;
end;
$$;

revoke all on function public.student_learning_finalize_due(uuid) from public, anon, authenticated;

create or replace function public.student_mock_save_answer(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_selected_option_id uuid,
  p_selection_revision bigint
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
  v_option jsonb;
  v_existing public.attempt_answers%rowtype;
  v_selection jsonb;
  v_now timestamptz;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'mock' or v_attempt.mode is distinct from 'mock' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress' and v_attempt.expires_at is not null and v_attempt.expires_at <= v_now then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'end' then
    raise exception 'LEARNING_USE_CHECK' using errcode = 'P0001';
  end if;
  if p_selection_revision is null or p_selection_revision < 1 or p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;
  select opt into v_option from jsonb_array_elements(v_aq.question_snapshot -> 'options') opt
  where opt ->> 'id' = p_selected_option_id::text limit 1;
  if v_option is null then raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023'; end if;
  v_selection := jsonb_build_object('optionId', v_option ->> 'id', 'label', v_option ->> 'label', 'text', v_option ->> 'text');

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    if v_existing.checked_at is not null then raise exception 'PRACTICE_ANSWER_LOCKED' using errcode = 'P0001'; end if;
    if p_selection_revision <= coalesce(v_existing.selection_revision, 0) then
      return jsonb_build_object('selection', v_existing.selection_snapshot, 'selectionRevision', v_existing.selection_revision, 'ignoredStale', true);
    end if;
    update public.attempt_answers set selection_snapshot = v_selection, selection_revision = p_selection_revision,
      answered_at = v_now, updated_at = v_now where id = v_existing.id;
  else
    insert into public.attempt_answers(attempt_question_id, student_id, selection_snapshot, selection_revision, answered_at)
    values (p_attempt_question_id, v_uid, v_selection, p_selection_revision, v_now);
  end if;
  return jsonb_build_object('selection', v_selection, 'selectionRevision', p_selection_revision, 'ignoredStale', false);
end;
$$;

revoke all on function public.student_mock_save_answer(uuid, uuid, uuid, bigint) from public, anon;
grant execute on function public.student_mock_save_answer(uuid, uuid, uuid, bigint) to authenticated;

create or replace function public.student_mock_check_answer(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_selected_option_id uuid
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
  v_option jsonb;
  v_key jsonb;
  v_selection jsonb;
  v_correct boolean;
  v_now timestamptz;
  v_has_existing boolean;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'mock' or v_attempt.mode is distinct from 'mock'
     or coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'instant'
  then raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001'; end if;
  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress' and v_attempt.expires_at is not null and v_attempt.expires_at <= v_now then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if p_attempt_question_id is null or p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;
  select answer_key_snapshot into v_key from public.attempt_answer_keys where attempt_question_id = v_aq.id;
  if v_key is null then raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001'; end if;
  select * into v_existing from public.attempt_answers where attempt_question_id = v_aq.id for update;
  v_has_existing := found;
  if v_has_existing and v_existing.checked_at is not null then
    return jsonb_build_object('attemptQuestionId', v_aq.id, 'selection', v_existing.selection_snapshot,
      'checkedAt', v_existing.checked_at, 'alreadyChecked', true,
      'feedback', jsonb_build_object('isCorrect', v_existing.is_correct,
        'correctOptionId', v_key ->> 'correctOptionId', 'correctLabel', v_key ->> 'correctLabel',
        'explanation', v_key ->> 'explanation'));
  end if;
  select opt into v_option from jsonb_array_elements(v_aq.question_snapshot -> 'options') opt
  where opt ->> 'id' = p_selected_option_id::text limit 1;
  if v_option is null then raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023'; end if;
  v_selection := jsonb_build_object('optionId', v_option ->> 'id', 'label', v_option ->> 'label', 'text', v_option ->> 'text');
  v_correct := (v_option ->> 'id') = (v_key ->> 'correctOptionId');
  if v_has_existing then
    update public.attempt_answers set selection_snapshot = v_selection,
      selection_revision = coalesce(selection_revision, 0) + 1, answered_at = v_now, checked_at = v_now,
      is_correct = v_correct, marks_awarded = case when v_correct then v_aq.maximum_marks else 0 end,
      updated_at = v_now where id = v_existing.id;
  else
    insert into public.attempt_answers(attempt_question_id, student_id, selection_snapshot, selection_revision,
      answered_at, checked_at, is_correct, marks_awarded)
    values (v_aq.id, v_uid, v_selection, 1, v_now, v_now, v_correct,
      case when v_correct then v_aq.maximum_marks else 0 end);
  end if;
  return jsonb_build_object('attemptQuestionId', v_aq.id, 'selection', v_selection, 'checkedAt', v_now,
    'alreadyChecked', false, 'feedback', jsonb_build_object('isCorrect', v_correct,
      'correctOptionId', v_key ->> 'correctOptionId', 'correctLabel', v_key ->> 'correctLabel',
      'explanation', v_key ->> 'explanation'));
end;
$$;

revoke all on function public.student_mock_check_answer(uuid, uuid, uuid) from public, anon;
grant execute on function public.student_mock_check_answer(uuid, uuid, uuid) to authenticated;

create or replace function public.student_mock_submit(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'mock' or v_attempt.mode is distinct from 'mock' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'in_progress' and v_attempt.expires_at is not null and v_attempt.expires_at <= clock_timestamp() then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then return public.student_learning_payload(p_attempt_id); end if;
  if v_attempt.status is distinct from 'in_progress' then raise exception 'PRACTICE_READONLY' using errcode = 'P0001'; end if;
  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_mock_submit(uuid) from public, anon;
grant execute on function public.student_mock_submit(uuid) to authenticated;

comment on function public.student_start_mock(uuid, integer, text, text, boolean, integer, uuid) is
  'Creates an idempotent frozen objective Mock. Selection is unique and interleaves canonical source years where possible.';
comment on function public.student_mock_check_answer(uuid, uuid, uuid) is
  'Instant Mock feedback: the first explicitly activated answer is final and reveals only that frozen question key.';
comment on function public.student_mock_save_answer(uuid, uuid, uuid, bigint) is
  'End-feedback Mock autosave. Past Paper and Learn attempts are rejected.';
