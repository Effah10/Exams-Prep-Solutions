-- 074: Theory rankings, result celebration (separate from viewed), Progress new-results.
-- Does not rewrite 071–073 scoring or release totals.

-- ---------------------------------------------------------------------------
-- Result views: celebration is independent of Progress / Recent acknowledgement
-- ---------------------------------------------------------------------------

alter table public.student_result_views
  add column if not exists celebrated_at timestamptz;

-- viewed_at may be null when only celebration has been recorded.
alter table public.student_result_views
  alter column viewed_at drop not null;
alter table public.student_result_views
  alter column viewed_at drop default;

comment on column public.student_result_views.celebrated_at is
  'When the student result reveal was shown. Null means the celebration may still play once. Independent of viewed_at.';
comment on column public.student_result_views.viewed_at is
  'When the student acknowledged the result (opened it or Progress New results). Null keeps the Progress badge.';

create or replace function public.student_mark_result_viewed(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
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

  insert into public.student_result_views (student_id, attempt_id, viewed_at)
  values (v_uid, p_attempt_id, clock_timestamp())
  on conflict (student_id, attempt_id) do update
    set viewed_at = excluded.viewed_at;

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

-- Unread = released past-paper results without viewed_at (celebration alone must not clear the badge).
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
    and v.viewed_at is null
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

-- Consume celebration once when the reveal will render. Does not mark viewed.
create or replace function public.student_consume_result_celebration(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_released boolean := false;
  v_row public.student_result_views%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode is distinct from 'past_paper'
     or v_attempt.status not in ('submitted', 'auto_submitted') then
    return jsonb_build_object('ok', true, 'celebrate', false, 'attemptId', p_attempt_id);
  end if;

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    v_released := exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = p_attempt_id and ta.status = 'marked'
    );
  else
    v_released := v_attempt.objective_score is not null;
  end if;
  if not v_released then
    return jsonb_build_object('ok', true, 'celebrate', false, 'attemptId', p_attempt_id);
  end if;

  -- Atomic conditional upsert: concurrent acknowledgement must not steal the reveal.
  insert into public.student_result_views (student_id, attempt_id, celebrated_at)
  values (v_uid, p_attempt_id, v_now)
  on conflict (student_id, attempt_id) do update
    set celebrated_at = excluded.celebrated_at
    where public.student_result_views.celebrated_at is null
  returning * into v_row;

  if found then
    return jsonb_build_object('ok', true, 'celebrate', true, 'attemptId', p_attempt_id);
  end if;

  return jsonb_build_object('ok', true, 'celebrate', false, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_consume_result_celebration(uuid) from public, anon;
grant execute on function public.student_consume_result_celebration(uuid) to authenticated;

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
          and v.viewed_at is null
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

-- Acknowledge only the attempt IDs loaded for this Progress visit (never “ack everything”).
-- Drop first: CREATE OR REPLACE cannot remove a DEFAULT from an existing parameter.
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
    begin
      perform public.student_mark_result_viewed(v_id);
      v_count := v_count + 1;
    exception
      when others then
        null;
    end;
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

-- ---------------------------------------------------------------------------
-- Theory paper rankings (same paper + paper type; no cross-type merge)
-- ---------------------------------------------------------------------------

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
  v_paper_type text;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    return null;
  end if;
  v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
  if v_duration is null or v_attempt.exam_paper_id is null then
    return null;
  end if;
  v_paper_type := case
    when coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'theory' then 'theory'
    else 'objective'
  end;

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
  where aq.attempt_id = p_attempt_id;

  return encode(extensions.digest(convert_to((
    jsonb_build_object(
      'durationMinutes', v_duration,
      'paperId', v_attempt.exam_paper_id,
      'paperType', v_paper_type,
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
  v_type text;
  v_paper_type text;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  v_type := coalesce(v_attempt.practice_setup ->> 'questionType', '');
  v_paper_type := coalesce(v_attempt.paper_snapshot ->> 'paperType', '');

  if v_attempt.learning_mode is distinct from 'past_paper'
     or v_type not in ('objective', 'theory')
     or v_paper_type not in ('objective', 'theory')
     or v_type is distinct from v_paper_type
  then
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
    for update;
  exception
    when others then
      update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
      return;
  end;

  if v_part.student_id is null
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or (v_part.last_withdrawal_at is not null and v_attempt.started_at <= v_part.last_withdrawal_at)
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if v_problem is not null or v_hash is null then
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
  v_type text;
  v_paper_type text;
  v_assessment public.theory_assessments%rowtype;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.submitted_at is null then
    return false;
  end if;
  select launch_at into v_launch from public.ranking_settings where singleton;
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  v_type := coalesce(v_attempt.practice_setup ->> 'questionType', '');
  v_paper_type := coalesce(v_attempt.paper_snapshot ->> 'paperType', '');

  if v_attempt.learning_mode is distinct from 'past_paper'
     or v_type is distinct from v_paper_type
     or v_type not in ('objective', 'theory')
     or v_attempt.status not in ('submitted', 'auto_submitted')
     or v_attempt.ranking_opt_in is not true
     or v_attempt.ranking_nickname is null
     or v_attempt.ranking_conditions_hash is null
     or v_launch is null
     or v_attempt.started_at < v_launch
     or v_hash is null
     or v_hash is distinct from v_attempt.ranking_conditions_hash
     or v_duration is null
     or v_count < 1
  then
    return false;
  end if;

  if v_type = 'theory' then
    select * into v_assessment
    from public.theory_assessments
    where attempt_id = p_attempt_id and status = 'marked';
    if not found
       or v_assessment.awarded_total is null
       or v_assessment.maximum_total is null
       or v_assessment.maximum_total <= 0
       or v_assessment.percentage is null
       or v_attempt.objective_score is distinct from v_assessment.awarded_total
       or v_attempt.maximum_score is distinct from v_assessment.maximum_total
       or v_attempt.percentage is distinct from v_assessment.percentage
       or v_assessment.percentage is distinct from round((v_assessment.awarded_total / v_assessment.maximum_total) * 100, 2)
    then
      return false;
    end if;
    return true;
  end if;

  return v_attempt.percentage is not null
    and v_attempt.objective_score is not null
    and v_attempt.maximum_score is not null
    and v_attempt.maximum_score > 0
    and v_attempt.percentage = round((v_attempt.objective_score / v_attempt.maximum_score) * 100, 2);
end;
$$;

revoke all on function public.ranking_attempt_eligible(uuid) from public, anon, authenticated;

create or replace function public.ranking_sync_theory_scores(p_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assessment public.theory_assessments%rowtype;
begin
  select * into v_assessment
  from public.theory_assessments
  where attempt_id = p_attempt_id and status = 'marked';
  if not found
     or v_assessment.awarded_total is null
     or v_assessment.maximum_total is null
     or v_assessment.percentage is null
  then
    return false;
  end if;

  update public.exam_attempts
  set objective_score = v_assessment.awarded_total,
      maximum_score = v_assessment.maximum_total,
      percentage = v_assessment.percentage,
      updated_at = clock_timestamp()
  where id = p_attempt_id
    and coalesce(practice_setup ->> 'questionType', '') = 'theory';

  return found;
end;
$$;

-- Internal helper for release/finalise SECURITY DEFINER paths only.
-- Students must not call this RPC; ownership is not checked here.
revoke all on function public.ranking_sync_theory_scores(uuid) from public, anon, authenticated;
grant execute on function public.ranking_sync_theory_scores(uuid) to service_role;

create or replace function public.ranking_filters_json()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_subjects jsonb;
  v_papers jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('slug', slug, 'name', name) order by name), '[]'::jsonb)
    into v_subjects
  from (
    select distinct s.slug, s.name
    from public.exam_papers ep
    join public.subjects s on s.id = ep.subject_id
    where (ep.status = 'published' and ep.paper_type in ('objective', 'theory') and s.is_active)
       or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = ep.id)
  ) subjects;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', paper_id,
      'subjectSlug', subject_slug,
      'subjectName', subject_name,
      'title', title,
      'year', year,
      'paperType', paper_type,
      'cohorts', cohorts
    ) order by subject_name, year desc nulls last, title
  ), '[]'::jsonb)
  into v_papers
  from (
    select ep.id as paper_id, s.slug as subject_slug, s.name as subject_name, ep.title, ep.year,
      ep.paper_type,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'version', c.version_number,
          'durationMinutes', c.duration_minutes,
          'questionCount', c.question_count
        ) order by c.version_number)
        from public.ranking_cohorts c
        where c.exam_paper_id = ep.id
      ), '[]'::jsonb) as cohorts
    from public.exam_papers ep
    join public.subjects s on s.id = ep.subject_id
    where (ep.status = 'published' and ep.paper_type in ('objective', 'theory') and s.is_active)
       or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = ep.id)
  ) papers;

  return jsonb_build_object('subjects', v_subjects, 'papers', v_papers);
end;
$$;

revoke all on function public.ranking_filters_json() from public, anon, authenticated;

-- Patch student_ranking_page paper allow-list for theory (replace only the allowed check via recreate of the page function is heavy).
-- Instead wrap the allow condition by replacing the function body section through full recreate of student_ranking_page's gate —
-- read and recreate is large; use a small helper used by the page.

create or replace function public.ranking_paper_allowed(p_paper public.exam_papers, p_subject public.subjects)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_paper.status = 'published'
      and p_paper.paper_type in ('objective', 'theory')
      and p_subject.is_active)
    or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = p_paper.id);
$$;

revoke all on function public.ranking_paper_allowed(public.exam_papers, public.subjects) from public, anon, authenticated;

-- Repair freeze for theory attempts wrongly forced off (signature: opt_in false, nickname/hash null).
do $$
declare
  v_attempt record;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
begin
  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null then
    return;
  end if;

  for v_attempt in
    select a.*
    from public.exam_attempts a
    where a.learning_mode = 'past_paper'
      and coalesce(a.practice_setup ->> 'questionType', '') = 'theory'
      and coalesce(a.paper_snapshot ->> 'paperType', '') = 'theory'
      and a.ranking_opt_in is false
      and a.ranking_nickname is null
      and a.ranking_conditions_hash is null
      and a.started_at >= v_launch
  loop
    select * into v_part from public.student_ranking_participation where student_id = v_attempt.student_id;
    if v_part.student_id is null
       or v_part.participate is not true
       or v_part.withdrawn_at is not null
       or (v_part.last_withdrawal_at is not null and v_attempt.started_at <= v_part.last_withdrawal_at)
    then
      continue;
    end if;
    v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
    v_hash := public.ranking_conditions_hash(v_attempt.id);
    if v_problem is not null or v_hash is null then
      continue;
    end if;
    update public.exam_attempts
    set ranking_opt_in = true,
        ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
        ranking_conditions_hash = v_hash
    where id = v_attempt.id;
  end loop;
end;
$$;

-- Sync released theory totals onto attempts, then record rankings without duplicates.
do $$
declare
  v_id uuid;
begin
  for v_id in
    select ta.attempt_id
    from public.theory_assessments ta
    join public.exam_attempts a on a.id = ta.attempt_id
    where ta.status = 'marked'
      and coalesce(a.practice_setup ->> 'questionType', '') = 'theory'
  loop
    perform public.ranking_sync_theory_scores(v_id);
    perform public.ranking_try_record(v_id);
  end loop;
end;
$$;

-- student_ranking_page: allow published theory papers
create or replace function public.student_ranking_page(
  p_subject_slug text default null,
  p_paper_id uuid default null,
  p_cohort_id uuid default null,
  p_page integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 50);
  v_paper public.exam_papers%rowtype;
  v_subject public.subjects%rowtype;
  v_cohort public.ranking_cohorts%rowtype;
  v_entry public.ranking_entries%rowtype;
  v_participants integer := 0;
  v_average numeric;
  v_versions integer := 0;
  v_visibility text;
  v_higher integer := 0;
  v_at_least integer := 0;
  v_ready boolean := false;
  v_rows jsonb := '[]'::jsonb;
  v_podium jsonb := '[]'::jsonb;
  v_you jsonb := null;
  v_filters jsonb;
  v_allowed boolean := false;
  v_recent jsonb;
  v_pick uuid;
begin
  perform public.ranking_reconcile_owner();
  v_filters := public.ranking_filters_json();
  v_recent := public.ranking_recent_json(v_uid);

  -- Prefer the caller's paper. Otherwise open the latest personal board, then any published cohort paper.
  if p_paper_id is null then
    if v_recent is not null and (v_recent ->> 'paperId') is not null then
      v_pick := (v_recent ->> 'paperId')::uuid;
      if p_subject_slug is not null and btrim(p_subject_slug) <> ''
         and (v_recent ->> 'subjectSlug') is distinct from btrim(p_subject_slug) then
        v_pick := null;
      end if;
    end if;
    if v_pick is null then
      select p.id into v_pick
      from public.exam_papers p
      join public.subjects s on s.id = p.subject_id
      where exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = p.id)
        and (p_subject_slug is null or btrim(p_subject_slug) = '' or s.slug = btrim(p_subject_slug))
      order by p.year desc nulls last, p.updated_at desc, p.id
      limit 1;
    end if;
    p_paper_id := v_pick;
  end if;

  if p_paper_id is not null then
    select * into v_paper from public.exam_papers where id = p_paper_id;
    if found then
      select * into v_subject from public.subjects where id = v_paper.subject_id;
      v_allowed := (v_paper.status = 'published' and v_paper.paper_type in ('objective', 'theory') and v_subject.is_active)
        or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = v_paper.id);
      if p_subject_slug is not null and btrim(p_subject_slug) <> '' and v_subject.slug is distinct from btrim(p_subject_slug) then
        v_allowed := false;
      end if;
    end if;
  end if;

  if v_allowed then
    select count(*)::integer into v_versions from public.ranking_cohorts where exam_paper_id = v_paper.id;
    if p_cohort_id is not null then
      select * into v_cohort from public.ranking_cohorts where id = p_cohort_id and exam_paper_id = v_paper.id;
    end if;
    if v_cohort.id is null then
      select * into v_cohort
      from public.ranking_cohorts
      where exam_paper_id = v_paper.id
      order by version_number desc
      limit 1;
    end if;

    if v_cohort.id is not null then
      select count(*)::integer, avg(percentage)
        into v_participants, v_average
      from public.ranking_public_rows(v_cohort.id);
      v_ready := v_participants >= 5;

      if v_ready then
        select coalesce(jsonb_agg(jsonb_build_object(
          'entryId', id,
          'nickname', case when display_redacted then null else display_nickname end,
          'nicknameRedacted', display_redacted,
          'rank', place,
          'score', percentage,
          'isYou', is_you
        ) order by percentage desc, id), '[]'::jsonb)
        into v_rows
        from (
          select id, display_nickname, display_redacted, percentage, place, is_you
          from (
            select id, display_nickname, display_redacted, percentage,
                   rank() over (order by percentage desc) as place,
                   student_id = v_uid as is_you
            from public.ranking_public_rows(v_cohort.id)
          ) ranked
          order by percentage desc, id
          limit 20 offset (v_page - 1) * 20
        ) page;
      end if;

      if v_ready then
        select coalesce(jsonb_agg(jsonb_build_object(
          'rank', place,
          'more', greatest(members - least(members, 8), 0),
          'entries', entries
        ) order by place), '[]'::jsonb)
        into v_podium
        from (
          select g.place,
                 g.members,
                 coalesce((
                   select jsonb_agg(jsonb_build_object(
                     'entryId', slice.id,
                     'nickname', case when slice.display_redacted then null else slice.display_nickname end,
                     'nicknameRedacted', slice.display_redacted,
                     'rank', slice.place,
                     'score', slice.percentage,
                     'isYou', slice.is_you
                   ) order by slice.id)
                   from (
                     select r.id, r.display_nickname, r.display_redacted, r.percentage, r.place, r.is_you
                     from (
                       select id, percentage, display_nickname, display_redacted,
                              rank() over (order by percentage desc) as place,
                              student_id = v_uid as is_you
                       from public.ranking_public_rows(v_cohort.id)
                     ) r
                     where r.place = g.place
                     order by r.id
                     limit 8
                   ) slice
                 ), '[]'::jsonb) as entries
          from (
            select place, count(*)::integer as members
            from (
              select rank() over (order by percentage desc) as place
              from public.ranking_public_rows(v_cohort.id)
            ) places
            where place <= 3
            group by place
          ) g
        ) podium;
      end if;
    end if;

    select * into v_entry
    from public.ranking_entries
    where student_id = v_uid and exam_paper_id = v_paper.id;

    if found then
      v_visibility := public.ranking_entry_visibility(v_entry.id);
      if v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready then
        select count(*) filter (where percentage > v_entry.percentage)::integer,
               count(*) filter (where percentage >= v_entry.percentage)::integer
          into v_higher, v_at_least
        from public.ranking_public_rows(v_cohort.id);
      end if;
      v_you := jsonb_build_object(
        'entryId', v_entry.id,
        'nickname', case when v_entry.display_redacted then null else v_entry.display_nickname end,
        'nicknameRedacted', v_entry.display_redacted,
        'score', v_entry.percentage,
        'rank', case
          when v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready
          then 1 + v_higher else null end,
        'topPercent', case
          when v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready
          then ceil((100.0 * v_at_least) / v_participants)::integer else null end,
        'participants', v_participants,
        'average', v_average,
        'ready', v_ready and v_visibility = 'visible' and v_cohort.id is not null and v_entry.cohort_id = v_cohort.id,
        'visibility', v_visibility,
        'cohortId', v_entry.cohort_id,
        'version', (select version_number from public.ranking_cohorts where id = v_entry.cohort_id),
        'onThisCohort', v_cohort.id is not null and v_entry.cohort_id = v_cohort.id
      );
    end if;
  end if;

  return jsonb_build_object(
    'participation', public.ranking_participation_json(v_uid),
    'filters', v_filters,
    'recent', v_recent,
    'overview', public.ranking_overview_json(v_uid),
    'papers', public.ranking_papers_json(v_uid),
    'board', case when v_allowed then jsonb_build_object(
      'paperId', v_paper.id,
      'subjectSlug', v_subject.slug,
      'subjectName', v_subject.name,
      'title', v_paper.title,
      'paperType', v_paper.paper_type,
      'year', v_paper.year,
      'cohortId', v_cohort.id,
      'version', v_cohort.version_number,
      'versionCount', v_versions,
      'durationMinutes', coalesce(v_cohort.duration_minutes, v_paper.duration_minutes),
      'questionCount', coalesce(v_cohort.question_count, (
        select count(*)::integer from public.exam_paper_questions q where q.paper_id = v_paper.id
      )),
      'participants', v_participants,
      'average', v_average,
      'ready', v_ready,
      'page', v_page,
      'pageSize', 20,
      'total', v_participants,
      'podium', v_podium,
      'rows', v_rows,
      'you', v_you
    ) else null end
  );
end;
$$;

revoke all on function public.student_ranking_page(text, uuid, uuid, integer) from public, anon;
grant execute on function public.student_ranking_page(text, uuid, uuid, integer) to authenticated;

-- Hook theory release + manual finalise to sync scores and record rankings.
create or replace function public.theory_auto_try_release_attempt(
  p_attempt_id uuid,
  p_approver uuid,
  p_assume_satisfied uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ready boolean;
  v_approver uuid := p_approver;
  v_awarded numeric;
  v_maximum numeric;
  v_percentage numeric;
  v_now timestamptz := clock_timestamp();
begin
  if v_approver is null then
    select nullif(job.snapshot #>> '{guide,approvedBy}', '')::uuid into v_approver
    from public.theory_auto_jobs job
    where job.attempt_id = p_attempt_id
      and nullif(job.snapshot #>> '{guide,approvedBy}', '') is not null
    order by job.created_at
    limit 1;
  end if;
  if v_approver is null then
    return false;
  end if;
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_attempt_id and ta.status = 'marked'
  ) then
    return false;
  end if;

  select not exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and aq.id is distinct from p_assume_satisfied
      and not public.theory_auto_question_satisfied(aq.id)
  ) into v_ready;
  if not v_ready then
    return false;
  end if;

  v_maximum := public.theory_paper_structure_maximum(p_attempt_id);
  if v_maximum is null or v_maximum <= 0 then
    return false;
  end if;

  v_awarded := public.theory_paper_awarded_total(p_attempt_id);
  if v_awarded < 0 or v_awarded > v_maximum then
    return false;
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_approver,
      assessed_at = v_now,
      revision = revision + 1,
      updated_at = v_now
  where attempt_id = p_attempt_id and status = 'in_progress';
  if not found then
    return false;
  end if;
  perform public.admin_write_audit(
    v_approver,
    'auto_release_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'origin', 'automatic',
      'structureMaximum', true
    )
  );
  perform public.ranking_sync_theory_scores(p_attempt_id);
  perform public.ranking_try_record(p_attempt_id);
  return true;
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) to service_role;

create or replace function public.theory_auto_try_release_attempt(p_attempt_id uuid, p_approver uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.theory_auto_try_release_attempt(p_attempt_id, p_approver, null);
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid) to service_role;

create or replace function public.admin_finalise_theory_assessment(
  p_attempt_id uuid,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_issues jsonb;
  v_awarded numeric := 0;
  v_maximum numeric;
  v_percentage numeric;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;

  if found and v_assessment.status = 'marked' then
    perform public.ranking_sync_theory_scores(p_attempt_id);
    perform public.ranking_try_record(p_attempt_id);
    return jsonb_build_object(
      'changed', false,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at
    );
  end if;
  if p_expected_revision is distinct from coalesce(v_assessment.revision, 0) then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  v_issues := public.theory_assessment_issues(p_attempt_id);
  if jsonb_array_length(v_issues) > 0 or v_assessment.attempt_id is null then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = v_issues::text;
  end if;

  v_maximum := public.theory_paper_structure_maximum(p_attempt_id);
  select count(*)::integer into v_count
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id and aq.selected_for_submission;
  v_awarded := public.theory_paper_awarded_total(p_attempt_id);

  if v_maximum is null or v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = '[{"code":"total_inconsistent"}]';
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_uid,
      assessed_at = v_now,
      revision = revision + 1,
      updated_by = v_uid,
      updated_at = v_now
  where attempt_id = p_attempt_id
  returning * into v_assessment;

  perform public.admin_write_audit(
    v_uid,
    'finalise_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'studentId', v_attempt.student_id,
      'paperId', v_attempt.exam_paper_id,
      'questions', v_count,
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'structureMaximum', true
    )
  );

  perform public.ranking_sync_theory_scores(p_attempt_id);
  perform public.ranking_try_record(p_attempt_id);

  return jsonb_build_object(
    'changed', true,
    'revision', v_assessment.revision,
    'awardedTotal', v_awarded,
    'maximumTotal', v_maximum,
    'percentage', v_percentage,
    'assessedAt', v_now
  );
end;
$$;

revoke all on function public.admin_finalise_theory_assessment(uuid, bigint) from public, anon;
grant execute on function public.admin_finalise_theory_assessment(uuid, bigint) to authenticated;
