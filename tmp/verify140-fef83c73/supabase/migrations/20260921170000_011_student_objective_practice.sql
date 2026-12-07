-- Student objective practice: attempt lifecycle RPCs (untimed).
-- Extends exam_attempts / attempt_questions / attempt_answers / attempt_answer_keys.
-- Does NOT grant students SELECT on questions or question_options.
-- Entitlement: reuses public.has_active_entitlement(auth.uid()) — no free access invented.
--
-- Product: shared Ghana learning bank for GH, NG, SL, LR, GM.
-- Do not apply remotely until migration history for 009/010 is verified.
--
-- Hardening vs earlier 011 draft:
-- * Exactly one correct option (no max(uuid)).
-- * Monotonic selection_revision (not wall-clock) for save/clear; clear keeps the row.
-- * Attempt must be untimed objective practice (mode=practice, exam_id null, setup flags).
-- * Submit validates full question/key set; no silent key skips; no max_score=1 fallback.
-- * selected_option_id left null — answers store selection_snapshot only (FK-safe).

-- ---------------------------------------------------------------------------
-- Schema extensions
-- ---------------------------------------------------------------------------

alter table public.exam_attempts
  add column if not exists client_request_id uuid,
  add column if not exists practice_setup jsonb;

comment on column public.exam_attempts.client_request_id is
  'Client-generated idempotency key for practice start. Unique per student when set.';

comment on column public.exam_attempts.practice_setup is
  'Practice setup + result snapshot: topic filter, counts, untimed/objective flags, resultCounts.';

create unique index if not exists exam_attempts_student_client_request_uidx
  on public.exam_attempts (student_id, client_request_id)
  where client_request_id is not null;

alter table public.attempt_answers
  add column if not exists selection_revision bigint not null default 0,
  add column if not exists selection_snapshot jsonb;

comment on column public.attempt_answers.selection_revision is
  'Monotonic client revision for conflict detection. Incoming save/clear must be strictly greater.';

comment on column public.attempt_answers.selection_snapshot is
  'Frozen selected option {optionId,label,text} or null when cleared. Prefer this over selected_option_id.';

-- Drop draft wall-clock column if a prior local apply created it.
alter table public.attempt_answers
  drop column if exists client_selection_at;

-- ---------------------------------------------------------------------------
-- Entitlement probe
-- ---------------------------------------------------------------------------

create or replace function public.student_has_active_entitlement()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_student()
    and public.has_active_entitlement(auth.uid());
$$;

revoke all on function public.student_has_active_entitlement() from public;
revoke all on function public.student_has_active_entitlement() from anon;
grant execute on function public.student_has_active_entitlement() to authenticated;

-- ---------------------------------------------------------------------------
-- Access / attempt-type helpers (internal)
-- ---------------------------------------------------------------------------

create or replace function public.student_practice_assert_access()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  if not public.has_active_entitlement(v_uid) then
    raise exception 'PRACTICE_NOT_ENTITLED' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.student_practice_assert_access() from public;
revoke all on function public.student_practice_assert_access() from anon, authenticated;

create or replace function public.student_practice_assert_attempt(
  p_attempt_id uuid,
  p_uid uuid,
  p_for_update boolean default false
)
returns public.exam_attempts
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
begin
  if p_for_update then
    select * into v_attempt
    from public.exam_attempts
    where id = p_attempt_id
    for update;
  else
    select * into v_attempt
    from public.exam_attempts
    where id = p_attempt_id;
  end if;

  if not found or v_attempt.student_id is distinct from p_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Untimed objective practice only (reject mock / exam-backed / theory / legacy).
  if v_attempt.mode is distinct from 'practice'
     or v_attempt.exam_id is not null
     or v_attempt.practice_setup is null
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'objective'
     or coalesce((v_attempt.practice_setup ->> 'untimed')::boolean, false) is not true
  then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  return v_attempt;
end;
$$;

revoke all on function public.student_practice_assert_attempt(uuid, uuid, boolean) from public;
revoke all on function public.student_practice_assert_attempt(uuid, uuid, boolean) from anon, authenticated;

create or replace function public.student_practice_safe_question_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_counts jsonb;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  v_attempt := public.student_practice_assert_attempt(p_attempt_id, v_uid, false);

  for v_row in
    select
      aq.id as attempt_question_id,
      aq.display_order,
      aq.question_snapshot,
      aa.selection_snapshot,
      aa.selection_revision,
      aa.answered_at
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'attemptQuestionId', v_row.attempt_question_id,
        'displayOrder', v_row.display_order,
        'question', v_row.question_snapshot,
        'selection', v_row.selection_snapshot,
        'selectionRevision', coalesce(v_row.selection_revision, 0),
        'answeredAt', v_row.answered_at
      )
    );
  end loop;

  v_counts := v_attempt.practice_setup -> 'resultCounts';

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'subjectId', v_attempt.subject_id,
    'mode', v_attempt.mode,
    'status', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'submittedAt', v_attempt.submitted_at,
    'practiceSetup', v_attempt.practice_setup,
    'objectiveScore', v_attempt.objective_score,
    'maximumScore', v_attempt.maximum_score,
    'percentage', v_attempt.percentage,
    'questions', v_items,
    'counts', v_counts
  );
end;
$$;

revoke all on function public.student_practice_safe_question_payload(uuid) from public;
revoke all on function public.student_practice_safe_question_payload(uuid) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Availability
-- ---------------------------------------------------------------------------

create or replace function public.student_objective_practice_availability(
  p_subject_id uuid,
  p_topic_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_available integer := 0;
  v_subject_active boolean := false;
  v_topic_ok boolean := true;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select s.is_active into v_subject_active
  from public.subjects s
  where s.id = p_subject_id;

  if not coalesce(v_subject_active, false) then
    return jsonb_build_object(
      'subjectId', p_subject_id,
      'topicId', p_topic_id,
      'availableCount', 0,
      'entitled', public.has_active_entitlement(v_uid),
      'untimed', true
    );
  end if;

  if p_topic_id is not null then
    select exists (
      select 1
      from public.topics t
      where t.id = p_topic_id
        and t.subject_id = p_subject_id
        and t.is_active = true
    ) into v_topic_ok;
  end if;

  if not v_topic_ok then
    return jsonb_build_object(
      'subjectId', p_subject_id,
      'topicId', p_topic_id,
      'availableCount', 0,
      'entitled', public.has_active_entitlement(v_uid),
      'untimed', true
    );
  end if;

  -- Only count questions with ≥2 options and exactly one correct option.
  select count(*)::integer into v_available
  from public.questions q
  inner join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.subject_id = p_subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and t.is_active = true
    and (p_topic_id is null or q.topic_id = p_topic_id)
    and (
      select count(*) from public.question_options qo where qo.question_id = q.id
    ) >= 2
    and (
      select count(*) from public.question_options qo
      where qo.question_id = q.id and qo.is_correct = true
    ) = 1;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'topicId', p_topic_id,
    'availableCount', v_available,
    'entitled', public.has_active_entitlement(v_uid),
    'untimed', true
  );
end;
$$;

revoke all on function public.student_objective_practice_availability(uuid, uuid) from public;
revoke all on function public.student_objective_practice_availability(uuid, uuid) from anon;
grant execute on function public.student_objective_practice_availability(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Start attempt (idempotent)
-- ---------------------------------------------------------------------------

create or replace function public.student_start_objective_practice(
  p_subject_id uuid,
  p_topic_id uuid,
  p_requested_count integer,
  p_client_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing_id uuid;
  v_available integer;
  v_actual integer;
  v_attempt_id uuid;
  v_question record;
  v_order integer := 0;
  v_aq_id uuid;
  v_options jsonb;
  v_correct_id uuid;
  v_correct_label text;
  v_correct_count integer;
  v_option_count integer;
  v_snapshot jsonb;
  v_key jsonb;
  v_explanation text;
  v_question_text text;
  v_question_version integer;
  v_captured integer := 0;
begin
  v_uid := public.student_practice_assert_access();

  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  if p_requested_count is null or p_requested_count < 1 or p_requested_count > 50 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select ea.id into v_existing_id
  from public.exam_attempts ea
  where ea.student_id = v_uid
    and ea.client_request_id = p_client_request_id
  limit 1;

  if v_existing_id is not null then
    return public.student_practice_safe_question_payload(v_existing_id);
  end if;

  if not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.is_active = true
  ) then
    raise exception 'PRACTICE_SUBJECT_UNAVAILABLE' using errcode = 'P0002';
  end if;

  if p_topic_id is not null and not exists (
    select 1
    from public.topics t
    where t.id = p_topic_id
      and t.subject_id = p_subject_id
      and t.is_active = true
  ) then
    raise exception 'PRACTICE_TOPIC_UNAVAILABLE' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_available
  from public.questions q
  inner join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.subject_id = p_subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and t.is_active = true
    and (p_topic_id is null or q.topic_id = p_topic_id)
    and (
      select count(*) from public.question_options qo where qo.question_id = q.id
    ) >= 2
    and (
      select count(*) from public.question_options qo
      where qo.question_id = q.id and qo.is_correct = true
    ) = 1;

  if v_available < 1 then
    raise exception 'PRACTICE_NO_QUESTIONS' using errcode = 'P0002';
  end if;

  v_actual := least(p_requested_count, v_available);

  insert into public.exam_attempts (
    student_id,
    exam_id,
    subject_id,
    mode,
    status,
    client_request_id,
    practice_setup
  )
  values (
    v_uid,
    null,
    p_subject_id,
    'practice',
    'in_progress',
    p_client_request_id,
    jsonb_build_object(
      'topicId', p_topic_id,
      'requestedCount', p_requested_count,
      'actualCount', v_actual,
      'availableCount', v_available,
      'untimed', true,
      'questionType', 'objective'
    )
  )
  returning id into v_attempt_id;

  for v_question in
    select
      q.id,
      q.version,
      q.question_text,
      q.topic_id,
      t.name as topic_name,
      q.explanation
    from public.questions q
    inner join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = 'objective'
      and t.is_active = true
      and (p_topic_id is null or q.topic_id = p_topic_id)
      and (
        select count(*) from public.question_options qo where qo.question_id = q.id
      ) >= 2
      and (
        select count(*) from public.question_options qo
        where qo.question_id = q.id and qo.is_correct = true
      ) = 1
    order by random()
    limit v_actual
    for update of q
  loop
    -- Lock option rows with the question so admin edits cannot split text/options/correct.
    perform 1
    from public.question_options qo
    where qo.question_id = v_question.id
    for update;

    select q.question_text, q.explanation, q.version
    into v_question_text, v_explanation, v_question_version
    from public.questions q
    where q.id = v_question.id;

    select
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', qo.id,
            'label', qo.option_label,
            'text', qo.option_text,
            'displayOrder', qo.display_order
          )
          order by qo.display_order, qo.option_label
        ),
        '[]'::jsonb
      ),
      count(*)::integer,
      count(*) filter (where qo.is_correct)::integer
    into v_options, v_option_count, v_correct_count
    from public.question_options qo
    where qo.question_id = v_question.id;

    if v_option_count < 2 or v_correct_count is distinct from 1 then
      raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
    end if;

    -- Same locked set: exactly one correct row supplies both id and label.
    select qo.id, qo.option_label
    into v_correct_id, v_correct_label
    from public.question_options qo
    where qo.question_id = v_question.id
      and qo.is_correct = true;

    if v_correct_id is null then
      raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
    end if;

    v_snapshot := jsonb_build_object(
      'questionId', v_question.id,
      'version', v_question_version,
      'questionType', 'objective',
      'questionText', v_question_text,
      'topicId', v_question.topic_id,
      'topicName', v_question.topic_name,
      'options', v_options
    );

    v_key := jsonb_build_object(
      'correctOptionId', v_correct_id,
      'correctLabel', v_correct_label,
      'explanation', v_explanation
    );

    insert into public.attempt_questions (
      attempt_id,
      question_id,
      display_order,
      question_snapshot,
      maximum_marks
    )
    values (
      v_attempt_id,
      v_question.id,
      v_order,
      v_snapshot,
      1
    )
    returning id into v_aq_id;

    insert into public.attempt_answer_keys (attempt_question_id, answer_key_snapshot)
    values (v_aq_id, v_key);

    v_order := v_order + 1;
    v_captured := v_captured + 1;
  end loop;

  if v_captured < 1 or v_captured is distinct from v_actual then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  update public.exam_attempts
  set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
    'actualCount', v_captured,
    'availableCount', v_available,
    'requestedCount', p_requested_count
  )
  where id = v_attempt_id;

  return public.student_practice_safe_question_payload(v_attempt_id);
exception
  when unique_violation then
    select ea.id into v_existing_id
    from public.exam_attempts ea
    where ea.student_id = v_uid
      and ea.client_request_id = p_client_request_id
    limit 1;
    if v_existing_id is not null then
      return public.student_practice_safe_question_payload(v_existing_id);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_objective_practice(uuid, uuid, integer, uuid) from public;
revoke all on function public.student_start_objective_practice(uuid, uuid, integer, uuid) from anon;
grant execute on function public.student_start_objective_practice(uuid, uuid, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Load session
-- ---------------------------------------------------------------------------

create or replace function public.student_get_objective_practice(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb;
  v_status text;
  v_review jsonb := '[]'::jsonb;
  v_row record;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  -- Type/ownership check happens inside safe payload.
  v_payload := public.student_practice_safe_question_payload(p_attempt_id);
  v_status := v_payload ->> 'status';

  if v_status in ('submitted', 'auto_submitted') then
    for v_row in
      select
        aq.id as attempt_question_id,
        aq.display_order,
        aq.question_snapshot,
        aa.selection_snapshot,
        aa.is_correct,
        aa.marks_awarded,
        ak.answer_key_snapshot
      from public.attempt_questions aq
      left join public.attempt_answers aa on aa.attempt_question_id = aq.id
      inner join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
      where aq.attempt_id = p_attempt_id
      order by aq.display_order
    loop
      v_review := v_review || jsonb_build_array(
        jsonb_build_object(
          'attemptQuestionId', v_row.attempt_question_id,
          'displayOrder', v_row.display_order,
          'question', v_row.question_snapshot,
          'selection', v_row.selection_snapshot,
          'isCorrect', v_row.is_correct,
          'marksAwarded', v_row.marks_awarded,
          'correctOptionId', v_row.answer_key_snapshot ->> 'correctOptionId',
          'correctLabel', v_row.answer_key_snapshot ->> 'correctLabel',
          'explanation', v_row.answer_key_snapshot ->> 'explanation'
        )
      );
    end loop;

    v_payload := v_payload || jsonb_build_object('review', v_review);
  end if;

  return v_payload;
end;
$$;

revoke all on function public.student_get_objective_practice(uuid) from public;
revoke all on function public.student_get_objective_practice(uuid) from anon;
grant execute on function public.student_get_objective_practice(uuid) to authenticated;

-- Drop draft signatures that used wall-clock timestamps.
drop function if exists public.student_save_objective_answer(uuid, uuid, uuid, timestamptz);
drop function if exists public.student_clear_objective_answer(uuid, uuid, timestamptz);

-- ---------------------------------------------------------------------------
-- Save answer (revision-ordered; snapshot-only option storage)
-- ---------------------------------------------------------------------------

create or replace function public.student_save_objective_answer(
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
  v_current_rev bigint := 0;
begin
  v_uid := public.student_practice_assert_access();
  v_attempt := public.student_practice_assert_attempt(p_attempt_id, v_uid, true);

  if p_selection_revision is null or p_selection_revision < 1 then
    raise exception 'PRACTICE_BAD_REVISION' using errcode = '22023';
  end if;

  if p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  select * into v_aq
  from public.attempt_questions
  where id = p_attempt_question_id
    and attempt_id = p_attempt_id;

  if not found then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  select opt into v_option
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'options', '[]'::jsonb)) as opt
  where opt ->> 'id' = p_selected_option_id::text
  limit 1;

  if v_option is null then
    raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023';
  end if;

  v_selection := jsonb_build_object(
    'optionId', v_option ->> 'id',
    'label', v_option ->> 'label',
    'text', v_option ->> 'text'
  );

  select * into v_existing
  from public.attempt_answers
  where attempt_question_id = p_attempt_question_id
  for update;

  if found then
    v_current_rev := coalesce(v_existing.selection_revision, 0);
    if p_selection_revision <= v_current_rev then
      return jsonb_build_object(
        'attemptQuestionId', p_attempt_question_id,
        'selection', v_existing.selection_snapshot,
        'selectionRevision', v_current_rev,
        'ignoredStale', true
      );
    end if;

    -- Do not write selected_option_id (live FK). Snapshot is authoritative.
    update public.attempt_answers
    set
      selected_option_id = null,
      selection_snapshot = v_selection,
      selection_revision = p_selection_revision,
      answered_at = now(),
      updated_at = now(),
      is_correct = null,
      marks_awarded = null
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id,
      student_id,
      selected_option_id,
      selection_snapshot,
      selection_revision,
      answered_at
    )
    values (
      p_attempt_question_id,
      v_uid,
      null,
      v_selection,
      p_selection_revision,
      now()
    );
  end if;

  return jsonb_build_object(
    'attemptQuestionId', p_attempt_question_id,
    'selection', v_selection,
    'selectionRevision', p_selection_revision,
    'ignoredStale', false
  );
end;
$$;

revoke all on function public.student_save_objective_answer(uuid, uuid, uuid, bigint) from public;
revoke all on function public.student_save_objective_answer(uuid, uuid, uuid, bigint) from anon;
grant execute on function public.student_save_objective_answer(uuid, uuid, uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Clear answer (preserve row + revision)
-- ---------------------------------------------------------------------------

create or replace function public.student_clear_objective_answer(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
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
  v_existing public.attempt_answers%rowtype;
  v_current_rev bigint := 0;
begin
  v_uid := public.student_practice_assert_access();
  v_attempt := public.student_practice_assert_attempt(p_attempt_id, v_uid, true);

  if p_selection_revision is null or p_selection_revision < 1 then
    raise exception 'PRACTICE_BAD_REVISION' using errcode = '22023';
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.attempt_questions
    where id = p_attempt_question_id and attempt_id = p_attempt_id
  ) then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  select * into v_existing
  from public.attempt_answers
  where attempt_question_id = p_attempt_question_id
  for update;

  if found then
    v_current_rev := coalesce(v_existing.selection_revision, 0);
    if p_selection_revision <= v_current_rev then
      return jsonb_build_object(
        'attemptQuestionId', p_attempt_question_id,
        'selection', v_existing.selection_snapshot,
        'selectionRevision', v_current_rev,
        'ignoredStale', true
      );
    end if;

    update public.attempt_answers
    set
      selected_option_id = null,
      selection_snapshot = null,
      selection_revision = p_selection_revision,
      answered_at = null,
      is_correct = null,
      marks_awarded = null,
      updated_at = now()
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id,
      student_id,
      selected_option_id,
      selection_snapshot,
      selection_revision,
      answered_at
    )
    values (
      p_attempt_question_id,
      v_uid,
      null,
      null,
      p_selection_revision,
      null
    );
  end if;

  return jsonb_build_object(
    'attemptQuestionId', p_attempt_question_id,
    'selection', null,
    'selectionRevision', p_selection_revision,
    'ignoredStale', false
  );
end;
$$;

revoke all on function public.student_clear_objective_answer(uuid, uuid, bigint) from public;
revoke all on function public.student_clear_objective_answer(uuid, uuid, bigint) from anon;
grant execute on function public.student_clear_objective_answer(uuid, uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Submit + mark
-- ---------------------------------------------------------------------------

create or replace function public.student_submit_objective_practice(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_row record;
  v_score numeric(8, 2) := 0;
  v_max numeric(8, 2) := 0;
  v_correct_count integer := 0;
  v_incorrect_count integer := 0;
  v_unanswered_count integer := 0;
  v_question_count integer := 0;
  v_key_count integer := 0;
  v_expected integer;
  v_selected text;
  v_key_correct text;
  v_option_count integer;
  v_counts jsonb;
begin
  v_uid := public.student_practice_assert_access();
  v_attempt := public.student_practice_assert_attempt(p_attempt_id, v_uid, true);

  if v_attempt.status in ('submitted', 'auto_submitted') then
    return public.student_get_objective_practice(p_attempt_id);
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  select count(*)::integer into v_question_count
  from public.attempt_questions
  where attempt_id = p_attempt_id;

  select count(*)::integer into v_key_count
  from public.attempt_questions aq
  inner join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
  where aq.attempt_id = p_attempt_id;

  v_expected := coalesce((v_attempt.practice_setup ->> 'actualCount')::integer, -1);

  if v_question_count < 1
     or v_key_count is distinct from v_question_count
     or v_expected is distinct from v_question_count
  then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  for v_row in
    select
      aq.id as attempt_question_id,
      aq.maximum_marks,
      aq.question_snapshot,
      aa.id as answer_id,
      aa.selection_snapshot,
      ak.answer_key_snapshot
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    inner join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_option_count := jsonb_array_length(coalesce(v_row.question_snapshot -> 'options', '[]'::jsonb));
    v_key_correct := v_row.answer_key_snapshot ->> 'correctOptionId';

    if v_option_count < 2
       or v_key_correct is null
       or length(trim(v_key_correct)) = 0
       or coalesce(v_row.maximum_marks, 0) <= 0
    then
      raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;

    -- Correct option must exist in the frozen snapshot.
    if not exists (
      select 1
      from jsonb_array_elements(v_row.question_snapshot -> 'options') opt
      where opt ->> 'id' = v_key_correct
    ) then
      raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;

    v_max := v_max + v_row.maximum_marks;
    v_selected := v_row.selection_snapshot ->> 'optionId';

    if v_selected is null or length(trim(v_selected)) = 0 then
      v_unanswered_count := v_unanswered_count + 1;
      if v_row.answer_id is not null then
        update public.attempt_answers
        set is_correct = null, marks_awarded = 0, updated_at = now()
        where id = v_row.answer_id;
      end if;
    elsif v_selected = v_key_correct then
      v_correct_count := v_correct_count + 1;
      v_score := v_score + v_row.maximum_marks;
      update public.attempt_answers
      set is_correct = true, marks_awarded = v_row.maximum_marks, updated_at = now()
      where id = v_row.answer_id;
    else
      v_incorrect_count := v_incorrect_count + 1;
      update public.attempt_answers
      set is_correct = false, marks_awarded = 0, updated_at = now()
      where id = v_row.answer_id;
    end if;
  end loop;

  if v_max <= 0 then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  if (v_correct_count + v_incorrect_count + v_unanswered_count) is distinct from v_question_count then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  v_counts := jsonb_build_object(
    'correct', v_correct_count,
    'incorrect', v_incorrect_count,
    'unanswered', v_unanswered_count
  );

  update public.exam_attempts
  set
    status = 'submitted',
    submitted_at = now(),
    submission_reason = 'student',
    objective_score = v_score,
    maximum_score = v_max,
    percentage = round((v_score / v_max) * 100, 2),
    practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object('resultCounts', v_counts),
    updated_at = now()
  where id = p_attempt_id;

  return public.student_get_objective_practice(p_attempt_id);
end;
$$;

revoke all on function public.student_submit_objective_practice(uuid) from public;
revoke all on function public.student_submit_objective_practice(uuid) from anon;
grant execute on function public.student_submit_objective_practice(uuid) to authenticated;

comment on function public.student_start_objective_practice(uuid, uuid, integer, uuid) is
  'Active entitled students only. Untimed objective practice start with consistent snapshots and exactly-one-correct validation.';

comment on function public.student_save_objective_answer(uuid, uuid, uuid, bigint) is
  'Active entitled students only. Revision-ordered save using frozen option snapshots; selected_option_id left null.';

comment on function public.student_clear_objective_answer(uuid, uuid, bigint) is
  'Active entitled students only. Clears selection while preserving the answer row and revision marker.';

comment on function public.student_submit_objective_practice(uuid) is
  'Active entitled students only. Validates full question/key set, marks atomically, stores resultCounts for stable refresh.';
