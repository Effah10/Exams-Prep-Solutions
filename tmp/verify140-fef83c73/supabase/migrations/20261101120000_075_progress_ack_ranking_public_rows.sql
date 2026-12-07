-- 075: Split Progress sidebar ack from result-opened; include theory in ranking_public_rows.
-- Does not rewrite 071–074 scoring, release totals, or celebration.

-- ---------------------------------------------------------------------------
-- Progress badge vs history "opened" (two signals)
-- ---------------------------------------------------------------------------

alter table public.student_result_views
  add column if not exists progress_acknowledged_at timestamptz;

comment on column public.student_result_views.progress_acknowledged_at is
  'When Progress acknowledged this released result for the sidebar badge. Independent of viewed_at and celebrated_at.';
comment on column public.student_result_views.viewed_at is
  'When the student opened the result detail. Null keeps the history / Recent “new” indicator.';

-- Preserve stored state: prior Progress ack and opens both used viewed_at.
update public.student_result_views
set progress_acknowledged_at = viewed_at
where viewed_at is not null
  and progress_acknowledged_at is null;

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
  if v_attempt.learning_mode is distinct from 'past_paper' then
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
    set viewed_at = excluded.viewed_at,
        progress_acknowledged_at = coalesce(
          public.student_result_views.progress_acknowledged_at,
          excluded.progress_acknowledged_at
        );

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

-- Sidebar badge = released results not yet acknowledged on Progress (or opened).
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
    and ea.learning_mode = 'past_paper'
    and ea.status in ('submitted', 'auto_submitted')
    and v.progress_acknowledged_at is null
    and (
      (
        coalesce(ea.practice_setup ->> 'questionType', '') = 'theory'
        and exists (
          select 1 from public.theory_assessments ta
          where ta.attempt_id = ea.id and ta.status = 'marked'
        )
      )
      or (
        coalesce(ea.practice_setup ->> 'questionType', '') is distinct from 'theory'
        and ea.objective_score is not null
      )
    );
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
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt"
        from public.exam_attempts ea
        join public.subjects s on s.id = ea.subject_id
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.learning_mode = 'past_paper'
          and ea.status in ('submitted', 'auto_submitted')
          and v.progress_acknowledged_at is null
          and (
            (coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' and ta.attempt_id is not null)
            or (coalesce(ea.practice_setup ->> 'questionType', '') is distinct from 'theory' and ea.objective_score is not null)
          )
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last, ea.id desc
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_unread_result_notifications(integer) from public, anon;
grant execute on function public.student_unread_result_notifications(integer) to authenticated;

-- Acknowledge only loaded Progress notification IDs (never sets viewed_at / celebrated_at).
drop function if exists public.student_acknowledge_progress_results(uuid[]);

create function public.student_acknowledge_progress_results(p_attempt_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_id uuid;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
  v_attempt public.exam_attempts%rowtype;
  v_released boolean := false;
begin
  if p_attempt_ids is null or coalesce(cardinality(p_attempt_ids), 0) = 0 then
    return jsonb_build_object(
      'ok', true,
      'acknowledged', 0,
      'remaining', public.student_unread_result_count(),
      'acknowledgedAt', v_now
    );
  end if;

  foreach v_id in array p_attempt_ids
  loop
    if v_id is null then
      continue;
    end if;

    select * into v_attempt from public.exam_attempts where id = v_id and student_id = v_uid;
    if not found or v_attempt.learning_mode is distinct from 'past_paper'
       or v_attempt.status not in ('submitted', 'auto_submitted') then
      continue;
    end if;

    if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
      v_released := exists (
        select 1 from public.theory_assessments ta
        where ta.attempt_id = v_id and ta.status = 'marked'
      );
    else
      v_released := v_attempt.objective_score is not null;
    end if;
    if not v_released then
      continue;
    end if;

    insert into public.student_result_views (student_id, attempt_id, progress_acknowledged_at)
    values (v_uid, v_id, v_now)
    on conflict (student_id, attempt_id) do update
      set progress_acknowledged_at = coalesce(
        public.student_result_views.progress_acknowledged_at,
        excluded.progress_acknowledged_at
      );
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'acknowledged', v_count,
    'remaining', public.student_unread_result_count(),
    'acknowledgedAt', v_now
  );
end;
$$;

revoke all on function public.student_acknowledge_progress_results(uuid[]) from public, anon;
grant execute on function public.student_acknowledge_progress_results(uuid[]) to authenticated;

-- Subject Recent “New” stays tied to opened (viewed_at).
create or replace function public.student_subject_recent_results(p_subject_id uuid, p_limit integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
begin
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'results', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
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
          (v.viewed_at is null) as unread
        from public.exam_attempts ea
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.subject_id = p_subject_id
          and ea.learning_mode = 'past_paper'
          and ea.status in ('submitted', 'auto_submitted')
          and (
            (coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' and ta.attempt_id is not null)
            or (coalesce(ea.practice_setup ->> 'questionType', '') is distinct from 'theory' and ea.objective_score is not null)
          )
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_subject_recent_results(uuid, integer) from public, anon;
grant execute on function public.student_subject_recent_results(uuid, integer) to authenticated;

-- History: resultUnread = released past paper not yet opened.
create or replace function public.student_progress_history(
  p_mode text,
  p_subject_id uuid,
  p_limit integer,
  p_offset integer,
  p_hidden boolean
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
  v_hidden boolean := coalesce(p_hidden, false);
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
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
        a.learning_mode = 'past_paper'
        and a.status in ('submitted', 'auto_submitted')
        and v.viewed_at is null
        and (
          (coalesce(a.practice_setup ->> 'questionType', '') = 'theory' and ta.status = 'marked')
          or (coalesce(a.practice_setup ->> 'questionType', '') is distinct from 'theory' and a.objective_score is not null)
        )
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
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status,
        'resultUnread', result_unread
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

-- ---------------------------------------------------------------------------
-- Rankings: theory entries must count in ranking_public_rows (074 recorded them;
-- 050 still filtered objective only, producing 0 participants for theory cohorts).
-- ---------------------------------------------------------------------------

create or replace function public.ranking_public_rows(p_cohort_id uuid)
returns table (
  id uuid,
  student_id uuid,
  percentage numeric,
  display_nickname text,
  display_redacted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.student_id, e.percentage, e.display_nickname, e.display_redacted
  from public.ranking_entries e
  join public.profiles p on p.id = e.student_id
  join public.exam_attempts a on a.id = e.attempt_id
  where e.cohort_id = p_cohort_id
    and e.hidden_by_withdrawal = false
    and e.excluded_at is null
    and p.is_active = true
    and p.role = 'student'
    and a.status in ('submitted', 'auto_submitted')
    and a.learning_mode = 'past_paper'
    and coalesce(a.practice_setup ->> 'questionType', '') in ('objective', 'theory')
    and coalesce(a.practice_setup ->> 'questionType', '')
        is not distinct from coalesce(a.paper_snapshot ->> 'paperType', '')
    and (
      coalesce(a.practice_setup ->> 'questionType', '') = 'objective'
      or exists (
        select 1 from public.theory_assessments ta
        where ta.attempt_id = a.id and ta.status = 'marked'
      )
    )
    and not exists (
      select 1 from public.admin_student_deletion_requests d
      where d.student_id = e.student_id and d.status = 'pending'
    );
$$;

revoke all on function public.ranking_public_rows(uuid) from public, anon, authenticated;
