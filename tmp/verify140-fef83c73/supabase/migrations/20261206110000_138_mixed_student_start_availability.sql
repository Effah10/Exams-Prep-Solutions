-- Hosted English Language 1993 returns student_past_paper_reason = 'unsupported'
-- with paper_type mixed, 0 drafts, and a clean publication_check. That means the
-- deployed reason/start helpers still lack the mixed branches from migration 129
-- (catalogue 137 can list mixed papers while start stays blocked).
--
-- This migration:
--   1) Restores mixed support in student_past_paper_reason (availability).
--   2) Restores mixed support in student_start_past_paper + learning payload/save
--      (attempt start and in-session theory answers).
--   3) Keeps admin_set_exam_paper_status promoting drafts on future publishes.
-- It does NOT bulk-promote historical drafts.

-- ---------------------------------------------------------------------------
-- Future publishes via set-status: promote drafts (same as admin_publish).
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_exam_paper_status(
  p_paper_id uuid,
  p_status public.question_status,
  p_confirm_questions boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_before public.exam_papers%rowtype;
  v_check jsonb;
  v_action text;
  v_published uuid[] := '{}';
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_before from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_status = v_before.status then raise exception 'PAPER_STATUS_UNCHANGED' using errcode = '22023'; end if;
  if p_status = 'published' or v_before.status = 'published' then
    if not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;
  end if;
  if p_status = 'published' and v_before.expected_question_count is null and p_confirm_questions then
    update public.exam_papers set questions_confirmed = true where id = p_paper_id;
  end if;
  if p_status = 'published' then
    v_check := public.exam_paper_publication_check(p_paper_id);
    if not coalesce((v_check ->> 'publishable')::boolean, false) then
      raise exception 'PAPER_NOT_READY:%', v_check::text using errcode = '23514';
    end if;
    if coalesce(v_check -> 'paperIssues', '[]'::jsonb) ? 'confirm_questions'
       and not coalesce((select questions_confirmed from public.exam_papers where id = p_paper_id), false)
    then
      raise exception 'PAPER_NOT_READY:%', v_check::text using errcode = '23514';
    end if;

    with promoted as (
      update public.questions q
      set status = 'published',
          version = q.version + 1
      from public.exam_paper_questions epq
      where epq.paper_id = p_paper_id
        and epq.question_id = q.id
        and q.status = 'draft'
      returning q.id
    )
    select coalesce(array_agg(id order by id), '{}'::uuid[]) into v_published from promoted;

    if cardinality(v_published) > 0 then
      insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
      values (
        v_uid,
        'publish_exam_paper_questions',
        'exam_papers',
        p_paper_id,
        jsonb_build_object('questionIds', to_jsonb(v_published), 'count', cardinality(v_published), 'via', 'set_status')
      );
    end if;
  end if;

  update public.exam_papers set status = p_status, updated_by = v_uid where id = p_paper_id;
  v_action := case
    when p_status = 'published' then 'publish_exam_paper'
    when p_status = 'archived' then 'archive_exam_paper'
    when v_before.status = 'published' then 'withdraw_exam_paper'
    else 'restore_exam_paper'
  end;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', p_paper_id, jsonb_build_object('previousStatus', v_before.status, 'status', p_status));
  return p_paper_id;
end;
$$;

revoke all on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) to authenticated;

comment on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) is
  'Set paper status. Publishing uses exam_paper_publication_check and promotes draft members (same as admin_publish_exam_paper).';

-- ---------------------------------------------------------------------------
-- Availability: mixed papers (plus clearer unpublished_members)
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
  v_unpublished integer := 0;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return 'not_found'; end if;
  if not exists (select 1 from public.subjects s where s.id = v_paper.subject_id and s.is_active) then
    return 'inactive_subject';
  end if;
  if v_paper.status is distinct from 'published' then return 'not_published'; end if;

  select count(*)::integer into v_members
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  select count(*)::integer into v_unpublished
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  where epq.paper_id = p_paper_id
    and q.status is distinct from 'published';

  if v_paper.paper_type = 'theory' then
    if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null
       or cardinality(public.exam_paper_selection_issues(p_paper_id)) > 0 then
      return 'selection_rule';
    end if;
    if v_paper.expected_question_count is null then return 'incomplete'; end if;
    if v_members < 1 or v_members is distinct from v_paper.expected_question_count then
      return 'incomplete';
    end if;
    if v_unpublished > 0 then return 'unpublished_members'; end if;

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
    if v_members < 1 then return 'incomplete'; end if;
    if v_paper.expected_question_count is not null and v_members is distinct from v_paper.expected_question_count then
      return 'incomplete';
    end if;
    if v_unpublished > 0 then return 'unpublished_members'; end if;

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
  if v_members < 1 then return 'incomplete'; end if;
  if v_paper.expected_question_count is not null and v_members is distinct from v_paper.expected_question_count then
    return 'incomplete';
  end if;
  if v_unpublished > 0 then return 'unpublished_members'; end if;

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

comment on function public.student_past_paper_reason(uuid) is
  'Null when a published objective, theory, or mixed past paper can start. unsupported is only for paper types outside those three.';

-- ---------------------------------------------------------------------------
-- Start path: mixed questionType + per-member objective/theory capture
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

comment on function public.student_start_past_paper(uuid, uuid) is
  'Start a published past paper attempt. Supports objective, theory, and mixed papers. Entitlement is enforced via student_practice_assert_access; delivery via student_past_paper_reason.';

-- ---------------------------------------------------------------------------
-- Payload / theory save: accept mixed attempts (objective+theory sections)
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
