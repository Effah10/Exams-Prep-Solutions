-- ---------------------------------------------------------------------------
-- Corrections: atomic paired start, section-scoped payload, sectioned submit
-- ---------------------------------------------------------------------------

create or replace function public.student_full_exam_pair_valid(
  p_objective_paper_id uuid,
  p_theory_paper_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_obj public.exam_papers%rowtype;
  v_th public.exam_papers%rowtype;
  v_staff boolean;
  v_obj_key text;
  v_th_key text;
begin
  if p_objective_paper_id is null or p_theory_paper_id is null
     or p_objective_paper_id = p_theory_paper_id then
    return false;
  end if;
  select * into v_obj from public.exam_papers where id = p_objective_paper_id;
  if not found then return false; end if;
  select * into v_th from public.exam_papers where id = p_theory_paper_id;
  if not found then return false; end if;
  if v_obj.paper_type is distinct from 'objective'
     or v_th.paper_type is distinct from 'theory'
     or v_obj.status is distinct from 'published'
     or v_th.status is distinct from 'published'
     or v_obj.subject_id is distinct from v_th.subject_id then
    return false;
  end if;
  if public.student_past_paper_reason(p_objective_paper_id) is not null
     or public.student_past_paper_reason(p_theory_paper_id) is not null then
    return false;
  end if;

  select exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
      and p.theory_paper_id = p_theory_paper_id
  ) into v_staff;
  if v_staff then return true; end if;

  -- Auto-pair fingerprint mirrors fullExamMatchFingerprint (paper number excluded).
  if v_obj.year is null or v_th.year is null or v_obj.year is distinct from v_th.year then
    return false;
  end if;
  v_obj_key := lower(trim(coalesce(v_obj.exam_body, ''))) || '|' ||
               lower(trim(coalesce(v_obj.examination, ''))) || '|' ||
               lower(trim(coalesce(v_obj.session, ''))) || '|' ||
               lower(trim(coalesce(v_obj.country_code, '')));
  v_th_key := lower(trim(coalesce(v_th.exam_body, ''))) || '|' ||
              lower(trim(coalesce(v_th.examination, ''))) || '|' ||
              lower(trim(coalesce(v_th.session, ''))) || '|' ||
              lower(trim(coalesce(v_th.country_code, '')));
  if v_obj_key = '|||' or v_th_key = '|||' then
    return false;
  end if;
  return v_obj_key = v_th_key;
end;
$$;

revoke all on function public.student_full_exam_pair_valid(uuid, uuid) from public, anon;
grant execute on function public.student_full_exam_pair_valid(uuid, uuid) to authenticated;

-- Drop 2-arg start so the 3-arg form (with default) is the only entry point.
drop function if exists public.student_start_past_paper(uuid, uuid);

create or replace function public.student_start_past_paper(
  p_paper_id uuid,
  p_client_request_id uuid,
  p_follow_on_theory_paper_id uuid default null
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
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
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

  -- Atomic paired full exam: Objective + validated Theory in one sectioned attempt.
  if p_follow_on_theory_paper_id is not null then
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
    when v_paired then 'mixed'
    when v_paper.paper_type = 'theory' then 'theory'
    when v_paper.paper_type = 'mixed' then 'mixed'
    else 'objective'
  end;
  v_expires := case
    when v_sectioned then v_started + make_interval(mins => v_a_mins)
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
    jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', case when v_paired then 'mixed' else v_paper.paper_type end,
      'durationMinutes', case
        when v_paired then coalesce(v_a_mins, 0) + coalesce(v_b_mins, 0)
        else v_paper.duration_minutes
      end,
      'instructions', v_paper.instructions,
      'questionCount', cardinality(v_ids),
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_paper.paper_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end,
      'expectedQuestionCount', v_paper.expected_question_count,
      'sectionADurationMinutes', case when v_sectioned then v_a_mins else v_paper.section_a_duration_minutes end,
      'sectionBDurationMinutes', case when v_sectioned then v_b_mins else v_paper.section_b_duration_minutes end,
      'followOnPaperId', v_follow_on
    ),
    jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', v_type,
      'untimed', false,
      'requestedCount', cardinality(v_ids),
      'actualCount', cardinality(v_ids),
      'availableCount', cardinality(v_ids),
      'durationMinutes', v_paper.duration_minutes,
      'paperId', v_paper.id,
      'pairedFullExam', v_paired,
      'followOnPaperId', v_follow_on,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end
    ),
    case when v_sectioned then 'sectioned' else 'legacy' end,
    case when v_sectioned then 'A' else null end,
    case when v_sectioned then v_expires else null end,
    null,
    case when v_sectioned then v_a_mins else null end,
    case when v_sectioned then v_b_mins else null end,
    v_follow_on
  )
  returning id into v_attempt;

  -- Capture Objective paper questions only for paired starts; native mixed captures both
  -- but payload returns the active section only until the paper is finished.
  for v_row in
    select epq.question_id, epq.source_number, epq.marks, q.question_type
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    if v_paired and v_row.question_type = 'theory' then
      continue;
    end if;
    if v_row.question_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if not v_paired and v_order is distinct from cardinality(v_ids) then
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

revoke all on function public.student_start_past_paper(uuid, uuid, uuid) from public, anon;
grant execute on function public.student_start_past_paper(uuid, uuid, uuid) to authenticated;

-- Attach: same pair is idempotent; different follow-on rejected; legacy untouched.
create or replace function public.student_attach_full_exam_follow_on(
  p_attempt_id uuid,
  p_theory_paper_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Already paired with the same theory paper: harmless.
  if v_attempt.follow_on_paper_id is not null
     and v_attempt.follow_on_paper_id = p_theory_paper_id
     and v_attempt.section_mode = 'sectioned' then
    return public.student_learning_payload(p_attempt_id);
  end if;

  -- Different follow-on on an already paired attempt: reject.
  if v_attempt.follow_on_paper_id is not null
     and v_attempt.follow_on_paper_id is distinct from p_theory_paper_id then
    raise exception 'PRACTICE_FOLLOW_ON_MISMATCH' using errcode = 'P0001';
  end if;

  -- Leave Objective-only and already-active legacy attempts unchanged.
  if coalesce(v_attempt.section_mode, 'legacy') = 'legacy'
     or v_attempt.follow_on_paper_id is null then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_attach_full_exam_follow_on(uuid, uuid) from public, anon;
grant execute on function public.student_attach_full_exam_follow_on(uuid, uuid) to authenticated;

-- Payload: active-section question filter for sectioned attempts.
create or replace function public.student_learning_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_review jsonb := '[]'::jsonb;
  v_theory_review jsonb := '[]'::jsonb;
  v_row record;
  v_done boolean;
  v_reveal boolean;
  v_qtype text;
  v_include boolean;
  v_active text;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory'
     or coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'theory' then
    return public.student_theory_learning_payload(p_attempt_id)
      || jsonb_build_object('section', public.attempt_section_payload(v_attempt));
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', 'objective') not in ('objective', 'mixed') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_done := v_attempt.status in ('submitted', 'auto_submitted')
    or (v_attempt.section_mode = 'sectioned' and v_attempt.active_section = 'done');
  v_reveal := v_done;
  v_active := v_attempt.active_section;

  -- Break: transition info only (no question bodies / keys).
  if v_attempt.section_mode = 'sectioned'
     and v_attempt.status = 'in_progress'
     and v_active = 'break' then
    return jsonb_build_object(
      'attemptId', v_attempt.id,
      'subjectId', v_attempt.subject_id,
      'mode', v_attempt.mode,
      'learningMode', v_attempt.learning_mode,
      'status', v_attempt.status,
      'startedAt', v_attempt.started_at,
      'expiresAt', null,
      'serverNow', clock_timestamp(),
      'submittedAt', v_attempt.submitted_at,
      'practiceSetup', v_attempt.practice_setup,
      'paper', v_attempt.paper_snapshot,
      'objectiveScore', null,
      'maximumScore', null,
      'percentage', null,
      'questions', '[]'::jsonb,
      'counts', v_attempt.practice_setup -> 'sectionACounts',
      'review', null,
      'theoryReview', null,
      'section', public.attempt_section_payload(v_attempt)
    );
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_snapshot,
           aa.selection_snapshot, aa.selection_revision, aa.theory_responses,
           aa.answered_at, aa.checked_at, aa.flagged_at,
           aa.is_correct, aa.marks_awarded,
           case when v_reveal then ak.answer_key_snapshot end as revealed_key,
           (
             q.id is null
             or q.status is distinct from 'published'
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_qtype := coalesce(v_row.question_snapshot ->> 'questionType', 'objective');
    v_include := true;
    if v_attempt.section_mode = 'sectioned' and not v_done then
      if v_active = 'A' then
        v_include := v_qtype = 'objective';
      elsif v_active = 'B' then
        v_include := v_qtype = 'theory';
      else
        v_include := false;
      end if;
    end if;
    if not v_include then
      continue;
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'selection', v_row.selection_snapshot,
      'selectionRevision', coalesce(v_row.selection_revision, 0),
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'answeredAt', v_row.answered_at,
      'checkedAt', case when v_reveal then v_row.checked_at else null end,
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', case
        when not v_reveal or v_row.checked_at is null or v_qtype <> 'objective' then null
        else jsonb_build_object(
          'isCorrect', v_row.is_correct,
          'correctOptionId', v_row.revealed_key ->> 'correctOptionId',
          'correctLabel', v_row.revealed_key ->> 'correctLabel',
          'explanation', v_row.revealed_key ->> 'explanation'
        )
      end
    ));

    if v_done and v_qtype = 'objective' then
      v_review := v_review || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_row.attempt_question_id,
        'displayOrder', v_row.display_order,
        'question', v_row.question_snapshot,
        'selection', v_row.selection_snapshot,
        'isCorrect', v_row.is_correct,
        'marksAwarded', v_row.marks_awarded,
        'correctOptionId', v_row.revealed_key ->> 'correctOptionId',
        'correctLabel', v_row.revealed_key ->> 'correctLabel',
        'explanation', v_row.revealed_key ->> 'explanation',
        'contentChanged', v_row.content_changed,
        'itemType', 'objective'
      ));
    elsif v_done and v_qtype = 'theory' then
      v_theory_review := v_theory_review || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_row.attempt_question_id,
        'displayOrder', v_row.display_order,
        'question', v_row.question_snapshot,
        'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
        'contentChanged', v_row.content_changed,
        'itemType', 'theory',
        'markingStatus', 'awaiting'
      ));
    end if;
  end loop;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'subjectId', v_attempt.subject_id,
    'mode', v_attempt.mode,
    'learningMode', v_attempt.learning_mode,
    'status', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'expiresAt', v_attempt.expires_at,
    'serverNow', clock_timestamp(),
    'submittedAt', v_attempt.submitted_at,
    'practiceSetup', v_attempt.practice_setup,
    'paper', v_attempt.paper_snapshot,
    'objectiveScore', case when v_reveal then v_attempt.objective_score else null end,
    'maximumScore', case when v_reveal then v_attempt.maximum_score else null end,
    'percentage', case when v_reveal then v_attempt.percentage else null end,
    'questions', v_items,
    'counts', case
      when v_reveal then v_attempt.practice_setup -> 'resultCounts'
      when v_attempt.section_mode = 'sectioned' and v_active = 'A'
        then null
      else v_attempt.practice_setup -> 'resultCounts'
    end,
    'review', case when v_done then v_review else null end,
    'theoryReview', case when v_done then v_theory_review else null end,
    'section', public.attempt_section_payload(v_attempt)
  );
end;
$$;

revoke all on function public.student_learning_payload(uuid) from public, anon, authenticated;

-- Submit identifies intended section so a delayed A request cannot finish B.
drop function if exists public.student_learning_submit(uuid);

create or replace function public.student_learning_submit(
  p_attempt_id uuid,
  p_section text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
  v_want text := nullif(upper(trim(coalesce(p_section, ''))), '');
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  if v_want is not null and v_want not in ('A', 'B') then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  -- Sectioned expiry first (idempotent).
  if v_attempt.section_mode = 'sectioned' and v_attempt.status = 'in_progress' then
    if v_attempt.active_section = 'A'
       and v_attempt.section_a_expires_at is not null
       and v_attempt.section_a_expires_at <= v_now then
      -- Delayed A submit / expiry while still on A.
      if v_want is null or v_want = 'A' then
        return public.student_close_section_a(p_attempt_id, 'time_expired');
      end if;
    end if;
    if v_attempt.active_section = 'B'
       and v_attempt.section_b_expires_at is not null
       and v_attempt.section_b_expires_at <= v_now then
      if v_want is null or v_want = 'B' then
        perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
        update public.exam_attempts
        set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
        where id = p_attempt_id;
        perform public.ranking_try_record(p_attempt_id);
        return public.student_learning_payload(p_attempt_id);
      end if;
    end if;
  elsif v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;

  if v_attempt.status in ('submitted', 'auto_submitted') then
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  -- Delayed Section A submit after A already closed / B started: leave B open.
  if v_attempt.section_mode = 'sectioned' and v_want = 'A' then
    if v_attempt.active_section is distinct from 'A' then
      return public.student_learning_payload(p_attempt_id);
    end if;
    return public.student_close_section_a(p_attempt_id, 'student');
  end if;

  if v_attempt.section_mode = 'sectioned' and v_want = 'B' then
    if v_attempt.active_section is distinct from 'B' then
      -- Never close B (or finish) from a mismatched section intent.
      return public.student_learning_payload(p_attempt_id);
    end if;
  elsif v_attempt.section_mode = 'sectioned' and v_want is null then
    -- Legacy callers without section: map by active section.
    if v_attempt.active_section = 'A' then
      return public.student_close_section_a(p_attempt_id, 'student');
    end if;
    if v_attempt.active_section = 'break' then
      return public.student_learning_payload(p_attempt_id);
    end if;
    if v_attempt.active_section is distinct from 'B' then
      return public.student_learning_payload(p_attempt_id);
    end if;
  end if;

  if v_attempt.section_mode = 'sectioned' and v_attempt.active_section = 'break' then
    return public.student_learning_payload(p_attempt_id);
  end if;

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory'
     and not public.student_theory_selection_ready(p_attempt_id) then
    raise exception 'THEORY_SELECTION_INCOMPLETE' using errcode = 'P0001';
  end if;

  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  if v_attempt.section_mode = 'sectioned' then
    update public.exam_attempts
    set active_section = 'done',
        section_b_closed_at = coalesce(section_b_closed_at, v_now)
    where id = p_attempt_id;
  end if;
  perform public.ranking_try_record(p_attempt_id);
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_learning_submit(uuid, text) from public, anon;
grant execute on function public.student_learning_submit(uuid, text) to authenticated;
