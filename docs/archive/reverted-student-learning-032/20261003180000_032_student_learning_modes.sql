-- 032: Student Learn, Past Papers and Mock. Requires 011, 019, 020 and 021.
-- Does not edit earlier migrations. 030 and 031 are independent and are not required here.
--
-- Learn stays on the existing untimed practice functions. This migration adds the timed
-- Past Paper and Mock delivery contract beside them:
-- * a started attempt freezes question text, options, order and paper settings;
-- * correctness and explanations stay out of student payloads until a check (Learn / instant
--   Mock) or until the attempt is submitted;
-- * the deadline is expires_at, set by the database. Refreshing, another tab or the device
--   clock cannot move it. Leaving the page does not pause it;
-- * expiry finalises the saved selections once, and a repeat is a no-op;
-- * a late selection is rejected after that finalisation.

alter table public.exam_attempts
  add column if not exists learning_mode text,
  add column if not exists exam_paper_id uuid references public.exam_papers (id) on delete restrict,
  add column if not exists paper_snapshot jsonb;

update public.exam_attempts
set learning_mode = case when mode = 'mock' then 'mock' else 'learn' end
where learning_mode is null;

alter table public.exam_attempts
  alter column learning_mode set default 'learn',
  alter column learning_mode set not null;

alter table public.exam_attempts
  drop constraint if exists exam_attempts_learning_mode_check;
alter table public.exam_attempts
  add constraint exam_attempts_learning_mode_check
  check (learning_mode in ('learn', 'past_paper', 'mock'));

alter table public.exam_attempts
  drop constraint if exists exam_attempts_learning_mode_matches;
alter table public.exam_attempts
  add constraint exam_attempts_learning_mode_matches
  check (
    (learning_mode = 'learn' and mode = 'practice')
    or (learning_mode = 'past_paper' and mode = 'practice' and exam_paper_id is not null)
    or (learning_mode = 'mock' and mode = 'mock')
  );

comment on column public.exam_attempts.learning_mode is
  'learn: untimed practice. past_paper: one published paper. mock: a generated objective set. The exam_mode enum stays practice or mock.';
comment on column public.exam_attempts.paper_snapshot is
  'Frozen paper settings for a Past Paper attempt. No answer keys.';

create index if not exists exam_attempts_open_idx
  on public.exam_attempts (student_id, status, started_at desc);
create index if not exists exam_attempts_paper_idx
  on public.exam_attempts (exam_paper_id)
  where exam_paper_id is not null;

alter table public.attempt_answers
  add column if not exists flagged_at timestamptz;

comment on column public.attempt_answers.flagged_at is
  'Set when the student flags this question for review. Past Papers and end-of-mock only.';

-- New Learn attempts record their delivery explicitly. Existing rows stay valid without it.
create or replace function public.exam_attempts_stamp_learning_mode()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.learning_mode is null then
    new.learning_mode := case when new.mode = 'mock' then 'mock' else 'learn' end;
  end if;
  if new.practice_setup is not null and coalesce(new.practice_setup ->> 'delivery', '') = '' then
    new.practice_setup := new.practice_setup || jsonb_build_object(
      'delivery', case when new.learning_mode = 'mock' then 'mock' when new.learning_mode = 'past_paper' then 'past_paper' else 'learn' end,
      'feedbackMode', case
        when new.learning_mode = 'learn' then 'check'
        when new.learning_mode = 'past_paper' then 'end'
        else coalesce(new.practice_setup ->> 'feedbackMode', 'end')
      end
    );
  end if;
  return new;
end;
$$;

drop trigger if exists exam_attempts_stamp_learning_mode on public.exam_attempts;
create trigger exam_attempts_stamp_learning_mode
  before insert on public.exam_attempts
  for each row execute function public.exam_attempts_stamp_learning_mode();

revoke all on function public.exam_attempts_stamp_learning_mode() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.student_learning_active_student()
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
  return v_uid;
end;
$$;

revoke all on function public.student_learning_active_student() from public, anon, authenticated;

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
  if v_paper.paper_type = 'theory' then return 'theory'; end if;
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
    and nullif(trim(q.explanation), '') is not null
    and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
    and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1;

  if v_ready is distinct from v_members then return 'not_ready'; end if;
  return null;
end;
$$;

revoke all on function public.student_past_paper_reason(uuid) from public, anon, authenticated;

create or replace function public.student_learning_capture(
  p_attempt_id uuid,
  p_question_id uuid,
  p_display_order integer,
  p_source_number integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
  v_explanation text;
  v_version integer;
  v_topic uuid;
  v_topic_name text;
  v_options jsonb;
  v_option_count integer;
  v_correct_count integer;
  v_correct_id uuid;
  v_correct_label text;
  v_aq uuid;
begin
  perform 1 from public.questions where id = p_question_id for update;
  perform 1 from public.question_options where question_id = p_question_id for update;

  select q.question_text, q.explanation, q.version, q.topic_id, t.name
    into v_text, v_explanation, v_version, v_topic, v_topic_name
  from public.questions q
  left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.id = p_question_id;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', qo.id, 'label', qo.option_label, 'text', qo.option_text, 'displayOrder', qo.display_order
    ) order by qo.display_order, qo.option_label), '[]'::jsonb),
    count(*)::integer,
    count(*) filter (where qo.is_correct)::integer
  into v_options, v_option_count, v_correct_count
  from public.question_options qo
  where qo.question_id = p_question_id;

  if v_option_count < 2 or v_correct_count is distinct from 1 then
    raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
  end if;

  select qo.id, qo.option_label into v_correct_id, v_correct_label
  from public.question_options qo
  where qo.question_id = p_question_id and qo.is_correct
  limit 1;

  insert into public.attempt_questions (attempt_id, question_id, display_order, question_snapshot, maximum_marks)
  values (
    p_attempt_id,
    p_question_id,
    p_display_order,
    jsonb_build_object(
      'questionId', p_question_id,
      'version', v_version,
      'questionType', 'objective',
      'questionText', v_text,
      'topicId', v_topic,
      'topicName', v_topic_name,
      'sourceNumber', p_source_number,
      'options', v_options
    ),
    1
  )
  returning id into v_aq;

  insert into public.attempt_answer_keys (attempt_question_id, answer_key_snapshot)
  values (v_aq, jsonb_build_object(
    'correctOptionId', v_correct_id,
    'correctLabel', v_correct_label,
    'explanation', v_explanation
  ));
end;
$$;

revoke all on function public.student_learning_capture(uuid, uuid, integer, integer) from public, anon, authenticated;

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

  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  if v_count < 1
     or (select count(*) from public.attempt_questions aq
         join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
         where aq.attempt_id = p_attempt_id) is distinct from v_count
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
      maximum_score = v_max,
      percentage = round((v_score / v_max) * 100, 2),
      time_used_seconds = greatest(0, floor(extract(epoch from (v_now - started_at)))::integer),
      practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'resultCounts', jsonb_build_object('correct', v_correct, 'incorrect', v_incorrect, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;
end;
$$;

revoke all on function public.student_learning_score(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;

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
  if coalesce(v_attempt.practice_setup ->> 'questionType', 'objective') is distinct from 'objective' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_done := v_attempt.status in ('submitted', 'auto_submitted');

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_snapshot,
           aa.selection_snapshot, aa.selection_revision, aa.answered_at, aa.checked_at, aa.flagged_at,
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

    if v_done then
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

create or replace function public.student_learning_mock_pool(p_subject_id uuid, p_difficulty text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_level public.difficulty_level;
  v_pool jsonb := '[]'::jsonb;
  v_years int[] := '{}';
begin
  if p_difficulty is distinct from 'mixed' then
    v_level := case p_difficulty
      when 'easy' then 'easy'::public.difficulty_level
      when 'standard' then 'medium'::public.difficulty_level
      when 'challenging' then 'hard'::public.difficulty_level
      else null
    end;
    if v_level is null then
      raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'years', years) order by random()), '[]'::jsonb)
    into v_pool
  from (
    select q.id,
           coalesce((
             select jsonb_agg(distinct p.year order by p.year)
             from public.exam_paper_questions epq
             join public.exam_papers p on p.id = epq.paper_id
             where epq.question_id = q.id
               and p.subject_id = q.subject_id
               and p.status = 'published'
               and p.year is not null
           ), '[]'::jsonb) as years
    from public.questions q
    left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = 'objective'
      and (q.topic_id is null or t.is_active)
      and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
      and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1
      and (
        p_difficulty = 'mixed'
        or (q.difficulty = v_level and q.difficulty_reviewed_at is not null)
      )
  ) eligible;

  select coalesce(array_agg(distinct value::int), '{}')
    into v_years
  from jsonb_array_elements(v_pool) item
  cross join lateral jsonb_array_elements_text(item -> 'years') as value;

  return jsonb_build_object(
    'count', jsonb_array_length(v_pool),
    'years', to_jsonb(v_years),
    'questions', v_pool
  );
end;
$$;

revoke all on function public.student_learning_mock_pool(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Student-facing functions
-- ---------------------------------------------------------------------------

create or replace function public.student_subject_papers(p_subject_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_reason text;
  v_count integer;
begin
  v_uid := public.student_learning_active_student();
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'entitled', public.has_active_entitlement(v_uid), 'papers', '[]'::jsonb);
  end if;

  for v_row in
    select p.id, p.title, p.year, p.paper_type, p.duration_minutes, p.instructions, p.paper_number
    from public.exam_papers p
    where p.subject_id = p_subject_id
      and p.status = 'published'
    order by p.year desc nulls last, p.paper_number nulls last, p.created_at
  loop
    v_reason := public.student_past_paper_reason(v_row.id);
    select count(*)::integer into v_count from public.exam_paper_questions epq where epq.paper_id = v_row.id;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'title', v_row.title,
      'year', v_row.year,
      'paperType', v_row.paper_type,
      'paperNumber', v_row.paper_number,
      'durationMinutes', v_row.duration_minutes,
      'instructions', v_row.instructions,
      'questionCount', v_count,
      'startable', v_reason is null,
      'reason', v_reason
    ));
  end loop;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items
  );
end;
$$;

revoke all on function public.student_subject_papers(uuid) from public, anon;
grant execute on function public.student_subject_papers(uuid) to authenticated;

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

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  v_reason := public.student_past_paper_reason(p_paper_id);
  if v_reason is not null then
    raise exception 'LEARNING_PAPER_%', upper(v_reason) using errcode = 'P0002';
  end if;

  select array_agg(epq.question_id order by epq.question_id) into v_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  perform 1 from public.questions where id = any(v_ids) order by id for update;

  if public.student_past_paper_reason(p_paper_id) is not null then
    raise exception 'LEARNING_PAPER_NOT_READY' using errcode = 'P0002';
  end if;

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
      'questionCount', cardinality(v_ids)
    ),
    jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', 'objective',
      'untimed', false,
      'requestedCount', cardinality(v_ids),
      'actualCount', cardinality(v_ids),
      'availableCount', cardinality(v_ids),
      'durationMinutes', v_paper.duration_minutes,
      'paperId', v_paper.id
    )
  )
  returning id into v_attempt;

  for v_row in
    select epq.question_id, epq.source_number
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    v_order := v_order + 1;
  end loop;

  if v_order is distinct from cardinality(v_ids) then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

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

create or replace function public.student_mock_options(p_subject_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_easy jsonb;
  v_standard jsonb;
  v_challenging jsonb;
  v_mixed jsonb;
begin
  v_uid := public.student_learning_active_student();
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'entitled', false, 'counts', jsonb_build_object('easy', 0, 'standard', 0, 'challenging', 0, 'mixed', 0));
  end if;
  v_easy := public.student_learning_mock_pool(p_subject_id, 'easy');
  v_standard := public.student_learning_mock_pool(p_subject_id, 'standard');
  v_challenging := public.student_learning_mock_pool(p_subject_id, 'challenging');
  v_mixed := public.student_learning_mock_pool(p_subject_id, 'mixed');
  return jsonb_build_object(
    'subjectId', p_subject_id,
    'entitled', public.has_active_entitlement(v_uid),
    'counts', jsonb_build_object(
      'easy', v_easy -> 'count',
      'standard', v_standard -> 'count',
      'challenging', v_challenging -> 'count',
      'mixed', v_mixed -> 'count'
    ),
    'years', jsonb_build_object(
      'easy', v_easy -> 'years',
      'standard', v_standard -> 'years',
      'challenging', v_challenging -> 'years',
      'mixed', v_mixed -> 'years'
    )
  );
end;
$$;

revoke all on function public.student_mock_options(uuid) from public, anon;
grant execute on function public.student_mock_options(uuid) to authenticated;

create or replace function public.student_start_mock(
  p_subject_id uuid,
  p_requested_count integer,
  p_difficulty text,
  p_feedback text,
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
  v_pool jsonb;
  v_questions jsonb;
  v_available integer;
  v_years jsonb;
  v_started timestamptz := clock_timestamp();
  v_expires timestamptz;
  v_attempt uuid;
  v_chosen uuid[] := '{}';
  v_load jsonb := '{}'::jsonb;
  v_index integer;
  v_best integer;
  v_best_load integer;
  v_best_span integer;
  v_span integer;
  v_this integer;
  v_year_load integer;
  v_item jsonb;
  v_year text;
  v_yi integer;
  v_order integer := 0;
  v_id uuid;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null or p_requested_count is null or p_requested_count < 1 or p_requested_count > 50 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_feedback is distinct from 'instant' and p_feedback is distinct from 'end' then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_duration_minutes is not null and (p_duration_minutes < 5 or p_duration_minutes > 180) then
    raise exception 'LEARNING_DURATION_INVALID' using errcode = '22023';
  end if;
  if p_difficulty not in ('easy', 'standard', 'challenging', 'mixed') then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select id into v_existing from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return public.student_learning_payload(v_existing);
  end if;

  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    raise exception 'PRACTICE_SUBJECT_UNAVAILABLE' using errcode = 'P0002';
  end if;

  v_pool := public.student_learning_mock_pool(p_subject_id, p_difficulty);
  v_questions := v_pool -> 'questions';
  v_available := coalesce((v_pool ->> 'count')::integer, 0);
  v_years := v_pool -> 'years';
  if v_available < p_requested_count then
    raise exception 'LEARNING_POOL_TOO_SMALL:%', v_available using errcode = 'P0002';
  end if;

  while cardinality(v_chosen) < p_requested_count and jsonb_array_length(v_questions) > 0 loop
    v_best := null;
    v_best_load := null;
    v_best_span := null;
    for v_index in 0 .. jsonb_array_length(v_questions) - 1 loop
      v_item := v_questions -> v_index;
      v_span := jsonb_array_length(v_item -> 'years');
      v_this := null;
      if v_span = 0 then
        v_this := coalesce((v_load ->> 'none')::integer, 0);
      else
        for v_yi in 0 .. v_span - 1 loop
          v_year := v_item -> 'years' ->> v_yi;
          v_year_load := coalesce((v_load ->> v_year)::integer, 0);
          if v_this is null or v_year_load < v_this then v_this := v_year_load; end if;
        end loop;
      end if;
      if v_best is null or v_this < v_best_load or (v_this = v_best_load and v_span <= 1 and v_best_span > 1) then
        v_best := v_index;
        v_best_load := v_this;
        v_best_span := v_span;
      end if;
    end loop;

    v_item := v_questions -> v_best;
    v_chosen := v_chosen || (v_item ->> 'id')::uuid;
    v_span := jsonb_array_length(v_item -> 'years');
    if v_span = 0 then
      v_load := jsonb_set(v_load, array['none'], to_jsonb(coalesce((v_load ->> 'none')::integer, 0) + 1));
    else
      for v_yi in 0 .. v_span - 1 loop
        v_year := v_item -> 'years' ->> v_yi;
        v_load := jsonb_set(v_load, array[v_year], to_jsonb(coalesce((v_load ->> v_year)::integer, 0) + 1));
      end loop;
    end if;
    v_questions := v_questions - v_best;
  end loop;

  if cardinality(v_chosen) is distinct from p_requested_count then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  perform 1 from public.questions where id = any(v_chosen) order by id for update;

  v_expires := case when p_duration_minutes is null then null else v_started + make_interval(mins => p_duration_minutes) end;
  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, practice_setup
  ) values (
    v_uid, p_subject_id, 'mock', 'mock', 'in_progress', p_client_request_id,
    v_started, v_expires,
    jsonb_build_object(
      'delivery', 'mock',
      'feedbackMode', p_feedback,
      'questionType', 'objective',
      'untimed', p_duration_minutes is null,
      'requestedCount', p_requested_count,
      'actualCount', p_requested_count,
      'availableCount', v_available,
      'difficulty', p_difficulty,
      'durationMinutes', p_duration_minutes,
      'yearCount', coalesce(jsonb_array_length(v_years), 0),
      'singleYear', coalesce(jsonb_array_length(v_years), 0) = 1
    )
  )
  returning id into v_attempt;

  foreach v_id in array v_chosen loop
    perform public.student_learning_capture(v_attempt, v_id, v_order, null);
    v_order := v_order + 1;
  end loop;

  return public.student_learning_payload(v_attempt);
exception
  when unique_violation then
    select id into v_existing from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return public.student_learning_payload(v_existing);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_mock(uuid, integer, text, text, integer, uuid) from public, anon;
grant execute on function public.student_start_mock(uuid, integer, text, text, integer, uuid) to authenticated;

create or replace function public.student_open_learning_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_open_learning_attempt(uuid) from public, anon;
grant execute on function public.student_open_learning_attempt(uuid) to authenticated;

create or replace function public.student_learning_save_answer(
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
  v_now timestamptz := clock_timestamp();
begin
  v_uid := public.student_practice_assert_access();
  perform public.student_learning_finalize_due(v_uid);
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'LEARNING_CLOSED' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'end' then
    raise exception 'LEARNING_USE_CHECK' using errcode = 'P0001';
  end if;
  if p_selection_revision is null or p_selection_revision < 1 or p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select opt into v_option
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'options', '[]'::jsonb)) opt
  where opt ->> 'id' = p_selected_option_id::text
  limit 1;
  if v_option is null then raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023'; end if;

  v_selection := jsonb_build_object('optionId', v_option ->> 'id', 'label', v_option ->> 'label', 'text', v_option ->> 'text');
  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    if v_existing.checked_at is not null then
      raise exception 'PRACTICE_ANSWER_LOCKED' using errcode = 'P0001';
    end if;
    if p_selection_revision <= coalesce(v_existing.selection_revision, 0) then
      return jsonb_build_object(
        'selection', v_existing.selection_snapshot,
        'selectionRevision', v_existing.selection_revision,
        'ignoredStale', true
      );
    end if;
    update public.attempt_answers
    set selection_snapshot = v_selection,
        selection_revision = p_selection_revision,
        answered_at = v_now,
        updated_at = v_now
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id, student_id, selection_snapshot, selection_revision, answered_at
    ) values (
      p_attempt_question_id, v_uid, v_selection, p_selection_revision, v_now
    );
  end if;

  return jsonb_build_object('selection', v_selection, 'selectionRevision', p_selection_revision, 'ignoredStale', false);
end;
$$;

revoke all on function public.student_learning_save_answer(uuid, uuid, uuid, bigint) from public, anon;
grant execute on function public.student_learning_save_answer(uuid, uuid, uuid, bigint) to authenticated;

create or replace function public.student_learning_lock_answer(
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
  v_correct boolean;
  v_now timestamptz := clock_timestamp();
  v_selection jsonb;
begin
  v_uid := public.student_practice_assert_access();
  perform public.student_learning_finalize_due(v_uid);
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'LEARNING_CLOSED' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'instant' then
    raise exception 'LEARNING_FEEDBACK_FIXED' using errcode = 'P0001';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;
  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found and v_existing.checked_at is not null then
    select answer_key_snapshot into v_key from public.attempt_answer_keys where attempt_question_id = p_attempt_question_id;
    return jsonb_build_object(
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

  select opt into v_option
  from jsonb_array_elements(v_aq.question_snapshot -> 'options') opt
  where opt ->> 'id' = p_selected_option_id::text
  limit 1;
  if v_option is null then raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023'; end if;
  select answer_key_snapshot into v_key from public.attempt_answer_keys where attempt_question_id = p_attempt_question_id;
  v_correct := (v_option ->> 'id') = (v_key ->> 'correctOptionId');
  v_selection := jsonb_build_object('optionId', v_option ->> 'id', 'label', v_option ->> 'label', 'text', v_option ->> 'text');

  if found then
    update public.attempt_answers
    set selection_snapshot = v_selection,
        selection_revision = coalesce(selection_revision, 0) + 1,
        answered_at = v_now,
        checked_at = v_now,
        is_correct = v_correct,
        marks_awarded = case when v_correct then 1 else 0 end,
        updated_at = v_now
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id, student_id, selection_snapshot, selection_revision,
      answered_at, checked_at, is_correct, marks_awarded
    ) values (
      p_attempt_question_id, v_uid, v_selection, 1, v_now, v_now, v_correct, case when v_correct then 1 else 0 end
    );
  end if;

  return jsonb_build_object(
    'selection', v_selection,
    'checkedAt', v_now,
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

revoke all on function public.student_learning_lock_answer(uuid, uuid, uuid) from public, anon;
grant execute on function public.student_learning_lock_answer(uuid, uuid, uuid) to authenticated;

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
  v_now timestamptz := clock_timestamp();
begin
  v_uid := public.student_practice_assert_access();
  perform public.student_learning_finalize_due(v_uid);
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'LEARNING_CLOSED' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'end' then
    raise exception 'LEARNING_FLAG_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.attempt_questions where id = p_attempt_question_id and attempt_id = p_attempt_id
  ) then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    update public.attempt_answers
    set flagged_at = case when p_flagged then v_now else null end, updated_at = v_now
    where id = v_existing.id;
  elsif p_flagged then
    insert into public.attempt_answers (attempt_question_id, student_id, flagged_at, selection_revision)
    values (p_attempt_question_id, v_uid, v_now, 0);
  end if;
  return jsonb_build_object('flagged', p_flagged);
end;
$$;

revoke all on function public.student_learning_flag(uuid, uuid, boolean) from public, anon;
grant execute on function public.student_learning_flag(uuid, uuid, boolean) to authenticated;

create or replace function public.student_learning_submit(p_attempt_id uuid)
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
  perform public.student_learning_finalize_due(v_uid);
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock', 'learn') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_learning_submit(uuid) from public, anon;
grant execute on function public.student_learning_submit(uuid) to authenticated;

comment on function public.student_subject_papers(uuid) is
  'Published papers for one active subject. Objective papers that still meet the membership rules are startable. Theory is listed and is not scored as an objective paper.';
comment on function public.student_start_past_paper(uuid, uuid) is
  'Snapshots a published objective paper in its display order and starts the admin duration from the database clock.';
comment on function public.student_start_mock(uuid, integer, text, text, integer, uuid) is
  'Builds one objective mock from reviewed Easy, Standard or Challenging questions, or from the wider Mixed pool. Refuses a count the pool cannot fill.';
comment on function public.student_open_learning_attempt(uuid) is
  'Finalises any expired attempts for this student, then returns the session. Answer keys stay hidden until check or submission.';
