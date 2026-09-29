-- 019: Untimed objective practice — check one answer at a time with immediate feedback.
--
-- Additive on top of 011 (already applied on the live project). Independent of 018: it references
-- only tables and helpers created by the foundation migrations and 011, so it can be applied before
-- or after 018. It does not change 018 or any earlier migration file.
--
-- What changes:
-- * attempt_answers.checked_at: set once a student checks an answer. A checked answer is final.
-- * student_check_objective_answer: marks one answer against the frozen key captured at start and
--   returns that question's feedback only. Repeating the call returns the stored result and never
--   changes the answer or the marks, so a double click or network retry cannot count twice.
-- * save/clear refuse to change a checked answer (PRACTICE_ANSWER_LOCKED).
-- * The session payload includes feedback for checked questions only (resume after reload), plus a
--   contentChanged flag when the live question was edited or withdrawn after the attempt started.
--   Unchecked questions still carry no correct option or explanation.
--
-- Question text, options and the answer key stay frozen per attempt (011 snapshots), so an admin
-- edit or withdrawal never changes a session that is already running. New sessions only draw
-- published questions from active subjects and topics (unchanged 011 rules).
--
-- Entitlement and access rules are unchanged: student_practice_assert_access (active student with
-- an active trial or subscription) guards every write, and all functions are security definer
-- with an empty search_path. Students still have no SELECT on questions or question_options.

alter table public.attempt_answers
  add column if not exists checked_at timestamptz;

comment on column public.attempt_answers.checked_at is
  'Set when the student checked this objective answer during practice. Checked answers are final.';

-- ---------------------------------------------------------------------------
-- Session payload (in progress): feedback for checked questions only
-- ---------------------------------------------------------------------------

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
      aa.answered_at,
      aa.checked_at,
      aa.is_correct,
      case when aa.checked_at is not null then ak.answer_key_snapshot end as checked_key,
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
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'attemptQuestionId', v_row.attempt_question_id,
        'displayOrder', v_row.display_order,
        'question', v_row.question_snapshot,
        'selection', v_row.selection_snapshot,
        'selectionRevision', coalesce(v_row.selection_revision, 0),
        'answeredAt', v_row.answered_at,
        'checkedAt', v_row.checked_at,
        'contentChanged', v_row.content_changed,
        'feedback',
          case
            when v_row.checked_at is null then null
            else jsonb_build_object(
              'isCorrect', v_row.is_correct,
              'correctOptionId', v_row.checked_key ->> 'correctOptionId',
              'correctLabel', v_row.checked_key ->> 'correctLabel',
              'explanation', v_row.checked_key ->> 'explanation'
            )
          end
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
-- Load session: review after submission gains contentChanged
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
        ak.answer_key_snapshot,
        (
          q.id is null
          or q.status is distinct from 'published'
          or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
        ) as content_changed
      from public.attempt_questions aq
      left join public.attempt_answers aa on aa.attempt_question_id = aq.id
      inner join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
      left join public.questions q on q.id = aq.question_id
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
          'explanation', v_row.answer_key_snapshot ->> 'explanation',
          'contentChanged', v_row.content_changed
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

-- ---------------------------------------------------------------------------
-- Check one answer (idempotent, final)
-- ---------------------------------------------------------------------------

create or replace function public.student_check_objective_answer(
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
  v_has_existing boolean;
  v_option jsonb;
  v_key jsonb;
  v_selection jsonb;
  v_correct boolean;
  v_checked_at timestamptz := now();
begin
  v_uid := public.student_practice_assert_access();
  -- Locks the attempt row: concurrent checks for the same attempt run one after another.
  v_attempt := public.student_practice_assert_attempt(p_attempt_id, v_uid, true);

  if p_attempt_question_id is null or p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq
  from public.attempt_questions
  where id = p_attempt_question_id
    and attempt_id = p_attempt_id;

  if not found then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  select answer_key_snapshot into v_key
  from public.attempt_answer_keys
  where attempt_question_id = v_aq.id;

  if v_key is null or coalesce(v_key ->> 'correctOptionId', '') = '' then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  select * into v_existing
  from public.attempt_answers
  where attempt_question_id = v_aq.id
  for update;
  v_has_existing := found;

  -- Already checked: return the stored result unchanged, whatever option was sent this time.
  if v_has_existing and v_existing.checked_at is not null then
    return jsonb_build_object(
      'attemptQuestionId', v_aq.id,
      'selection', v_existing.selection_snapshot,
      'checkedAt', v_existing.checked_at,
      'alreadyChecked', true,
      'feedback', jsonb_build_object(
        'isCorrect', v_existing.is_correct,
        'correctOptionId', v_key ->> 'correctOptionId',
        'correctLabel', v_key ->> 'correctLabel',
        'explanation', v_key ->> 'explanation'
      )
    );
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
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
  v_correct := (v_option ->> 'id') = (v_key ->> 'correctOptionId');

  if v_has_existing then
    update public.attempt_answers
    set
      selected_option_id = null,
      selection_snapshot = v_selection,
      selection_revision = coalesce(selection_revision, 0) + 1,
      answered_at = v_checked_at,
      checked_at = v_checked_at,
      is_correct = v_correct,
      marks_awarded = case when v_correct then v_aq.maximum_marks else 0 end,
      updated_at = v_checked_at
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id,
      student_id,
      selected_option_id,
      selection_snapshot,
      selection_revision,
      answered_at,
      checked_at,
      is_correct,
      marks_awarded
    )
    values (
      v_aq.id,
      v_uid,
      null,
      v_selection,
      1,
      v_checked_at,
      v_checked_at,
      v_correct,
      case when v_correct then v_aq.maximum_marks else 0 end
    );
  end if;

  return jsonb_build_object(
    'attemptQuestionId', v_aq.id,
    'selection', v_selection,
    'checkedAt', v_checked_at,
    'alreadyChecked', false,
    'feedback', jsonb_build_object(
      'isCorrect', v_correct,
      'correctOptionId', v_key ->> 'correctOptionId',
      'correctLabel', v_key ->> 'correctLabel',
      'explanation', v_key ->> 'explanation'
    )
  );
end;
$$;

revoke all on function public.student_check_objective_answer(uuid, uuid, uuid) from public;
revoke all on function public.student_check_objective_answer(uuid, uuid, uuid) from anon;
grant execute on function public.student_check_objective_answer(uuid, uuid, uuid) to authenticated;

comment on function public.student_check_objective_answer(uuid, uuid, uuid) is
  'Active entitled students only. Marks one practice answer against the frozen key and returns that question''s feedback. Final and idempotent.';

-- ---------------------------------------------------------------------------
-- Save / clear: a checked answer cannot be changed (bodies otherwise as in 011)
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
    if v_existing.checked_at is not null then
      raise exception 'PRACTICE_ANSWER_LOCKED' using errcode = 'P0001';
    end if;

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
    if v_existing.checked_at is not null then
      raise exception 'PRACTICE_ANSWER_LOCKED' using errcode = 'P0001';
    end if;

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
