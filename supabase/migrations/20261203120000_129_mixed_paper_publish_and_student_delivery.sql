-- 128: Align exam_paper_readiness with optional objective explanations (matching
-- exam_paper_publication_check in 125 and import_explanation_optional in 104), and
-- enable student delivery of published mixed (objective + theory) past papers.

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
          (select count(*) from public.question_options qo where qo.question_id = q.id) < 2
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

-- ---------------------------------------------------------------------------
-- Student past paper eligibility: support mixed papers & optional explanations
-- ---------------------------------------------------------------------------

create or replace function public.student_past_paper_reason(p_paper_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_members integer := 0;
  v_ready integer := 0;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return 'not_found'; end if;
  if not exists (select 1 from public.subjects s where s.id = v_paper.subject_id and s.is_active) then
    return 'inactive_subject';
  end if;
  if v_paper.status is distinct from 'published' then return 'not_published'; end if;

  if v_paper.paper_type = 'theory' then
    if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null
       or cardinality(public.exam_paper_selection_issues(p_paper_id)) > 0 then
      return 'selection_rule';
    end if;
    if v_paper.expected_question_count is null then return 'incomplete'; end if;

    select count(*)::integer into v_members
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id;
    if v_members < 1 or v_members is distinct from v_paper.expected_question_count then
      return 'incomplete';
    end if;

    select count(*)::integer into v_ready
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    left join public.topics t on t.id = q.topic_id
    where epq.paper_id = p_paper_id
      and q.subject_id = v_paper.subject_id
      and q.status = 'published'
      and q.question_type = 'theory'
      and public.theory_question_is_deliverable(q.id)
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active));
    if v_ready is distinct from v_members then return 'not_ready'; end if;
    return null;
  end if;

  if v_paper.paper_type = 'mixed' then
    if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;
    select count(*)::integer into v_members
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id;
    if v_members < 1 then return 'incomplete'; end if;
    if v_paper.expected_question_count is not null and v_members is distinct from v_paper.expected_question_count then
      return 'incomplete';
    end if;

    select count(*)::integer into v_ready
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    left join public.topics t on t.id = q.topic_id
    where epq.paper_id = p_paper_id
      and q.subject_id = v_paper.subject_id
      and q.status = 'published'
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
      and (
        (
          q.question_type = 'objective'
          and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
          and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
        )
        or (
          q.question_type = 'theory'
          and public.theory_question_is_deliverable(q.id)
        )
      );
    if v_ready is distinct from v_members then return 'not_ready'; end if;
    return null;
  end if;

  if v_paper.paper_type is distinct from 'objective' then return 'unsupported'; end if;
  if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;

  select count(*)::integer into v_members
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  if v_members < 1 then return 'incomplete'; end if;
  if v_paper.expected_question_count is not null and v_members is distinct from v_paper.expected_question_count then
    return 'incomplete';
  end if;

  select count(*)::integer into v_ready
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  left join public.topics t on t.id = q.topic_id
  where epq.paper_id = p_paper_id
    and q.subject_id = v_paper.subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
    and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
    and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1;

  if v_ready is distinct from v_members then return 'not_ready'; end if;
  return null;
end;
$$;

revoke all on function public.student_past_paper_reason(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Student start past paper: capture each member according to its question_type
-- ---------------------------------------------------------------------------

create or replace function public.student_start_past_paper(p_paper_id uuid, p_client_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_paper public.exam_papers%rowtype;
  v_reason text;
  v_started timestamptz := clock_timestamp();
  v_attempt uuid;
  v_row record;
  v_order integer := 0;
  v_ids uuid[] := '{}';
  v_ids_now uuid[] := '{}';
  v_type text;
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
  v_started := clock_timestamp();
  v_type := case
    when v_paper.paper_type = 'theory' then 'theory'
    when v_paper.paper_type = 'mixed' then 'mixed'
    else 'objective'
  end;

  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup
  ) values (
    v_uid, v_paper.subject_id, 'practice', 'past_paper', 'in_progress', p_client_request_id,
    v_started, v_started + make_interval(mins => v_paper.duration_minutes), p_paper_id,
    jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', v_paper.paper_type,
      'durationMinutes', v_paper.duration_minutes,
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
      'expectedQuestionCount', v_paper.expected_question_count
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
    )
  )
  returning id into v_attempt;

  for v_row in
    select epq.question_id, epq.source_number, epq.marks, q.question_type
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    if v_row.question_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if v_order is distinct from cardinality(v_ids) then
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

revoke all on function public.student_start_past_paper(uuid, uuid) from public, anon;
grant execute on function public.student_start_past_paper(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Student learning payload & theory response save: support mixed attempts
-- (never reveal answer keys, model answers, or marking guides before submission)
-- ---------------------------------------------------------------------------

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
  v_row record;
  v_done boolean;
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
    return public.student_theory_learning_payload(p_attempt_id);
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', 'objective') not in ('objective', 'mixed') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_done := v_attempt.status in ('submitted', 'auto_submitted');

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_snapshot,
           aa.selection_snapshot, aa.selection_revision, aa.theory_responses,
           aa.answered_at, aa.checked_at, aa.flagged_at,
           aa.is_correct, aa.marks_awarded,
           case when aa.checked_at is not null or v_done then ak.answer_key_snapshot end as revealed_key,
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
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'selection', v_row.selection_snapshot,
      'selectionRevision', coalesce(v_row.selection_revision, 0),
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'answeredAt', v_row.answered_at,
      'checkedAt', v_row.checked_at,
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', case
        when v_row.checked_at is null then null
        else jsonb_build_object(
          'isCorrect', v_row.is_correct,
          'correctOptionId', v_row.revealed_key ->> 'correctOptionId',
          'correctLabel', v_row.revealed_key ->> 'correctLabel',
          'explanation', v_row.revealed_key ->> 'explanation'
        )
      end
    ));

    if v_done and coalesce(v_row.question_snapshot ->> 'questionType', 'objective') = 'objective' then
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
        'contentChanged', v_row.content_changed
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
    'objectiveScore', v_attempt.objective_score,
    'maximumScore', v_attempt.maximum_score,
    'percentage', v_attempt.percentage,
    'questions', v_items,
    'counts', v_attempt.practice_setup -> 'resultCounts',
    'review', case when v_done then v_review else null end
  );
end;
$$;

revoke all on function public.student_learning_payload(uuid) from public, anon, authenticated;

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
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') not in ('theory', 'mixed') then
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
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    v_prev := coalesce(nullif(v_existing.theory_responses -> p_node_key ->> 'revision', '')::bigint, 0);
    if p_revision < v_prev then
      return jsonb_build_object(
        'closed', false,
        'nodeKey', p_node_key,
        'text', coalesce(v_existing.theory_responses -> p_node_key ->> 'text', ''),
        'revision', v_prev,
        'ignoredStale', true
      );
    end if;
    v_stored := coalesce(v_existing.theory_responses, '{}'::jsonb)
      || jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision, 'savedAt', v_now));
    update public.attempt_answers
    set theory_responses = v_stored, answered_at = v_now, updated_at = v_now
    where id = v_existing.id;
  else
    v_stored := jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision, 'savedAt', v_now));
    insert into public.attempt_answers (attempt_question_id, theory_responses, answered_at)
    values (p_attempt_question_id, v_stored, v_now);
  end if;

  return jsonb_build_object(
    'closed', false,
    'nodeKey', p_node_key,
    'text', v_text,
    'revision', p_revision,
    'ignoredStale', false
  );
end;
$$;

revoke all on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) from public, anon;
grant execute on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) to authenticated;

create or replace function public.student_learning_score(
  p_attempt_id uuid,
  p_status public.attempt_status,
  p_reason public.submission_reason
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_row record;
  v_score numeric(8, 2) := 0;
  v_max numeric(8, 2) := 0;
  v_correct integer := 0;
  v_incorrect integer := 0;
  v_unanswered integer := 0;
  v_count integer := 0;
  v_obj_count integer := 0;
  v_selected text;
  v_key text;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    return;
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    perform public.student_learning_close_theory(p_attempt_id, p_status, p_reason);
    return;
  end if;

  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  select count(*)::integer into v_obj_count
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id
    and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective';

  if v_count < 1
     or (select count(*) from public.attempt_questions aq
         join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
         where aq.attempt_id = p_attempt_id
           and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective') is distinct from v_obj_count
     or coalesce((v_attempt.practice_setup ->> 'actualCount')::integer, -1) is distinct from v_count
  then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.maximum_marks, aq.question_snapshot,
           aa.id as answer_id, aa.selection_snapshot, ak.answer_key_snapshot
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
    order by aq.display_order
  loop
    v_key := v_row.answer_key_snapshot ->> 'correctOptionId';
    if coalesce(v_row.maximum_marks, 0) <= 0 or v_key is null
       or not exists (
         select 1 from jsonb_array_elements(v_row.question_snapshot -> 'options') opt
         where opt ->> 'id' = v_key
       )
    then
      raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;

    v_max := v_max + v_row.maximum_marks;
    v_selected := nullif(v_row.selection_snapshot ->> 'optionId', '');
    if v_selected is null then
      v_unanswered := v_unanswered + 1;
      if v_row.answer_id is not null then
        update public.attempt_answers
        set is_correct = null, marks_awarded = 0, updated_at = v_now
        where id = v_row.answer_id;
      end if;
    elsif v_selected = v_key then
      v_correct := v_correct + 1;
      v_score := v_score + v_row.maximum_marks;
      update public.attempt_answers
      set is_correct = true, marks_awarded = v_row.maximum_marks, updated_at = v_now
      where id = v_row.answer_id;
    else
      v_incorrect := v_incorrect + 1;
      update public.attempt_answers
      set is_correct = false, marks_awarded = 0, updated_at = v_now
      where id = v_row.answer_id;
    end if;
  end loop;

  update public.exam_attempts
  set status = p_status,
      submitted_at = v_now,
      submission_reason = p_reason,
      objective_score = v_score,
      maximum_score = nullif(v_max, 0),
      percentage = case when v_max > 0 then round((v_score / v_max) * 100, 2) else null end,
      time_used_seconds = greatest(0, floor(extract(epoch from (v_now - started_at)))::integer),
      practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'resultCounts', jsonb_build_object('correct', v_correct, 'incorrect', v_incorrect, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;
end;
$$;

revoke all on function public.student_learning_score(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;
