-- 140: Restore student Exams/Mock/past-paper loading when an expired mixed
-- attempt cannot be auto-scored.
--
-- Failure reproduced locally: a scorer requiring answer keys for
-- every attempt question. Mixed papers include unmarked theory items, so
-- finalize_due raised PRACTICE_ATTEMPT_INCONSISTENT and aborted
-- student_exams_catalogue / student_mock_catalogue / open-attempt.
--
-- Fix:
-- 1) Score objective items only (re-assert migration 129 behaviour).
-- 2) Isolate the known inconsistent-attempt failure so one stuck attempt cannot
--    take down discovery pages for that student. The attempt remains in progress
--    for diagnosis/repair; no completion state or score is invented.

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

  -- Mixed / sectioned papers may include theory rows without answer keys.
  -- Consistency is required for objective items only; actualCount still tracks
  -- the full frozen attempt size.
  if v_count < 1
     or v_obj_count < 1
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

create or replace function public.student_learning_finalize_due(p_student_id uuid default auth.uid())
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_now timestamptz := clock_timestamp();
begin
  if p_student_id is null then return; end if;

  for v_row in
    select id, section_mode, active_section, section_a_expires_at, section_b_expires_at, expires_at
    from public.exam_attempts
    where student_id = p_student_id
      and status = 'in_progress'
      and learning_mode in ('past_paper', 'mock')
    for update skip locked
  loop
    begin
      if v_row.section_mode = 'sectioned' and v_row.active_section = 'A'
         and v_row.section_a_expires_at is not null and v_row.section_a_expires_at <= v_now then
        perform public.student_close_section_a(v_row.id, 'time_expired');
      elsif v_row.section_mode = 'sectioned' and v_row.active_section = 'B'
         and v_row.section_b_expires_at is not null and v_row.section_b_expires_at <= v_now then
        perform public.student_learning_score(v_row.id, 'auto_submitted', 'time_expired');
        update public.exam_attempts
        set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
        where id = v_row.id;
        perform public.ranking_try_record(v_row.id);
      elsif coalesce(v_row.section_mode, 'legacy') <> 'sectioned'
         and v_row.expires_at is not null and v_row.expires_at <= v_now then
        perform public.student_learning_score(v_row.id, 'auto_submitted', 'time_expired');
        perform public.ranking_try_record(v_row.id);
      end if;
    exception
      when raise_exception then
        if sqlerrm = 'PRACTICE_ATTEMPT_INCONSISTENT' then
          -- This warning contains only an attempt identifier and error class; it
          -- intentionally excludes answers, answer keys, and authentication data.
          raise warning 'student_learning_finalize_due skipped inconsistent attempt % (SQLSTATE %)',
            v_row.id, sqlstate;
        else
          raise;
        end if;
    end;
  end loop;
end;
$$;

-- Student-facing security-definer RPCs supply their authenticated student's ID.
revoke all on function public.student_learning_finalize_due(uuid) from public, anon, authenticated;

comment on function public.student_learning_finalize_due(uuid) is
  'Closes due past-paper/mock attempts for one student. Known inconsistent attempts remain open and are isolated so discovery stays available.';
