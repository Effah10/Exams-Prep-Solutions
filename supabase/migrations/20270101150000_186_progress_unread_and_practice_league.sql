-- 186: managing unread results on the Progress page, clearer objective and theory figures, and the Weekly Practice League.
-- Additive. No existing row is changed, and no attempt, answer, mark, ranking or payment is written by this migration.

-- ---------------------------------------------------------------------------
-- 1. Progress page
-- ---------------------------------------------------------------------------

-- Every unread released result at once, in one statement. Marks as read only: nothing is hidden or removed.
create function public.student_mark_all_results_viewed()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.student_learning_active_student(); v_now timestamptz := clock_timestamp(); v_marked integer;
begin
  insert into public.student_result_views (student_id, attempt_id, viewed_at, progress_acknowledged_at)
  select v_uid, a.id, v_now, v_now
  from public.exam_attempts a
  left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = a.id
  where a.student_id = v_uid and a.learning_mode in ('past_paper', 'mock') and a.status in ('submitted', 'auto_submitted')
    and v.viewed_at is null and public.student_result_is_released(a)
  on conflict (student_id, attempt_id) do update
    set viewed_at = coalesce(public.student_result_views.viewed_at, excluded.viewed_at),
        progress_acknowledged_at = coalesce(public.student_result_views.progress_acknowledged_at, excluded.progress_acknowledged_at);
  get diagnostics v_marked = row_count;
  return jsonb_build_object('marked', v_marked, 'remaining', public.student_unread_result_count());
end;
$$;

-- The history with a choice of view: 'all', 'hidden' or 'unread'. The unread view includes hidden attempts, so it
-- always lists exactly the results the sidebar counts. Full papers also report their theory part.
create function public.student_progress_history_view(p_mode text DEFAULT 'all'::text, p_subject_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 5, p_offset integer DEFAULT 0, p_view text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := public.student_learning_active_student();
  v_mode text;
  v_limit integer;
  v_offset integer;
  v_view text := coalesce(nullif(p_view, ''), 'all');
  v_out jsonb;
begin
  if v_view not in ('all', 'hidden', 'unread') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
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
      ) as result_unread,
      exists (
        select 1 from public.student_progress_hidden_attempts h
        where h.student_id = v_uid and h.attempt_id = a.id
      ) as hidden,
      coalesce(a.practice_setup ->> 'questionType', '') = 'mixed' and public.theory_marking_attempt_eligible(a) as theory_part,
      case when ta.status = 'marked' then ta.percentage end as theory_percentage
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
  ),
  filtered as (
    select * from rows
    where (v_mode is null or delivery = v_mode)
      and case v_view when 'unread' then result_unread when 'hidden' then hidden else not hidden end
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
        'resultUnread', result_unread,
        'hidden', hidden,
        'theoryPart', case when theory_part then jsonb_build_object(
          'status', case when theory_percentage is null then 'awaiting' else 'marked' end,
          'percentage', theory_percentage) end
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
$function$;

-- The previous signature stays for the application version that is live while this is applied.
create or replace function public.student_progress_history(p_mode text default 'all', p_subject_id uuid default null, p_limit integer default 5, p_offset integer default 0, p_hidden boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.student_progress_history_view(p_mode, p_subject_id, p_limit, p_offset, case when p_hidden then 'hidden' else 'all' end);
$$;

-- Full papers: the theory part now counts in the theory figures, and its questions are no longer counted as
-- unanswered objective questions.
create or replace function public.student_progress_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      a.status in ('submitted', 'auto_submitted') as completed,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory'
        or (coalesce(a.practice_setup ->> 'questionType', '') = 'mixed' and public.theory_marking_attempt_eligible(a)) as theory_part,
      coalesce(ta.status = 'marked', false) as theory_marked,
      ta.awarded_total,
      ta.maximum_total
    from public.exam_attempts a
    left join public.theory_assessments ta on ta.attempt_id = a.id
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
      and not att.theory
      and (att.completed or aa.checked_at is not null)
  ),
  unanswered as (
    select att.subject_id, count(*)::integer as unanswered
    from attempts att
    join public.attempt_questions aq on aq.attempt_id = att.id
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = v_uid
    where att.completed
      and not att.theory
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
      and (aa.id is null or aa.is_correct is null)
    group by att.subject_id
  ),
  theory as (
    select
      subject_id,
      count(*) filter (where theory_marked)::integer as assessed,
      count(*) filter (where not theory_marked)::integer as awaiting,
      coalesce(sum(awarded_total) filter (where theory_marked), 0) as awarded,
      coalesce(sum(maximum_total) filter (where theory_marked), 0) as maximum
    from attempts
    where completed and theory_part
    group by subject_id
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
      coalesce(u.unanswered, 0) as unanswered,
      coalesce(th.assessed, 0) as theory_assessed,
      coalesce(th.awaiting, 0) as theory_awaiting,
      coalesce(th.awarded, 0) as theory_awarded,
      coalesce(th.maximum, 0) as theory_maximum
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
    left join theory th on th.subject_id = s.id
    where coalesce(sc.scored, 0) > 0 or coalesce(u.unanswered, 0) > 0
      or coalesce(th.assessed, 0) > 0 or coalesce(th.awaiting, 0) > 0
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
      'pastPaper', (select count(*) from attempts where completed and delivery = 'past_paper' and not theory),
      'mockInstant', (select count(*) from attempts where completed and delivery = 'mock_instant'),
      'mockEnd', (select count(*) from attempts where completed and delivery = 'mock_end'),
      'theoryAssessed', (select count(*) from attempts where completed and theory and theory_marked)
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
    'theory', (
      select jsonb_build_object(
        'assessed', coalesce(sum(assessed), 0),
        'awaiting', coalesce(sum(awaiting), 0),
        'awarded', coalesce(sum(awarded), 0),
        'maximum', coalesce(sum(maximum), 0),
        'percentage', case when coalesce(sum(maximum), 0) = 0 then null else round(100.0 * sum(awarded) / sum(maximum), 1) end
      )
      from theory
    ),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'slug', slug, 'scored', scored, 'correct', correct, 'unanswered', unanswered,
        'accuracy', case when scored = 0 then null else round(100.0 * correct / scored, 1) end,
        'assessmentScored', assessment_scored,
        'assessmentCorrect', assessment_correct,
        'assessmentAccuracy', case when assessment_scored = 0 then null else round(100.0 * assessment_correct / assessment_scored, 1) end,
        'theoryAssessed', theory_assessed,
        'theoryAwaiting', theory_awaiting,
        'theoryAwarded', theory_awarded,
        'theoryMaximum', theory_maximum,
        'theoryPercentage', case when theory_maximum = 0 then null else round(100.0 * theory_awarded / theory_maximum, 1) end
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
$function$;

-- ---------------------------------------------------------------------------
-- 2. Weekly Practice League
--
-- Separate from the examination rankings: nothing here reads from or writes to ranking_entries
-- except to respect a nickname an administrator has already hidden. Points never touch marks.
-- Practice competitors live only in practice_league_competitors. They have no account, attempt,
-- answer, payment or ranking entry.
-- ---------------------------------------------------------------------------

create table public.practice_league_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  target_participants integer not null default 20 check (target_participants between 5 and 30),
  max_competitors integer not null default 19 check (max_competitors between 0 and 29),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.practice_league_settings (id) values (true);

create table public.practice_league_competitors (
  id uuid primary key default gen_random_uuid(),
  nickname text not null unique check (char_length(btrim(nickname)) between 2 and 20),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  avatar_seed integer not null check (avatar_seed >= 0),
  pace integer not null check (pace between 1 and 5),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.practice_league_competitors is
  'Simulated practice competitors for the weekly league. Never students, and always labelled in the app.';

create table public.practice_league_members (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null,
  removal_reason text
);

create table public.practice_league_placements (
  week_start date not null,
  student_id uuid not null references public.profiles(id) on delete cascade,
  league_no integer not null check (league_no >= 1),
  placed_at timestamptz not null default now(),
  primary key (week_start, student_id)
);
create index practice_league_placements_league_idx on public.practice_league_placements (week_start, league_no);
create index practice_league_placements_student_idx on public.practice_league_placements (student_id);

create table public.practice_league_points (
  attempt_id uuid primary key references public.exam_attempts(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  week_start date not null,
  earned_at timestamptz not null,
  points integer not null check (points between 0 and 200),
  reason text not null check (reason in ('scored', 'repeat', 'daily_limit', 'session_limit', 'too_few_answers', 'too_fast', 'blank')),
  created_at timestamptz not null default now()
);
comment on table public.practice_league_points is
  'One row per processed attempt, including attempts worth nothing, so an attempt can never score twice.';
create index practice_league_points_student_idx on public.practice_league_points (student_id, earned_at);

alter table public.practice_league_settings enable row level security;
alter table public.practice_league_competitors enable row level security;
alter table public.practice_league_members enable row level security;
alter table public.practice_league_placements enable row level security;
alter table public.practice_league_points enable row level security;
revoke all on public.practice_league_settings, public.practice_league_competitors, public.practice_league_members,
  public.practice_league_placements, public.practice_league_points from public, anon, authenticated;
grant select, insert, update, delete on public.practice_league_settings, public.practice_league_competitors, public.practice_league_members,
  public.practice_league_placements, public.practice_league_points to service_role;

insert into public.practice_league_competitors (nickname, country_code, avatar_seed, pace) values
  ('Comet Kofi', 'GH', 101, 5), ('Ada Atlas', 'NG', 102, 5), ('Quill Kamara', 'SL', 103, 4), ('Lamin Lyric', 'GM', 104, 4),
  ('Pepper Kollie', 'LR', 105, 4), ('Abena Abacus', 'GH', 106, 4), ('Tunde Tempo', 'NG', 107, 3), ('Maple Mensah', 'GH', 108, 3),
  ('Isatu Ink', 'SL', 109, 3), ('Fatou Focus', 'GM', 110, 3), ('Chalk Chidi', 'NG', 111, 3), ('Rocket Serwaa', 'GH', 112, 3),
  ('Sundial Sesay', 'SL', 113, 3), ('Bendu Breeze', 'LR', 114, 3), ('Yaw Yonder', 'GH', 115, 2), ('Ngozi Nova', 'NG', 116, 2),
  ('Musa Margin', 'GM', 117, 2), ('Efua Echo', 'GH', 118, 2), ('Orbit Okoro', 'NG', 119, 2), ('Pebble Conteh', 'SL', 120, 2),
  ('Garmai Glow', 'LR', 121, 2), ('Kwame Kite', 'GH', 122, 2), ('Zainab Zest', 'NG', 123, 1), ('Binta Beacon', 'GM', 124, 1),
  ('Akos Arrow', 'GH', 125, 1), ('Emeka Ember', 'NG', 126, 1), ('Marble Massa', 'LR', 127, 1), ('Hawa Harbour', 'SL', 128, 1),
  ('Nana Notebook', 'GH', 129, 1), ('Sola Spark', 'NG', 130, 1);

-- Weeks run from Monday 00:00 to Sunday 24:00, Ghana time (UTC all year).
create function public.practice_league_week(p_at timestamptz)
returns date language sql immutable set search_path = '' as $$
  select date_trunc('week', p_at at time zone 'UTC')::date;
$$;

-- A repeatable number from 0 to p_range - 1. The same text always gives the same number.
create function public.practice_league_hash(p_text text, p_range integer)
returns integer language sql immutable set search_path = '' as $$
  select (('x' || substr(md5(p_text), 1, 8))::bit(32)::bigint % greatest(p_range, 1))::integer;
$$;

-- What a practice competitor has by a moment in its week. It depends only on the competitor, the week and the
-- clock: never on a student, a page view or a stored value, and it can only rise during the week.
-- At most two short sessions a day, so even the quickest stays far below what a studying student can reach.
create function public.practice_league_competitor_points(p_id uuid, p_pace integer, p_week date, p_at timestamptz)
returns integer language sql immutable set search_path = '' as $$
  select coalesce(sum(10 + public.practice_league_hash(k || ':points', 6 * p_pace + 10)), 0)::integer
  from generate_series(0, 6) d
  cross join generate_series(1, 2) s
  cross join lateral (select p_id::text || ':' || p_week::text || ':' || d || ':' || s) keys(k)
  where public.practice_league_hash(k || ':active', 100) < 15 + 11 * p_pace
    and (p_week + d)::timestamp at time zone 'UTC'
      + make_interval(mins => 360 + public.practice_league_hash(k || ':time', 960)) <= p_at;
$$;

-- Who may appear. Consent is the student's own join after any withdrawal from the rankings.
create function public.practice_league_member_ok(p_student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.practice_league_members m
    join public.profiles p on p.id = m.student_id and p.role = 'student' and p.is_active
    join public.student_ranking_participation r on r.student_id = m.student_id and r.participate and r.withdrawn_at is null
      and r.nickname is not null
    where m.student_id = p_student and m.left_at is null and m.removed_at is null
      and m.joined_at > coalesce(r.last_withdrawal_at, '-infinity'::timestamptz)
      and not exists (select 1 from public.admin_student_deletion_requests d where d.student_id = m.student_id and d.status = 'pending'));
$$;

-- What one released attempt is worth before repeats and daily limits.
create function public.practice_league_attempt_value(p_attempt public.exam_attempts, out points integer, out reason text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_kind text := coalesce(p_attempt.practice_setup ->> 'questionType', 'objective');
  v_total integer := 0; v_answered integer := 0; v_correct integer := 0;
  v_theory numeric := 0; v_seconds integer; v_base integer;
begin
  points := 0;
  if v_kind <> 'theory' then
    select count(*), count(*) filter (where aa.is_correct is not null), count(*) filter (where aa.is_correct)
      into v_total, v_answered, v_correct
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = p_attempt.student_id
    where aq.attempt_id = p_attempt.id and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective';
  end if;
  if v_kind in ('theory', 'mixed') then
    select coalesce(ta.percentage, 0) into v_theory from public.theory_assessments ta
      where ta.attempt_id = p_attempt.id and ta.status = 'marked';
    v_theory := least(100, greatest(0, coalesce(v_theory, 0)));
  end if;
  if v_answered = 0 and v_theory = 0 then reason := 'blank'; return; end if;
  if v_theory = 0 and v_answered < 5 then reason := 'too_few_answers'; return; end if;
  -- Under four seconds an answer is clicking, not reading.
  v_seconds := greatest(0, coalesce(extract(epoch from p_attempt.submitted_at - p_attempt.started_at)::integer, 0));
  if v_theory = 0 and v_seconds < 4 * v_answered then reason := 'too_fast'; return; end if;

  v_base := case p_attempt.learning_mode when 'past_paper' then 30 when 'mock' then 25 else 10 end;
  if v_kind = 'theory' then
    points := round(v_base * least(1, v_theory / 50) + v_theory / 2);
  else
    -- Completion counts for the part answered, and only above the level guessing would reach.
    points := (case when v_correct * 10 >= v_answered * 3 or v_theory > 0
        then round(v_base * greatest(v_answered::numeric / greatest(v_total, 1), least(1, v_theory / 50))) else 0 end)
      + least(50, v_correct) + round(v_theory / 2);
  end if;
  points := least(150, greatest(0, points));
  reason := case when points > 0 then 'scored' else 'blank' end;
end;
$$;

-- Turns new released attempts into points, once each. Every rule is applied here, never from the browser.
-- Called when a league is read, so no scheduled job or polling is needed.
create function public.practice_league_sync(p_students uuid[], p_now timestamptz)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_week date := public.practice_league_week(p_now);
  v_start timestamptz := v_week::timestamp at time zone 'UTC';
  v_row record; v_points integer; v_reason text; v_done integer := 0; v_today integer; v_repeats integer; v_sessions integer;
begin
  -- A classmate's request is already bringing this same league up to date.
  if not pg_try_advisory_xact_lock(hashtext('eps-practice-league-sync'), hashtext(p_students::text)) then return 0; end if;
  for v_row in
    select a as attempt, greatest(a.submitted_at, ta.assessed_at) as earned_at
    from public.exam_attempts a
    left join public.theory_assessments ta on ta.attempt_id = a.id and ta.status = 'marked'
      and coalesce(a.practice_setup ->> 'questionType', '') in ('theory', 'mixed')
    where a.student_id = any(p_students)
      and a.status in ('submitted', 'auto_submitted')
      and a.learning_mode in ('learn', 'past_paper', 'mock')
      and a.submitted_at >= v_start - interval '30 days'
      and greatest(a.submitted_at, ta.assessed_at) >= v_start
      and greatest(a.submitted_at, ta.assessed_at) <= p_now
      and not exists (select 1 from public.practice_league_points x where x.attempt_id = a.id)
      and public.student_result_is_released(a)
    order by 2, a.id
    limit 500
  loop
    select v.points, v.reason into v_points, v_reason from public.practice_league_attempt_value(v_row.attempt) v;
    if v_points > 0 and (v_row.attempt).exam_paper_id is not null then
      -- The same paper again within four weeks: half once, then nothing.
      select count(*) into v_repeats from public.practice_league_points x
        join public.exam_attempts a on a.id = x.attempt_id
        where x.student_id = (v_row.attempt).student_id and x.points > 0
          and a.exam_paper_id = (v_row.attempt).exam_paper_id and x.earned_at > v_row.earned_at - interval '28 days';
      if v_repeats = 1 then v_points := v_points / 2; v_reason := 'repeat';
      elsif v_repeats > 1 then v_points := 0; v_reason := 'repeat'; end if;
    elsif v_points > 0 then
      -- Practice and mock sessions: three a day for each subject.
      select count(*) into v_sessions from public.practice_league_points x
        join public.exam_attempts a on a.id = x.attempt_id
        where x.student_id = (v_row.attempt).student_id and x.points > 0 and a.exam_paper_id is null
          and a.subject_id = (v_row.attempt).subject_id
          and (x.earned_at at time zone 'UTC')::date = (v_row.earned_at at time zone 'UTC')::date;
      if v_sessions >= 3 then v_points := 0; v_reason := 'session_limit'; end if;
    end if;
    if v_points > 0 then
      select coalesce(sum(x.points), 0) into v_today from public.practice_league_points x
        where x.student_id = (v_row.attempt).student_id
          and (x.earned_at at time zone 'UTC')::date = (v_row.earned_at at time zone 'UTC')::date;
      if v_today + v_points > 200 then v_points := greatest(0, 200 - v_today); v_reason := 'daily_limit'; end if;
    end if;
    insert into public.practice_league_points (attempt_id, student_id, week_start, earned_at, points, reason)
    values ((v_row.attempt).id, (v_row.attempt).student_id, v_week, v_row.earned_at, v_points, v_reason)
    on conflict (attempt_id) do nothing;
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;

-- The league the signed-in student is in this week, or a preview of practice competitors for everyone else.
-- No student id, name, school or email leaves this function.
create function public.student_practice_league()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_now timestamptz := clock_timestamp();
  v_week date := public.practice_league_week(v_now);
  v_start timestamptz := v_week::timestamp at time zone 'UTC';
  v_before timestamptz := v_now - interval '24 hours';
  v_set public.practice_league_settings%rowtype;
  v_member public.practice_league_members%rowtype;
  v_joined boolean; v_league integer; v_students uuid[] := '{}'; v_rows jsonb;
begin
  select * into v_set from public.practice_league_settings where id;
  if not coalesce(v_set.enabled, false) then return jsonb_build_object('enabled', false); end if;
  select * into v_member from public.practice_league_members where student_id = v_uid;
  v_joined := public.practice_league_member_ok(v_uid);

  if v_joined then
    select league_no into v_league from public.practice_league_placements where week_start = v_week and student_id = v_uid;
    if v_league is null then
      perform pg_advisory_xact_lock(hashtext('eps-practice-league-place'));
      -- The first league with room this week. Thirty students is a full league.
      select coalesce(min(n), 1) into v_league from generate_series(1, 1 + coalesce(
        (select max(league_no) from public.practice_league_placements where week_start = v_week), 0)) n
        where (select count(*) from public.practice_league_placements p where p.week_start = v_week and p.league_no = n) < 30;
      insert into public.practice_league_placements (week_start, student_id, league_no) values (v_week, v_uid, v_league)
        on conflict (week_start, student_id) do nothing;
    end if;
    select coalesce(array_agg(p.student_id), '{}') into v_students from public.practice_league_placements p
      where p.week_start = v_week and p.league_no = v_league and public.practice_league_member_ok(p.student_id);
    perform public.practice_league_sync(v_students, v_now);
  end if;

  with students as (
    select m.id as student_id, m.country_code, r.nickname,
      exists (select 1 from public.ranking_entries e where e.student_id = m.id and e.display_redacted
        and lower(e.display_nickname) = lower(r.nickname)) as hidden_name,
      coalesce((select sum(x.points) from public.practice_league_points x
        where x.student_id = m.id and x.week_start = v_week), 0)::integer as points,
      coalesce((select sum(x.points) from public.practice_league_points x
        where x.student_id = m.id and x.week_start = v_week and x.earned_at <= v_before), 0)::integer as points_before,
      (select max(x.earned_at) from public.practice_league_points x
        where x.student_id = m.id and x.week_start = v_week and x.points > 0) as reached_at
    from unnest(v_students) s(id)
    join public.profiles m on m.id = s.id
    join public.student_ranking_participation r on r.student_id = m.id
  ),
  competitors as (
    select c.id, c.nickname, c.country_code, c.avatar_seed, c.pace
    from public.practice_league_competitors c
    where c.active
    order by public.practice_league_hash(c.id::text || v_week::text || coalesce(v_league, 0)::text, 1000000), c.id
    -- Every student who takes part replaces one practice competitor.
    limit least(v_set.max_competitors, greatest(0, v_set.target_participants - cardinality(v_students)))
  ),
  everyone as (
    select md5('eps-league:' || v_week::text || ':' || student_id::text) as row_key, false as practice,
      case when hidden_name then null else nickname end as nickname, country_code,
      public.practice_league_hash('avatar:' || student_id::text, 100000) as avatar_seed,
      points, points_before, reached_at, student_id = v_uid as is_you
    from students
    union all
    select md5('eps-league:' || v_week::text || ':' || id::text), true, nickname, country_code, avatar_seed,
      public.practice_league_competitor_points(id, pace, v_week, v_now),
      public.practice_league_competitor_points(id, pace, v_week, v_before), null, false
    from competitors
  ),
  ranked as (
    -- On equal points a student is always placed above a practice competitor.
    select *, row_number() over (order by points desc, practice, reached_at nulls last, row_key) as position,
      row_number() over (order by points_before desc, practice, reached_at nulls last, row_key) as position_before
    from everyone
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', row_key, 'practice', practice, 'nickname', nickname, 'countryCode', country_code, 'avatarSeed', avatar_seed,
      'points', points, 'position', position, 'isYou', is_you,
      'change', case when v_before <= v_start then null else position_before - position end
    ) order by position), '[]'::jsonb) into v_rows
  from ranked;

  return jsonb_build_object(
    'enabled', true,
    'joined', v_joined,
    'removed', v_member.removed_at is not null,
    'hasNickname', exists (select 1 from public.student_ranking_participation r where r.student_id = v_uid
      and r.participate and r.withdrawn_at is null and r.nickname is not null),
    'weekStart', v_week,
    'resetsAt', v_start + interval '7 days',
    'serverTime', v_now,
    'todayPoints', case when v_joined then (select coalesce(sum(x.points), 0) from public.practice_league_points x
      where x.student_id = v_uid and (x.earned_at at time zone 'UTC')::date = (v_now at time zone 'UTC')::date) end,
    'dailyLimit', 200,
    'rows', v_rows);
end;
$$;

create function public.student_join_practice_league()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.student_learning_active_student();
begin
  if not exists (select 1 from public.practice_league_settings where id and enabled) then
    raise exception 'LEAGUE_DISABLED' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.student_ranking_participation r where r.student_id = v_uid and r.participate
      and r.withdrawn_at is null and r.nickname is not null) then
    raise exception 'LEAGUE_NICKNAME_REQUIRED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.practice_league_members where student_id = v_uid and removed_at is not null) then
    raise exception 'LEAGUE_REMOVED' using errcode = 'P0001';
  end if;
  insert into public.practice_league_members (student_id, joined_at) values (v_uid, clock_timestamp())
  on conflict (student_id) do update set joined_at = clock_timestamp(), left_at = null;
  return jsonb_build_object('joined', true);
end;
$$;

create function public.student_leave_practice_league()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.student_learning_active_student();
begin
  -- Points and placements stay, so leaving and joining again cannot reset a limit or change leagues.
  update public.practice_league_members set left_at = clock_timestamp() where student_id = v_uid and left_at is null;
  return jsonb_build_object('joined', false);
end;
$$;

-- Administration. Same permission as the examination rankings, and every change is audited.
create function public.admin_practice_league_overview()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_now timestamptz := clock_timestamp();
  v_week date := public.practice_league_week(v_now);
  v_set public.practice_league_settings%rowtype;
begin
  select * into v_set from public.practice_league_settings where id;
  return jsonb_build_object(
    'enabled', v_set.enabled, 'targetParticipants', v_set.target_participants, 'maxCompetitors', v_set.max_competitors,
    'updatedAt', v_set.updated_at, 'weekStart', v_week,
    'memberCount', (select count(*) from public.practice_league_members m where public.practice_league_member_ok(m.student_id)),
    'activeThisWeek', (select count(*) from public.practice_league_placements where week_start = v_week),
    'leaguesThisWeek', (select count(distinct league_no) from public.practice_league_placements where week_start = v_week),
    'competitors', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nickname', c.nickname, 'countryCode', c.country_code,
        'avatarSeed', c.avatar_seed, 'pace', c.pace, 'active', c.active,
        'points', public.practice_league_competitor_points(c.id, c.pace, v_week, v_now)) order by c.pace desc, c.nickname), '[]'::jsonb)
      from public.practice_league_competitors c),
    'members', (select coalesce(jsonb_agg(to_jsonb(x) order by x."removed" desc, x.points desc, x.nickname), '[]'::jsonb) from (
      select m.student_id as "studentId", r.nickname, p.country_code as "countryCode", m.removed_at is not null as removed,
        m.removal_reason as "removalReason",
        coalesce((select sum(l.points) from public.practice_league_points l where l.student_id = m.student_id and l.week_start = v_week), 0) as points,
        (select count(*) from public.practice_league_points l where l.student_id = m.student_id and l.week_start = v_week and l.points = 0) as "unscored"
      from public.practice_league_members m
      join public.profiles p on p.id = m.student_id
      left join public.student_ranking_participation r on r.student_id = m.student_id
      where m.removed_at is not null or public.practice_league_member_ok(m.student_id)
      order by m.removed_at is not null desc, 6 desc limit 50) x));
end;
$$;

create function public.admin_save_practice_league(p_enabled boolean, p_target integer, p_max_competitors integer, p_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.admin_ranking_require(); v_old public.practice_league_settings%rowtype;
begin
  if p_enabled is null or p_target is null or p_max_competitors is null
    or p_target not between 5 and 30 or p_max_competitors not between 0 and 29 then
    raise exception 'LEAGUE_BAD_REQUEST' using errcode = '22023';
  end if;
  select * into v_old from public.practice_league_settings where id for update;
  if v_old.updated_at is distinct from p_updated_at then raise exception 'LEAGUE_CONFLICT' using errcode = 'P0001'; end if;
  update public.practice_league_settings set enabled = p_enabled, target_participants = p_target,
    max_competitors = p_max_competitors, updated_at = clock_timestamp(), updated_by = v_actor where id;
  perform public.admin_write_audit(v_actor, 'save_practice_league', 'practice_league_settings', null, jsonb_build_object(
    'from', jsonb_build_object('enabled', v_old.enabled, 'target', v_old.target_participants, 'maxCompetitors', v_old.max_competitors),
    'to', jsonb_build_object('enabled', p_enabled, 'target', p_target, 'maxCompetitors', p_max_competitors)));
  return jsonb_build_object('enabled', p_enabled);
end;
$$;

create function public.admin_set_practice_competitor(p_id uuid, p_active boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.admin_ranking_require();
begin
  if p_active is null then raise exception 'LEAGUE_BAD_REQUEST' using errcode = '22023'; end if;
  update public.practice_league_competitors set active = p_active, updated_at = clock_timestamp()
    where id = p_id and active is distinct from p_active;
  if not found then raise exception 'LEAGUE_UNCHANGED' using errcode = 'P0001'; end if;
  perform public.admin_write_audit(v_actor, 'set_practice_competitor', 'practice_league_competitor', p_id, jsonb_build_object('active', p_active));
  return jsonb_build_object('active', p_active);
end;
$$;

create function public.admin_set_practice_league_member(p_student_id uuid, p_removed boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.admin_ranking_require(); v_reason text := public.admin_ranking_reason(p_reason);
begin
  if p_removed is null then raise exception 'LEAGUE_BAD_REQUEST' using errcode = '22023'; end if;
  update public.practice_league_members set
    removed_at = case when p_removed then clock_timestamp() end,
    removed_by = case when p_removed then v_actor end,
    removal_reason = case when p_removed then v_reason end
  where student_id = p_student_id and (removed_at is not null) is distinct from p_removed;
  if not found then raise exception 'LEAGUE_UNCHANGED' using errcode = 'P0001'; end if;
  perform public.admin_write_audit(v_actor, case when p_removed then 'remove_practice_league_member' else 'restore_practice_league_member' end,
    'student', p_student_id, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('removed', p_removed);
end;
$$;

revoke all on function public.practice_league_week(timestamptz), public.practice_league_hash(text, integer),
  public.practice_league_competitor_points(uuid, integer, date, timestamptz), public.practice_league_member_ok(uuid),
  public.practice_league_attempt_value(public.exam_attempts), public.practice_league_sync(uuid[], timestamptz)
  from public, anon, authenticated;
revoke all on function public.student_mark_all_results_viewed(), public.student_progress_history_view(text, uuid, integer, integer, text),
  public.student_practice_league(), public.student_join_practice_league(), public.student_leave_practice_league(),
  public.admin_practice_league_overview(), public.admin_save_practice_league(boolean, integer, integer, timestamptz),
  public.admin_set_practice_competitor(uuid, boolean), public.admin_set_practice_league_member(uuid, boolean, text)
  from public, anon;
grant execute on function public.student_mark_all_results_viewed(), public.student_progress_history_view(text, uuid, integer, integer, text),
  public.student_practice_league(), public.student_join_practice_league(), public.student_leave_practice_league(),
  public.admin_practice_league_overview(), public.admin_save_practice_league(boolean, integer, integer, timestamptz),
  public.admin_set_practice_competitor(uuid, boolean), public.admin_set_practice_league_member(uuid, boolean, text)
  to authenticated;
