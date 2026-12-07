-- 041: Student progress reads. Does not edit earlier migrations.
-- topic_performance is not maintained by scoring, so these functions do not
-- read or write it. Topic evidence comes only from the attempt snapshot.

create index if not exists exam_attempts_student_completed_idx
  on public.exam_attempts (student_id, submitted_at desc, id desc)
  where status in ('submitted', 'auto_submitted');

create or replace function public.student_progress_actor()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.role = 'student' and p.is_active
  ) then
    raise exception 'PROGRESS_FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.student_progress_actor() from public, anon, authenticated;

-- Completed attempts are submitted or auto-submitted.
-- A scored answer has is_correct set and belongs to a completed attempt or
-- has been checked. Unanswered questions on a completed attempt are counted
-- apart from incorrect answers. A topic is taken from question_snapshot only.
-- Five scored answers are the minimum. Accuracy below 60 is weak.
-- accuracy counts every scored or checked answer. assessment counts only
-- completed Past Papers and results-at-end Mocks. Instant-feedback Mocks
-- stay in accuracy and out of assessment.
create or replace function public.student_progress_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_out jsonb;
begin
  with attempts as (
    select
      a.id,
      a.subject_id,
      a.status,
      a.submitted_at,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.status in ('submitted', 'auto_submitted') as completed
    from public.exam_attempts a
    where a.student_id = v_uid
  ),
  scored as (
    select
      att.subject_id,
      att.submitted_at,
      att.delivery,
      att.completed,
      aa.checked_at,
      aa.is_correct,
      case
        when (aq.question_snapshot ->> 'topicId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (aq.question_snapshot ->> 'topicId')::uuid
        else null
      end as topic_id,
      nullif(aq.question_snapshot ->> 'topicName', '') as topic_name
    from attempts att
    join public.attempt_questions aq on aq.attempt_id = att.id
    join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = v_uid
    where aa.is_correct is not null
      and (att.completed or aa.checked_at is not null)
  ),
  unanswered as (
    select att.subject_id, count(*)::integer as unanswered
    from attempts att
    join public.attempt_questions aq on aq.attempt_id = att.id
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = v_uid
    where att.completed
      and (aa.id is null or aa.is_correct is null)
    group by att.subject_id
  ),
  subjects as (
    select
      s.id,
      s.name,
      s.slug,
      coalesce(sc.scored, 0) as scored,
      coalesce(sc.correct, 0) as correct,
      coalesce(sc.assessment_scored, 0) as assessment_scored,
      coalesce(sc.assessment_correct, 0) as assessment_correct,
      coalesce(u.unanswered, 0) as unanswered
    from public.subjects s
    left join (
      select
        subject_id,
        count(*)::integer as scored,
        count(*) filter (where is_correct)::integer as correct,
        count(*) filter (where completed and delivery in ('past_paper', 'mock_end'))::integer as assessment_scored,
        count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end'))::integer as assessment_correct
      from scored
      group by subject_id
    ) sc on sc.subject_id = s.id
    left join unanswered u on u.subject_id = s.id
    where coalesce(sc.scored, 0) > 0 or coalesce(u.unanswered, 0) > 0
  ),
  topics as (
    select
      sc.subject_id,
      sc.topic_id,
      (array_agg(sc.topic_name order by coalesce(sc.checked_at, sc.submitted_at) desc nulls last))[1] as topic_name,
      count(*)::integer as scored,
      count(*) filter (where sc.is_correct)::integer as correct
    from scored sc
    where sc.topic_id is not null
    group by sc.subject_id, sc.topic_id
  )
  select jsonb_build_object(
    'minimumEvidence', 5,
    'weakAccuracyBelow', 60,
    'completed', jsonb_build_object(
      'learn', (select count(*) from attempts where completed and delivery = 'learn'),
      'pastPaper', (select count(*) from attempts where completed and delivery = 'past_paper'),
      'mockInstant', (select count(*) from attempts where completed and delivery = 'mock_instant'),
      'mockEnd', (select count(*) from attempts where completed and delivery = 'mock_end')
    ),
    'scoredAnswers', (select count(*) from scored),
    'correctAnswers', (select count(*) from scored where is_correct),
    'unanswered', (select coalesce(sum(unanswered), 0) from unanswered),
    'accuracy', (
      select case when count(*) = 0 then null else round(100.0 * count(*) filter (where is_correct) / count(*), 1) end
      from scored
    ),
    'assessment', (
      select jsonb_build_object(
        'scored', count(*) filter (where completed and delivery in ('past_paper', 'mock_end')),
        'correct', count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end')),
        'accuracy', case
          when count(*) filter (where completed and delivery in ('past_paper', 'mock_end')) = 0 then null
          else round(
            100.0 * count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end'))
            / count(*) filter (where completed and delivery in ('past_paper', 'mock_end')),
            1
          )
        end
      )
      from scored
    ),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'slug', slug, 'scored', scored, 'correct', correct, 'unanswered', unanswered,
        'accuracy', case when scored = 0 then null else round(100.0 * correct / scored, 1) end,
        'assessmentScored', assessment_scored,
        'assessmentCorrect', assessment_correct,
        'assessmentAccuracy', case when assessment_scored = 0 then null else round(100.0 * assessment_correct / assessment_scored, 1) end
      ) order by name)
      from subjects
    ), '[]'::jsonb),
    'weakTopics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subjectId', t.subject_id,
        'subjectSlug', s.slug,
        'topicId', t.topic_id,
        'topicName', t.topic_name,
        'scored', t.scored,
        'correct', t.correct,
        'accuracy', round(100.0 * t.correct / t.scored, 1),
        'practiseAvailable', exists (
          select 1 from public.topics topic
          join public.subjects subject on subject.id = topic.subject_id
          where topic.id = t.topic_id and topic.subject_id = t.subject_id and topic.is_active and subject.is_active
            and exists (
              select 1 from public.questions q
              where q.topic_id = topic.id and q.subject_id = subject.id
                and q.question_type = 'objective' and q.status = 'published'
            )
        )
      ) order by (100.0 * t.correct / t.scored), t.scored desc)
      from topics t
      join public.subjects s on s.id = t.subject_id
      where t.scored >= 5 and t.correct * 100 < 60 * t.scored
    ), '[]'::jsonb),
    'limitedTopics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subjectId', t.subject_id,
        'subjectSlug', s.slug,
        'topicId', t.topic_id,
        'topicName', t.topic_name,
        'scored', t.scored,
        'correct', t.correct,
        'accuracy', round(100.0 * t.correct / t.scored, 1)
      ) order by t.scored desc, s.name)
      from topics t
      join public.subjects s on s.id = t.subject_id
      where t.scored < 5
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_mode text := nullif(trim(coalesce(p_mode, 'all')), '');
  v_limit integer;
  v_offset integer;
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 10;
  elsif p_limit between 1 and 20 then
    v_limit := p_limit;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_offset is null then
    v_offset := 0;
  elsif p_offset between 0 and 100000 then
    v_offset := p_offset;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  with rows as (
    select
      a.id,
      a.subject_id,
      s.name as subject_name,
      s.slug as subject_slug,
      a.learning_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'instant'
        when a.learning_mode = 'mock' then 'end'
        else null
      end as feedback_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.submitted_at,
      a.percentage
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
  ),
  filtered as (
    select * from rows where v_mode is null or delivery = v_mode
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', v_limit,
    'offset', v_offset,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'subjectSlug', subject_slug,
        'learningMode', learning_mode,
        'feedbackMode', feedback_mode,
        'submittedAt', submitted_at,
        'percentage', percentage
      ) order by submitted_at desc, id desc)
      from (
        select * from filtered
        order by submitted_at desc, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

revoke all on function public.student_progress_summary() from public, anon;
grant execute on function public.student_progress_summary() to authenticated;

revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;

comment on function public.student_progress_summary() is
  'Active student only. Completed attempts stay split by mode. accuracy counts every scored or checked answer. assessment counts completed Past Papers and results-at-end Mocks only. No answer keys.';

comment on function public.student_progress_history(text, uuid, integer, integer) is
  'Active student only. One page of that student''s completed attempts. No answer keys.';
