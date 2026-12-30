-- Limits how often one student can start exams and repeat a submission.
-- The limits live here, not only in the application, because a signed-in student can call
-- these functions directly. Saving answers, timers, resuming and first submissions are not limited.

-- Starts ---------------------------------------------------------------------------------

-- Every kind of start (past paper, sitting, mock, practice, revision plan) inserts one attempt.
-- Retrying a start with the same request returns the existing attempt before this point.
create or replace function public.student_limit_attempt_starts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_5_minutes integer;
  v_hour integer;
  v_day integer;
begin
  -- Only a student acting for themselves is limited, not maintenance or imports.
  if (select auth.uid()) is distinct from new.student_id then
    return new;
  end if;
  if current_setting('eps.continuing_sitting', true) = 'on' then
    return new;
  end if;

  -- Simultaneous starts by one student are counted one after another.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('eps-exam-start:' || new.student_id::text, 0));

  select
    count(*) filter (where a.created_at > clock_timestamp() - interval '5 minutes'),
    count(*) filter (where a.created_at > clock_timestamp() - interval '1 hour'),
    count(*)
  into v_5_minutes, v_hour, v_day
  from public.exam_attempts a
  where a.student_id = new.student_id
    and a.created_at > clock_timestamp() - interval '24 hours';

  if v_5_minutes >= 10 or v_hour >= 40 or v_day >= 150 then
    raise exception 'EXAM_START_LIMIT' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.student_limit_attempt_starts() from public, anon, authenticated;

drop trigger if exists exam_attempts_limit_starts on public.exam_attempts;
create trigger exam_attempts_limit_starts
  before insert on public.exam_attempts
  for each row execute function public.student_limit_attempt_starts();

-- Repeated submissions ---------------------------------------------------------------------

create table if not exists public.student_submission_limits (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  window_started_at timestamptz not null default clock_timestamp(),
  repeats integer not null default 1
);

alter table public.student_submission_limits enable row level security;
revoke all on table public.student_submission_limits from public, anon, authenticated;

comment on table public.student_submission_limits is
  'Counts submit calls that changed nothing. One row per student. Written only by student_limit_repeat_submission.';

-- Called only where a submit would change nothing, so a real submission can never be refused.
create or replace function public.student_limit_repeat_submission()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_repeats integer;
begin
  insert into public.student_submission_limits as l (student_id)
  values ((select auth.uid()))
  on conflict (student_id) do update
  set window_started_at = case
        when l.window_started_at <= clock_timestamp() - interval '5 minutes' then clock_timestamp()
        else l.window_started_at end,
      repeats = case
        when l.window_started_at <= clock_timestamp() - interval '5 minutes' then 1
        else l.repeats + 1 end
  returning l.repeats into v_repeats;

  if v_repeats > 20 then
    raise exception 'EXAM_SUBMIT_LIMIT' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.student_limit_repeat_submission() from public, anon, authenticated;

-- The functions below are unchanged apart from the calls described above.

CREATE OR REPLACE FUNCTION public.student_learning_submit(p_attempt_id uuid, p_section text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
  v_want text := nullif(upper(trim(coalesce(p_section, ''))), '');
  v_payload jsonb;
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

  -- Expiry first (browser closed). Section label not required for clock close.
  if v_attempt.section_mode = 'sectioned' and v_attempt.status = 'in_progress' then
    if v_attempt.active_section = 'A'
       and v_attempt.section_a_expires_at is not null
       and v_attempt.section_a_expires_at <= v_now then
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
    perform public.student_limit_repeat_submission();
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  -- Sectioned manual submit requires explicit A or B. Unlabelled retry leaves state unchanged.
  if v_attempt.section_mode = 'sectioned' and v_want is null then
    perform public.student_limit_repeat_submission();
    v_payload := public.student_learning_payload(p_attempt_id);
    return v_payload || jsonb_build_object(
      'submitRefresh', true,
      'submitMessage', 'Refresh and submit the active section again.'
    );
  end if;

  if v_attempt.section_mode = 'sectioned' and v_want = 'A' then
    if v_attempt.active_section is distinct from 'A' then
      perform public.student_limit_repeat_submission();
      return public.student_learning_payload(p_attempt_id);
    end if;
    return public.student_close_section_a(p_attempt_id, 'student');
  end if;

  if v_attempt.section_mode = 'sectioned' and v_want = 'B' then
    if v_attempt.active_section is distinct from 'B' then
      perform public.student_limit_repeat_submission();
      return public.student_learning_payload(p_attempt_id);
    end if;
  end if;

  if v_attempt.section_mode = 'sectioned' and v_attempt.active_section = 'break' then
    perform public.student_limit_repeat_submission();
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
$function$;

CREATE OR REPLACE FUNCTION public.student_mock_submit(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if v_attempt.status in ('submitted', 'auto_submitted') then
    perform public.student_limit_repeat_submission();
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then raise exception 'PRACTICE_READONLY' using errcode = 'P0001'; end if;
  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  return public.student_learning_payload(p_attempt_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_start_selected(p_request uuid, p_choices jsonb, p_paper uuid DEFAULT NULL::uuid, p_follow uuid DEFAULT NULL::uuid, p_scope text DEFAULT NULL::text, p_group uuid DEFAULT NULL::uuid, p_mode text DEFAULT NULL::text, p_component text DEFAULT NULL::text, p_previous uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.student_practice_assert_access();
  if jsonb_typeof(p_choices) is distinct from 'object' or pg_column_size(p_choices)>16384 then raise exception 'INVALID_SELECTION'; end if;
  perform set_config('eps.objective_choices',p_choices::text,true);
  if p_previous is not null then
    -- The next component of a sitting already under way is never refused.
    perform set_config('eps.continuing_sitting', 'on', true);
    return public.student_continue_exam_sitting(p_previous,p_request);
  end if;
  if p_group is not null then return public.student_start_exam_sitting(p_group,p_mode,p_component,p_request); end if;
  return public.student_start_past_paper(p_paper,p_request,p_follow,p_scope);
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_submit_objective_practice(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    perform public.student_limit_repeat_submission();
    perform public.motivation_try_record(p_attempt_id);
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

  perform public.motivation_try_record(p_attempt_id);

  return public.student_get_objective_practice(p_attempt_id);
end;
$function$;
