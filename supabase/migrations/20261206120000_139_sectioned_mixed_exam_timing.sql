-- Separately timed Section A (objective) / Section B (theory) for mixed past papers.
-- Legacy in-progress attempts (section_mode is null) keep the original single-timer rules.
-- Staff must set section_a_duration_minutes + section_b_duration_minutes on mixed papers
-- (they must sum to duration_minutes). Paired full exams use each paper's duration via
-- follow_on_paper_id on the objective attempt.

-- ---------------------------------------------------------------------------
-- Paper configuration
-- ---------------------------------------------------------------------------
alter table public.exam_papers
  add column if not exists section_a_duration_minutes integer
    check (section_a_duration_minutes is null or (section_a_duration_minutes >= 1 and section_a_duration_minutes <= 1440));

alter table public.exam_papers
  add column if not exists section_b_duration_minutes integer
    check (section_b_duration_minutes is null or (section_b_duration_minutes >= 1 and section_b_duration_minutes <= 1440));

comment on column public.exam_papers.section_a_duration_minutes is
  'Objective (Section A) minutes for a sectioned mixed past paper. Must sum with section_b to duration_minutes.';
comment on column public.exam_papers.section_b_duration_minutes is
  'Theory (Section B) minutes for a sectioned mixed past paper. Must sum with section_a to duration_minutes.';

alter table public.exam_papers
  drop constraint if exists exam_papers_section_duration_sum;

alter table public.exam_papers
  add constraint exam_papers_section_duration_sum check (
    (section_a_duration_minutes is null and section_b_duration_minutes is null)
    or (
      paper_type = 'mixed'
      and section_a_duration_minutes is not null
      and section_b_duration_minutes is not null
      and duration_minutes is not null
      and section_a_duration_minutes + section_b_duration_minutes = duration_minutes
    )
  );

-- ---------------------------------------------------------------------------
-- Attempt section state
-- ---------------------------------------------------------------------------
alter table public.exam_attempts
  add column if not exists section_mode text
    check (section_mode is null or section_mode in ('legacy', 'sectioned'));

alter table public.exam_attempts
  add column if not exists active_section text
    check (active_section is null or active_section in ('A', 'break', 'B', 'done'));

alter table public.exam_attempts
  add column if not exists section_a_expires_at timestamptz;

alter table public.exam_attempts
  add column if not exists section_b_expires_at timestamptz;

alter table public.exam_attempts
  add column if not exists section_a_closed_at timestamptz;

alter table public.exam_attempts
  add column if not exists section_b_closed_at timestamptz;

alter table public.exam_attempts
  add column if not exists section_a_duration_minutes integer;

alter table public.exam_attempts
  add column if not exists section_b_duration_minutes integer;

alter table public.exam_attempts
  add column if not exists follow_on_paper_id uuid references public.exam_papers(id) on delete set null;

alter table public.exam_attempts
  add column if not exists paired_from_attempt_id uuid references public.exam_attempts(id) on delete set null;

create index if not exists exam_attempts_section_due_idx
  on public.exam_attempts (section_mode, active_section, section_a_expires_at, section_b_expires_at)
  where status = 'in_progress' and section_mode = 'sectioned';

-- Ranking demo samples (no login accounts)
create table if not exists public.ranking_demo_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid null
);

insert into public.ranking_demo_settings (id, enabled)
values (true, false)
on conflict (id) do nothing;

create table if not exists public.ranking_demo_entries (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  score numeric(5, 2) not null check (score >= 0 and score <= 100),
  period_key text not null default 'all',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

revoke all on table public.ranking_demo_settings from public, anon, authenticated;
revoke all on table public.ranking_demo_entries from public, anon, authenticated;
grant select on table public.ranking_demo_settings to authenticated;
grant select on table public.ranking_demo_entries to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.exam_paper_is_sectioned(p_paper public.exam_papers)
returns boolean
language sql
immutable
as $$
  select p_paper.paper_type = 'mixed'
     and p_paper.section_a_duration_minutes is not null
     and p_paper.section_b_duration_minutes is not null
     and p_paper.duration_minutes is not null
     and p_paper.section_a_duration_minutes + p_paper.section_b_duration_minutes = p_paper.duration_minutes;
$$;

create or replace function public.attempt_section_payload(p_attempt public.exam_attempts)
returns jsonb
language sql
stable
as $$
  select case
    when p_attempt.section_mode is distinct from 'sectioned' then null
    else jsonb_build_object(
      'mode', 'sectioned',
      'activeSection', p_attempt.active_section,
      'sectionAExpiresAt', p_attempt.section_a_expires_at,
      'sectionBExpiresAt', p_attempt.section_b_expires_at,
      'sectionAClosedAt', p_attempt.section_a_closed_at,
      'sectionBClosedAt', p_attempt.section_b_closed_at,
      'sectionADurationMinutes', p_attempt.section_a_duration_minutes,
      'sectionBDurationMinutes', p_attempt.section_b_duration_minutes,
      'followOnPaperId', p_attempt.follow_on_paper_id,
      'pairedFromAttemptId', p_attempt.paired_from_attempt_id
    )
  end;
$$;

-- Close Section A without finishing the whole paper (sectioned mixed only).
create or replace function public.student_close_section_a(
  p_attempt_id uuid,
  p_reason public.submission_reason default 'student'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.section_mode is distinct from 'sectioned' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.active_section is distinct from 'A' then
    -- Idempotent: already closed A (including after B started)
    return public.student_learning_payload(p_attempt_id);
  end if;

  -- Score objective items for Section A only; keep attempt in_progress.
  perform public.student_learning_score_section_a(p_attempt_id);

  update public.exam_attempts
  set active_section = 'break',
      section_a_closed_at = coalesce(section_a_closed_at, v_now),
      expires_at = null,
      submission_reason = p_reason,
      updated_at = v_now
  where id = p_attempt_id;

  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_close_section_a(uuid, public.submission_reason) from public, anon;
grant execute on function public.student_close_section_a(uuid, public.submission_reason) to authenticated;

-- Score objective questions without closing the attempt (used when locking Section A).
create or replace function public.student_learning_score_section_a(p_attempt_id uuid)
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
  v_selected text;
  v_key text;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;

  -- Count only — do not write checked_at / is_correct so solutions stay hidden
  -- during the Section A → B break. Final student_learning_score marks answers.
  for v_row in
    select aq.maximum_marks, aa.selection_snapshot, ak.answer_key_snapshot
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
    order by aq.display_order
  loop
    v_key := v_row.answer_key_snapshot ->> 'correctOptionId';
    if coalesce(v_row.maximum_marks, 0) <= 0 or v_key is null then
      continue;
    end if;
    v_max := v_max + v_row.maximum_marks;
    v_selected := nullif(v_row.selection_snapshot ->> 'optionId', '');
    if v_selected is null then
      v_unanswered := v_unanswered + 1;
    elsif v_selected = v_key then
      v_correct := v_correct + 1;
      v_score := v_score + v_row.maximum_marks;
    else
      v_incorrect := v_incorrect + 1;
    end if;
  end loop;

  -- Keep objective_score null while in_progress (attempt check constraint).
  -- Persist Section A totals on practice_setup until the full paper closes.
  update public.exam_attempts
  set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'sectionAScore', v_score,
        'sectionAMaximum', nullif(v_max, 0),
        'sectionAPercentage', case when v_max > 0 then round((v_score / v_max) * 100, 2) else null end,
        'sectionACounts', jsonb_build_object('correct', v_correct, 'incorrect', v_incorrect, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;
end;
$$;

revoke all on function public.student_learning_score_section_a(uuid) from public, anon, authenticated;

create or replace function public.student_start_section_b(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
  v_b_mins integer;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status is distinct from 'in_progress'
     or v_attempt.section_mode is distinct from 'sectioned' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.active_section = 'B' then
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.active_section is distinct from 'break' then
    raise exception 'PRACTICE_SECTION_NOT_READY' using errcode = 'P0001';
  end if;

  v_b_mins := coalesce(v_attempt.section_b_duration_minutes, 1);
  update public.exam_attempts
  set active_section = 'B',
      section_b_expires_at = v_now + make_interval(mins => v_b_mins),
      expires_at = v_now + make_interval(mins => v_b_mins),
      updated_at = v_now
  where id = p_attempt_id;

  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_start_section_b(uuid) from public, anon;
grant execute on function public.student_start_section_b(uuid) to authenticated;

-- Patch start past paper: sectioned mixed uses Section A clock first.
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
  v_sectioned boolean := false;
  v_follow_on uuid := null;
  v_expires timestamptz;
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
  v_sectioned := public.exam_paper_is_sectioned(v_paper);
  v_expires := case
    when v_sectioned then v_started + make_interval(mins => v_paper.section_a_duration_minutes)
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
      'expectedQuestionCount', v_paper.expected_question_count,
      'sectionADurationMinutes', v_paper.section_a_duration_minutes,
      'sectionBDurationMinutes', v_paper.section_b_duration_minutes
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
    ),
    case when v_sectioned then 'sectioned' else 'legacy' end,
    case when v_sectioned then 'A' else null end,
    case when v_sectioned then v_expires else null end,
    null,
    case when v_sectioned then v_paper.section_a_duration_minutes else null end,
    case when v_sectioned then v_paper.section_b_duration_minutes else null end,
    v_follow_on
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

-- Attach follow-on theory paper for paired full exams (server-side, durable).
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
  v_theory public.exam_papers%rowtype;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_theory from public.exam_papers where id = p_theory_paper_id;
  if not found or v_theory.paper_type is distinct from 'theory' or v_theory.status is distinct from 'published' then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  if public.student_past_paper_reason(p_theory_paper_id) is not null then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  update public.exam_attempts
  set follow_on_paper_id = p_theory_paper_id,
      section_mode = coalesce(section_mode, 'sectioned'),
      active_section = coalesce(active_section, 'A'),
      section_a_duration_minutes = coalesce(section_a_duration_minutes, (paper_snapshot ->> 'durationMinutes')::integer),
      section_b_duration_minutes = coalesce(section_b_duration_minutes, v_theory.duration_minutes),
      section_a_expires_at = coalesce(section_a_expires_at, expires_at),
      updated_at = clock_timestamp()
  where id = p_attempt_id;
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_attach_full_exam_follow_on(uuid, uuid) from public, anon;
grant execute on function public.student_attach_full_exam_follow_on(uuid, uuid) to authenticated;

-- Finalize due: close active section clocks without reopening A.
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
    if v_row.section_mode = 'sectioned' and v_row.active_section = 'A'
       and v_row.section_a_expires_at is not null and v_row.section_a_expires_at <= v_now then
      perform public.student_close_section_a(v_row.id, 'time_expired');
    elsif v_row.section_mode = 'sectioned' and v_row.active_section = 'B'
       and v_row.section_b_expires_at is not null and v_row.section_b_expires_at <= v_now then
      perform public.student_learning_score(v_row.id, 'auto_submitted', 'time_expired');
      update public.exam_attempts
      set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
      where id = v_row.id;
    elsif coalesce(v_row.section_mode, 'legacy') <> 'sectioned'
       and v_row.expires_at is not null and v_row.expires_at <= v_now then
      perform public.student_learning_score(v_row.id, 'auto_submitted', 'time_expired');
    end if;
  end loop;
end;
$$;

revoke all on function public.student_learning_finalize_due(uuid) from public, anon;
grant execute on function public.student_learning_finalize_due(uuid) to authenticated;

comment on function public.student_close_section_a(uuid, public.submission_reason) is
  'Lock Section A on a sectioned mixed attempt and move to the break state. Idempotent.';
comment on function public.student_start_section_b(uuid) is
  'Start Section B clock after Section A is locked. Idempotent if B already active.';
-- ---------------------------------------------------------------------------
-- Payload: expose section state; hide keys until the paper is finished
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
  v_theory_review jsonb := '[]'::jsonb;
  v_row record;
  v_done boolean;
  v_reveal boolean;
  v_qtype text;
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

  v_done := v_attempt.status in ('submitted', 'auto_submitted');
  -- Keep solutions hidden while Section A is locked / break / B still open.
  v_reveal := v_done
    or (
      v_attempt.section_mode is distinct from 'sectioned'
      and v_attempt.status in ('submitted', 'auto_submitted')
    );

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
    'objectiveScore', v_attempt.objective_score,
    'maximumScore', v_attempt.maximum_score,
    'percentage', v_attempt.percentage,
    'questions', v_items,
    'counts', v_attempt.practice_setup -> 'resultCounts',
    'review', case when v_done then v_review else null end,
    'theoryReview', case when v_done then v_theory_review else null end,
    'section', public.attempt_section_payload(v_attempt)
  );
end;
$$;

revoke all on function public.student_learning_payload(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Submit: Section A closes to break; Section B finishes the paper once
-- ---------------------------------------------------------------------------
create or replace function public.student_learning_submit(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  -- Sectioned: expire active clocks first (idempotent).
  if v_attempt.section_mode = 'sectioned' and v_attempt.status = 'in_progress' then
    if v_attempt.active_section = 'A'
       and v_attempt.section_a_expires_at is not null
       and v_attempt.section_a_expires_at <= v_now then
      return public.student_close_section_a(p_attempt_id, 'time_expired');
    end if;
    if v_attempt.active_section = 'B'
       and v_attempt.section_b_expires_at is not null
       and v_attempt.section_b_expires_at <= v_now then
      perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
      update public.exam_attempts
      set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
      where id = p_attempt_id;
      perform public.ranking_try_record(p_attempt_id);
      return public.student_learning_payload(p_attempt_id);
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

  -- Section A manual submit → break (do not finish / do not rank yet).
  if v_attempt.section_mode = 'sectioned' and v_attempt.active_section = 'A' then
    return public.student_close_section_a(p_attempt_id, 'student');
  end if;

  -- Break state has no submit target.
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

revoke all on function public.student_learning_submit(uuid) from public, anon;
grant execute on function public.student_learning_submit(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Save locks by active section
-- ---------------------------------------------------------------------------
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
  v_now timestamptz;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  v_now := clock_timestamp();

  if v_attempt.section_mode = 'sectioned' then
    if v_attempt.active_section = 'A'
       and v_attempt.section_a_expires_at is not null
       and v_attempt.section_a_expires_at <= v_now then
      perform public.student_close_section_a(p_attempt_id, 'time_expired');
      return jsonb_build_object(
        'closed', true, 'reason', 'section_a_closed',
        'session', public.student_learning_payload(p_attempt_id)
      );
    end if;
    if v_attempt.active_section is distinct from 'A' then
      return jsonb_build_object(
        'closed', true, 'reason', 'section_locked',
        'session', public.student_learning_payload(p_attempt_id)
      );
    end if;
  elsif v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object(
      'closed', true, 'reason', 'expired',
      'session', public.student_learning_payload(p_attempt_id)
    );
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object(
      'closed', true, 'reason', 'closed',
      'session', public.student_learning_payload(p_attempt_id)
    );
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
  if coalesce(v_aq.question_snapshot ->> 'questionType', 'objective') <> 'objective' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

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

  if v_attempt.section_mode = 'sectioned' then
    if v_attempt.active_section = 'B'
       and v_attempt.section_b_expires_at is not null
       and v_attempt.section_b_expires_at <= v_now then
      perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
      update public.exam_attempts
      set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
      where id = p_attempt_id;
      return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
    end if;
    if v_attempt.active_section is distinct from 'B' then
      return jsonb_build_object('closed', true, 'reason', 'section_locked', 'session', public.student_learning_payload(p_attempt_id));
    end if;
  elsif v_attempt.status = 'in_progress'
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
-- Start Section B: optionally capture follow-on theory paper questions (paired full exam).
create or replace function public.student_start_section_b(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
  v_b_mins integer;
  v_order integer;
  v_row record;
  v_has_theory boolean;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status is distinct from 'in_progress'
     or v_attempt.section_mode is distinct from 'sectioned' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.active_section = 'B' then
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.active_section is distinct from 'break' then
    raise exception 'PRACTICE_SECTION_NOT_READY' using errcode = 'P0001';
  end if;

  select exists (
    select 1 from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'theory'
  ) into v_has_theory;

  if not v_has_theory and v_attempt.follow_on_paper_id is not null then
    select coalesce(max(display_order), -1) into v_order
    from public.attempt_questions where attempt_id = p_attempt_id;
    for v_row in
      select epq.question_id, epq.source_number, epq.marks
      from public.exam_paper_questions epq
      join public.questions q on q.id = epq.question_id
      where epq.paper_id = v_attempt.follow_on_paper_id
        and q.question_type = 'theory'
      order by epq.display_order
    loop
      v_order := v_order + 1;
      perform public.student_learning_capture_theory(
        p_attempt_id, v_row.question_id, v_order, v_row.source_number, v_row.marks
      );
    end loop;
    update public.exam_attempts
    set practice_setup = coalesce(practice_setup, '{}'::jsonb)
      || jsonb_build_object(
        'questionType', 'mixed',
        'followOnAttached', true,
        'actualCount', (select count(*)::integer from public.attempt_questions where attempt_id = p_attempt_id),
        'requestedCount', (select count(*)::integer from public.attempt_questions where attempt_id = p_attempt_id),
        'availableCount', (select count(*)::integer from public.attempt_questions where attempt_id = p_attempt_id)
      ),
        paper_snapshot = coalesce(paper_snapshot, '{}'::jsonb)
          || jsonb_build_object(
            'paperType', 'mixed',
            'followOnPaperId', v_attempt.follow_on_paper_id,
            'questionCount', (select count(*)::integer from public.attempt_questions where attempt_id = p_attempt_id)
          )
    where id = p_attempt_id;
  end if;

  v_b_mins := coalesce(v_attempt.section_b_duration_minutes, 1);
  update public.exam_attempts
  set active_section = 'B',
      section_b_expires_at = v_now + make_interval(mins => v_b_mins),
      expires_at = v_now + make_interval(mins => v_b_mins),
      updated_at = v_now
  where id = p_attempt_id;

  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_start_section_b(uuid) from public, anon;
grant execute on function public.student_start_section_b(uuid) to authenticated;

-- Close Section A callable from finalize without re-checking student soft-lock edge cases:
-- keep auth checks; finalize runs under the student JWT.

-- Seed default demo competitors (inactive until ranking_demo_settings.enabled).
insert into public.ranking_demo_entries (display_name, score, period_key, sort_order)
select * from (values
  ('Ama Mensah', 92::numeric, 'all', 1),
  ('Kofi Boateng', 88::numeric, 'all', 2),
  ('Efua Asante', 84::numeric, 'all', 3),
  ('Yaw Osei', 79::numeric, 'all', 4),
  ('Abena Darko', 74::numeric, 'all', 5)
) as v(display_name, score, period_key, sort_order)
where not exists (select 1 from public.ranking_demo_entries limit 1);

create or replace function public.ranking_demo_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select enabled from public.ranking_demo_settings where id), false);
$$;

revoke all on function public.ranking_demo_enabled() from public, anon;
grant execute on function public.ranking_demo_enabled() to authenticated;

create or replace function public.admin_set_ranking_demo(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_staff() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.ranking_demo_settings (id, enabled, updated_at, updated_by)
  values (true, coalesce(p_enabled, false), clock_timestamp(), auth.uid())
  on conflict (id) do update
    set enabled = excluded.enabled,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;
  return jsonb_build_object('enabled', p_enabled);
end;
$$;

revoke all on function public.admin_set_ranking_demo(boolean) from public, anon;
grant execute on function public.admin_set_ranking_demo(boolean) to authenticated;

-- Staff A/B split on mixed papers (sums must equal duration_minutes).
create or replace function public.admin_save_exam_paper(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
  v_subject uuid := nullif(payload ->> 'subject_id', '')::uuid;
  v_before public.exam_papers%rowtype;
  v_saved uuid;
  v_action text;
  v_rule text := nullif(trim(payload ->> 'question_selection_rule'), '');
  v_config jsonb := case
    when not (payload ? 'question_selection_config') then null
    when jsonb_typeof(payload -> 'question_selection_config') = 'object' then payload -> 'question_selection_config'
    else null
  end;
  v_stored_config jsonb := case
    when v_rule is null or v_rule = 'answer_all' then null
    else v_config
  end;
  v_section_a integer := nullif(payload ->> 'section_a_duration_minutes', '')::integer;
  v_section_b integer := nullif(payload ->> 'section_b_duration_minutes', '')::integer;
  v_duration integer := nullif(payload ->> 'duration_minutes', '')::integer;
  v_paper_type text := nullif(payload ->> 'paper_type', '');
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_subject is null or not exists (select 1 from public.subjects where id = v_subject) then
    raise exception 'SUBJECT_REQUIRED' using errcode = '22023';
  end if;
  if payload ? 'question_selection_rule' and v_rule is not null
     and v_rule not in ('answer_all', 'answer_any', 'required_plus_any') then
    raise exception 'THEORY_SELECTION_RULE_UNSUPPORTED' using errcode = '22023';
  end if;
  if payload ? 'question_selection_rule' and v_rule in ('answer_any', 'required_plus_any') and v_stored_config is null then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;

  if v_paper_type = 'mixed' and (v_section_a is not null or v_section_b is not null) then
    if v_section_a is null or v_section_b is null or v_duration is null
       or v_section_a + v_section_b is distinct from v_duration then
      raise exception 'SECTION_DURATION_INVALID' using errcode = '22023';
    end if;
  end if;
  if v_paper_type is distinct from 'mixed' then
    v_section_a := null;
    v_section_b := null;
  end if;

  if v_id is null then
    insert into public.exam_papers (
      subject_id, title, exam_body, examination, year, paper_number, paper_type, session,
      country_code, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
      instructions, expected_question_count, question_selection_rule, question_selection_config,
      created_by, updated_by
    ) values (
      v_subject,
      nullif(trim(payload ->> 'title'), ''),
      nullif(upper(trim(payload ->> 'exam_body')), ''),
      nullif(trim(payload ->> 'examination'), ''),
      nullif(payload ->> 'year', '')::smallint,
      nullif(trim(payload ->> 'paper_number'), ''),
      nullif(payload ->> 'paper_type', '')::public.exam_paper_type,
      nullif(payload ->> 'session', ''),
      nullif(upper(trim(payload ->> 'country_code')), ''),
      v_duration,
      v_section_a,
      v_section_b,
      nullif(trim(payload ->> 'instructions'), ''),
      nullif(payload ->> 'expected_question_count', '')::integer,
      case when payload ? 'question_selection_rule' then v_rule else null end,
      case when payload ? 'question_selection_rule' then v_stored_config else null end,
      v_uid, v_uid
    ) returning id into v_saved;
    v_action := 'create_exam_paper';
  else
    select * into v_before from public.exam_papers where id = v_id for update;
    if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_before.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
    if v_before.status = 'published' and not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;

    update public.exam_papers set
      subject_id = v_subject,
      title = case when payload ? 'title' then nullif(trim(payload ->> 'title'), '') else title end,
      exam_body = nullif(upper(trim(payload ->> 'exam_body')), ''),
      examination = nullif(trim(payload ->> 'examination'), ''),
      year = nullif(payload ->> 'year', '')::smallint,
      paper_number = nullif(trim(payload ->> 'paper_number'), ''),
      paper_type = nullif(payload ->> 'paper_type', '')::public.exam_paper_type,
      session = nullif(payload ->> 'session', ''),
      country_code = nullif(upper(trim(payload ->> 'country_code')), ''),
      duration_minutes = v_duration,
      section_a_duration_minutes = case
        when payload ? 'section_a_duration_minutes' or payload ? 'paper_type' then v_section_a
        else section_a_duration_minutes
      end,
      section_b_duration_minutes = case
        when payload ? 'section_b_duration_minutes' or payload ? 'paper_type' then v_section_b
        else section_b_duration_minutes
      end,
      instructions = nullif(trim(payload ->> 'instructions'), ''),
      expected_question_count = case
        when payload ? 'expected_question_count' then nullif(payload ->> 'expected_question_count', '')::integer
        else expected_question_count
      end,
      question_selection_rule = case
        when payload ? 'question_selection_rule' then v_rule
        else question_selection_rule
      end,
      question_selection_config = case
        when payload ? 'question_selection_rule' then v_stored_config
        else question_selection_config
      end,
      updated_by = v_uid
    where id = v_id returning id into v_saved;
    v_action := 'update_exam_paper';
  end if;

  if payload ? 'question_selection_rule' and v_rule is not null
     and cardinality(public.exam_paper_selection_issues(v_saved)) > 0 then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', v_saved, jsonb_build_object('subjectId', v_subject));
  return v_saved;
exception
  when unique_violation then
    raise exception 'PAPER_DUPLICATE' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_exam_paper(jsonb) from public, anon;
grant execute on function public.admin_save_exam_paper(jsonb) to authenticated;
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

-- ---------------------------------------------------------------------------
-- Focused corrections: explicit section submit, catalogue-aligned pairing,
-- sectioned ranking eligibility (objective portion only).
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
  v_key text;
  v_obj_count integer;
  v_th_count integer;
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

  -- 1) Explicit staff pairing wins.
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
      and p.theory_paper_id = p_theory_paper_id
  ) then
    return true;
  end if;

  -- 2) Reject conflicting staff pairings (either side already staff-paired elsewhere).
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
       or p.theory_paper_id = p_theory_paper_id
  ) then
    return false;
  end if;

  -- 3) Auto-pair only when the fingerprint match is unique in both directions
  --    among published startable papers that are not already staff-paired.
  if v_obj.year is null or v_th.year is null or v_obj.year is distinct from v_th.year then
    return false;
  end if;
  if lower(trim(coalesce(v_obj.exam_body, ''))) = ''
     and lower(trim(coalesce(v_obj.examination, ''))) = ''
     and lower(trim(coalesce(v_obj.session, ''))) = ''
     and lower(trim(coalesce(v_obj.country_code, ''))) = '' then
    return false;
  end if;
  v_key := v_obj.subject_id::text || '|' || v_obj.year::text || '|' ||
           lower(trim(coalesce(v_obj.exam_body, ''))) || '|' ||
           lower(trim(coalesce(v_obj.examination, ''))) || '|' ||
           lower(trim(coalesce(v_obj.session, ''))) || '|' ||
           lower(trim(coalesce(v_obj.country_code, '')));
  if v_key is distinct from (
       v_th.subject_id::text || '|' || v_th.year::text || '|' ||
       lower(trim(coalesce(v_th.exam_body, ''))) || '|' ||
       lower(trim(coalesce(v_th.examination, ''))) || '|' ||
       lower(trim(coalesce(v_th.session, ''))) || '|' ||
       lower(trim(coalesce(v_th.country_code, '')))
     ) then
    return false;
  end if;

  select count(*)::integer into v_obj_count
  from public.exam_papers o
  where o.status = 'published'
    and o.paper_type = 'objective'
    and o.subject_id = v_obj.subject_id
    and o.year = v_obj.year
    and lower(trim(coalesce(o.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(o.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(o.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(o.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and public.student_past_paper_reason(o.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = o.id or p.theory_paper_id = o.id
    );

  select count(*)::integer into v_th_count
  from public.exam_papers t
  where t.status = 'published'
    and t.paper_type = 'theory'
    and t.subject_id = v_obj.subject_id
    and t.year = v_obj.year
    and lower(trim(coalesce(t.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(t.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(t.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(t.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and public.student_past_paper_reason(t.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = t.id or p.theory_paper_id = t.id
    );

  return v_obj_count = 1 and v_th_count = 1;
end;
$$;

revoke all on function public.student_full_exam_pair_valid(uuid, uuid) from public, anon;
grant execute on function public.student_full_exam_pair_valid(uuid, uuid) to authenticated;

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
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  -- Sectioned manual submit requires explicit A or B. Unlabelled retry leaves state unchanged.
  if v_attempt.section_mode = 'sectioned' and v_want is null then
    v_payload := public.student_learning_payload(p_attempt_id);
    return v_payload || jsonb_build_object(
      'submitRefresh', true,
      'submitMessage', 'Refresh and submit the active section again.'
    );
  end if;

  if v_attempt.section_mode = 'sectioned' and v_want = 'A' then
    if v_attempt.active_section is distinct from 'A' then
      return public.student_learning_payload(p_attempt_id);
    end if;
    return public.student_close_section_a(p_attempt_id, 'student');
  end if;

  if v_attempt.section_mode = 'sectioned' and v_want = 'B' then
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

-- Sectioned ranking: hash/eligibility use objective questions only so B attachment
-- does not invalidate the freeze hash; points still follow existing objective rules.
create or replace function public.ranking_conditions_hash(p_attempt_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_duration integer;
  v_payload jsonb;
  v_sectioned boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    return null;
  end if;
  v_sectioned := v_attempt.section_mode = 'sectioned';
  v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
  if v_sectioned then
    v_duration := coalesce(
      v_attempt.section_a_duration_minutes,
      nullif(v_attempt.paper_snapshot ->> 'sectionADurationMinutes', '')::integer,
      nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer
    );
  end if;
  if v_duration is null or v_attempt.exam_paper_id is null then
    return null;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'displayOrder', aq.display_order,
      'maximumMarks', aq.maximum_marks,
      'options', coalesce(aq.question_snapshot -> 'options', '[]'::jsonb),
      'questionId', aq.question_id,
      'questionText', aq.question_snapshot ->> 'questionText',
      'sourceNumber', aq.question_snapshot -> 'sourceNumber',
      'version', aq.question_snapshot -> 'version'
    ) order by aq.display_order, aq.id
  ), '[]'::jsonb)
  into v_payload
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id
    and (
      not v_sectioned
      or coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
    );

  return encode(extensions.digest(convert_to((
    jsonb_build_object(
      'durationMinutes', v_duration,
      'paperId', v_attempt.exam_paper_id,
      'paperType', 'objective',
      'questions', v_payload,
      'scoringRule', public.ranking_scoring_rule()
    )
  )::text, 'UTF8'), 'sha256'), 'hex');
exception
  when others then
    return null;
end;
$$;

revoke all on function public.ranking_conditions_hash(uuid) from public, anon, authenticated;

create or replace function public.ranking_freeze_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
  v_rankable boolean;
  v_has_objective boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  select exists (
    select 1 from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
  ) into v_has_objective;

  v_rankable := v_attempt.learning_mode = 'past_paper' and (
    (
      coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
      and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
    )
    or (
      v_attempt.section_mode = 'sectioned'
      and v_has_objective
    )
  );

  if not v_rankable then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null or v_attempt.started_at < v_launch then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  begin
    perform public.ranking_set_lock_timeout();
    select * into v_part
    from public.student_ranking_participation
    where student_id = v_attempt.student_id
    for share;
  exception
    when lock_not_available then
      raise exception 'RANKING_BUSY' using errcode = 'P0001';
  end;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if not found
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or v_problem is not null
     or v_hash is null
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  update public.exam_attempts
  set ranking_opt_in = true,
      ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
      ranking_conditions_hash = v_hash
  where id = p_attempt_id;
end;
$$;

revoke all on function public.ranking_freeze_attempt(uuid) from public, anon, authenticated;

create or replace function public.ranking_attempt_eligible(p_attempt_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_duration integer;
  v_count integer;
  v_sectioned boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.submitted_at is null then
    return false;
  end if;
  v_sectioned := v_attempt.section_mode = 'sectioned';
  select launch_at into v_launch from public.ranking_settings where singleton;
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if v_sectioned then
    v_duration := coalesce(
      v_attempt.section_a_duration_minutes,
      nullif(v_attempt.paper_snapshot ->> 'sectionADurationMinutes', '')::integer,
      nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer
    );
    select count(*)::integer into v_count
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective';
  else
    v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
    select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  end if;

  return v_attempt.learning_mode = 'past_paper'
    and (
      (
        coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
        and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
      )
      or v_sectioned
    )
    and v_attempt.status in ('submitted', 'auto_submitted')
    and v_attempt.ranking_opt_in is true
    and v_attempt.ranking_nickname is not null
    and v_attempt.ranking_conditions_hash is not null
    and v_launch is not null
    and v_attempt.started_at >= v_launch
    and v_attempt.percentage is not null
    and v_attempt.objective_score is not null
    and v_attempt.maximum_score is not null
    and v_attempt.maximum_score > 0
    and v_attempt.percentage = round((v_attempt.objective_score / v_attempt.maximum_score) * 100, 2)
    and v_hash is not null
    and v_hash = v_attempt.ranking_conditions_hash
    and v_duration is not null
    and v_count >= 1;
end;
$$;

revoke all on function public.ranking_attempt_eligible(uuid) from public, anon, authenticated;

-- Drop the old 1-arg overload so callers use student_learning_submit(uuid, text default null).
-- Keeping both made single-arg calls ambiguous once the 2-arg form had a default.
drop function if exists public.student_learning_submit(uuid);

-- Browser-closed B expiry must finalise and try ranking once (idempotent on reopen).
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
  end loop;
end;
$$;

revoke all on function public.student_learning_finalize_due(uuid) from public, anon;
grant execute on function public.student_learning_finalize_due(uuid) to authenticated;

-- Cohort duration/count for sectioned attempts use the objective (Section A) portion.
create or replace function public.ranking_record_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_winner public.exam_attempts%rowtype;
  v_winner_id uuid;
  v_existing uuid;
  v_existing_attempt uuid;
  v_existing_hidden boolean := false;
  v_cohort uuid;
  v_version integer;
  v_duration integer;
  v_count integer;
  v_hidden boolean := false;
  v_status text;
  v_sectioned boolean;
begin
  perform public.ranking_set_lock_timeout();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  perform public.ranking_lock_student(v_attempt.student_id);

  if not public.ranking_attempt_eligible(p_attempt_id) then
    return jsonb_build_object('status', 'ineligible');
  end if;

  perform pg_advisory_xact_lock(
    hashtext('eps-ranking-slot'),
    hashtext(v_attempt.student_id::text || ':' || v_attempt.exam_paper_id::text)
  );

  v_winner_id := public.ranking_slot_winner(v_attempt.student_id, v_attempt.exam_paper_id);
  if v_winner_id is null then
    return jsonb_build_object('status', 'ineligible');
  end if;
  select * into v_winner from public.exam_attempts where id = v_winner_id;
  v_sectioned := v_winner.section_mode = 'sectioned';
  if v_sectioned then
    v_duration := coalesce(
      v_winner.section_a_duration_minutes,
      nullif(v_winner.paper_snapshot ->> 'sectionADurationMinutes', '')::integer,
      nullif(v_winner.paper_snapshot ->> 'durationMinutes', '')::integer
    );
    select count(*)::integer into v_count
    from public.attempt_questions aq
    where aq.attempt_id = v_winner.id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective';
  else
    v_duration := nullif(v_winner.paper_snapshot ->> 'durationMinutes', '')::integer;
    select count(*)::integer into v_count from public.attempt_questions where attempt_id = v_winner.id;
  end if;

  perform pg_advisory_xact_lock(hashtext('eps-ranking-cohort'), hashtext(v_winner.exam_paper_id::text));

  select id into v_cohort
  from public.ranking_cohorts
  where exam_paper_id = v_winner.exam_paper_id
    and conditions_hash = v_winner.ranking_conditions_hash;

  if v_cohort is null then
    select coalesce(max(version_number), 0) + 1 into v_version
    from public.ranking_cohorts
    where exam_paper_id = v_winner.exam_paper_id;

    insert into public.ranking_cohorts (
      exam_paper_id, conditions_hash, version_number, duration_minutes, question_count, scoring_rule
    ) values (
      v_winner.exam_paper_id, v_winner.ranking_conditions_hash, v_version, v_duration, v_count, public.ranking_scoring_rule()
    )
    on conflict (exam_paper_id, conditions_hash) do nothing
    returning id into v_cohort;

    if v_cohort is null then
      select id into v_cohort
      from public.ranking_cohorts
      where exam_paper_id = v_winner.exam_paper_id
        and conditions_hash = v_winner.ranking_conditions_hash;
    end if;
  end if;

  if v_cohort is null then
    return jsonb_build_object('status', 'ineligible');
  end if;

  select
    withdrawn_at is not null
    or (last_withdrawal_at is not null and v_winner.started_at <= last_withdrawal_at)
  into v_hidden
  from public.student_ranking_participation
  where student_id = v_winner.student_id
  for update;

  select id, attempt_id, hidden_by_withdrawal
    into v_existing, v_existing_attempt, v_existing_hidden
  from public.ranking_entries
  where student_id = v_winner.student_id and exam_paper_id = v_winner.exam_paper_id
  for update;

  if v_existing is not null and v_existing_attempt = v_winner.id then
    if coalesce(v_hidden, false) and v_existing_hidden is not true then
      update public.ranking_entries
      set hidden_by_withdrawal = true
      where id = v_existing;
    end if;
    v_status := case when p_attempt_id = v_winner.id then 'already' else 'practice' end;
    return jsonb_build_object('status', v_status, 'entryId', v_existing);
  end if;

  if v_existing is not null then
    update public.ranking_entries
    set attempt_id = v_winner.id,
        cohort_id = v_cohort,
        nickname_frozen = v_winner.ranking_nickname,
        display_nickname = case when display_redacted then display_nickname else v_winner.ranking_nickname end,
        percentage = v_winner.percentage,
        objective_score = v_winner.objective_score,
        maximum_score = v_winner.maximum_score,
        hidden_by_withdrawal = hidden_by_withdrawal or coalesce(v_hidden, false)
    where id = v_existing;
    v_status := case when p_attempt_id = v_winner.id then 'recorded' else 'practice' end;
    return jsonb_build_object('status', v_status, 'entryId', v_existing);
  end if;

  insert into public.ranking_entries (
    student_id, exam_paper_id, cohort_id, attempt_id,
    nickname_frozen, display_nickname, percentage, objective_score, maximum_score,
    hidden_by_withdrawal
  ) values (
    v_winner.student_id, v_winner.exam_paper_id, v_cohort, v_winner.id,
    v_winner.ranking_nickname, v_winner.ranking_nickname,
    v_winner.percentage, v_winner.objective_score, v_winner.maximum_score,
    coalesce(v_hidden, false)
  )
  on conflict (student_id, exam_paper_id) do nothing
  returning id into v_existing;

  if v_existing is null then
    select id, attempt_id into v_existing, v_existing_attempt
    from public.ranking_entries
    where student_id = v_winner.student_id and exam_paper_id = v_winner.exam_paper_id;
    if v_existing_attempt is distinct from v_winner.id then
      update public.ranking_entries
      set attempt_id = v_winner.id,
          cohort_id = v_cohort,
          nickname_frozen = v_winner.ranking_nickname,
          display_nickname = case when display_redacted then display_nickname else v_winner.ranking_nickname end,
          percentage = v_winner.percentage,
          objective_score = v_winner.objective_score,
          maximum_score = v_winner.maximum_score,
          hidden_by_withdrawal = hidden_by_withdrawal or coalesce(v_hidden, false)
      where id = v_existing;
    end if;
  end if;

  v_status := case when p_attempt_id = v_winner.id then 'recorded' else 'practice' end;
  return jsonb_build_object('status', v_status, 'entryId', v_existing);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
  when unique_violation then
    select id into v_existing
    from public.ranking_entries
    where student_id = v_attempt.student_id and exam_paper_id = v_attempt.exam_paper_id;
    if v_existing is not null then
      return jsonb_build_object('status', 'practice', 'entryId', v_existing);
    end if;
    return jsonb_build_object('status', 'ineligible');
end;
$$;

revoke all on function public.ranking_record_attempt(uuid) from public, anon, authenticated;

