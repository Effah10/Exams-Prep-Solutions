-- 094: Unify Progress unread on viewed_at; newest-first history by release/submit time.
-- Loading Progress must not clear the badge. Opening a released result marks viewed once.

create or replace function public.student_unread_result_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_count integer := 0;
begin
  select count(*)::integer into v_count
  from public.exam_attempts ea
  left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
  where ea.student_id = v_uid
    and ea.learning_mode in ('past_paper', 'mock')
    and ea.status in ('submitted', 'auto_submitted')
    and v.viewed_at is null
    and public.student_result_is_released(ea);
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.student_unread_result_count() from public, anon;
grant execute on function public.student_unread_result_count() to authenticated;

create or replace function public.student_unread_result_notifications(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  return jsonb_build_object(
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
          s.name as "subjectName",
          s.slug as "subjectSlug",
          nullif(ea.paper_snapshot ->> 'title', '') as title,
          case
            when (ea.paper_snapshot ->> 'year') ~ '^[0-9]+$' then (ea.paper_snapshot ->> 'year')::integer
            else null
          end as year,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then 'theory'
            else 'objective'
          end as "paperType",
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.awarded_total
            else ea.objective_score
          end as awarded,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.maximum_total
            else ea.maximum_score
          end as maximum,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.percentage
            else ea.percentage
          end as percentage,
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt",
          ea.learning_mode as "learningMode"
        from public.exam_attempts ea
        join public.subjects s on s.id = ea.subject_id
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.learning_mode in ('past_paper', 'mock')
          and ea.status in ('submitted', 'auto_submitted')
          and v.viewed_at is null
          and public.student_result_is_released(ea)
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last, ea.id desc
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_unread_result_notifications(integer) from public, anon;
grant execute on function public.student_unread_result_notifications(integer) to authenticated;

create or replace function public.student_mark_result_viewed(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    if not exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = p_attempt_id and ta.status = 'marked'
    ) then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  else
    if v_attempt.status not in ('submitted', 'auto_submitted') or v_attempt.objective_score is null then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  end if;

  insert into public.student_result_views (student_id, attempt_id, viewed_at, progress_acknowledged_at)
  values (v_uid, p_attempt_id, v_now, v_now)
  on conflict (student_id, attempt_id) do update
    set viewed_at = coalesce(public.student_result_views.viewed_at, excluded.viewed_at),
        progress_acknowledged_at = coalesce(
          public.student_result_views.progress_acknowledged_at,
          excluded.progress_acknowledged_at
        );

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

comment on function public.student_mark_result_viewed(uuid) is
  'Records that the signed-in student opened a released past-paper or mock result. Idempotent.';

-- Keep acknowledge RPC for compatibility, but badge/notifications now use viewed_at.
-- Progress page visit must not call this to clear unread counts.

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 5,
  p_offset integer default 0,
  p_hidden boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_mode text;
  v_limit integer;
  v_offset integer;
  v_hidden boolean := coalesce(p_hidden, false);
  v_out jsonb;
begin
  if p_mode is null or p_mode = '' or p_mode = 'all' then
    v_mode := null;
  elsif p_mode in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    v_mode := p_mode;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 5;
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
      coalesce(
        case when ta.status = 'marked' then ta.assessed_at else null end,
        a.submitted_at
      ) as sort_at,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then a.percentage
        when ta.status = 'marked' then ta.percentage
        else null
      end as percentage,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then null
        when ta.status = 'marked' then 'marked'
        else 'awaiting'
      end as assessment_status,
      (
        a.learning_mode in ('past_paper', 'mock')
        and a.status in ('submitted', 'auto_submitted')
        and v.viewed_at is null
        and public.student_result_is_released(a)
      ) as result_unread
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (
        case
          when v_hidden then exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
          else not exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
        end
      )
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
        'sortAt', sort_at,
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status,
        'resultUnread', result_unread
      ) order by sort_at desc nulls last, id desc)
      from (
        select * from filtered
        order by sort_at desc nulls last, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 5,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.student_progress_history(p_mode, p_subject_id, p_limit, p_offset, false);
end;
$$;

revoke all on function public.student_progress_history(text, uuid, integer, integer, boolean) from public, anon;
revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer, boolean) to authenticated;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;
