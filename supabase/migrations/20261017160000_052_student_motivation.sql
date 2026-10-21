-- 052 Student motivation: streaks, weekly study goals, initial achievements.
-- Independent of academic rankings and exam scores. Apply after 050 then 051.
-- Prospective only from launch_at — per-answer evidence must be on/after launch.
-- Skips permanently ineligible attempts for reconcile; 3s lock_timeout on locked ops.

-- ---------------------------------------------------------------------------
-- Settings and profile timezone
-- ---------------------------------------------------------------------------

create table public.motivation_settings (
  id smallint primary key default 1 check (id = 1),
  launch_at timestamptz not null,
  rule_version text not null default 'motivation-v1',
  weekly_goal_days integer not null default 5 check (weekly_goal_days = 5),
  created_at timestamptz not null default now()
);

comment on table public.motivation_settings is
  'Singleton motivation rules. launch_at is when prospective credit begins.';

insert into public.motivation_settings (id, launch_at, rule_version)
values (1, clock_timestamp(), 'motivation-v1');

alter table public.profiles
  add column if not exists study_timezone text;

comment on column public.profiles.study_timezone is
  'Optional IANA study timezone for motivation day/week boundaries. Null means Africa/Accra. Validated by student_set_study_timezone (CHECK cannot use pg_timezone_names subquery).';

-- ---------------------------------------------------------------------------
-- Credit and achievement tables
-- ---------------------------------------------------------------------------

create table public.motivation_session_credits (
  attempt_id uuid primary key references public.exam_attempts (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  learning_mode text not null,
  delivery text not null,
  qualifying_answers integer not null check (qualifying_answers >= 5),
  activity_at timestamptz not null,
  activity_day date not null,
  study_timezone text not null,
  week_start date not null,
  rule_version text not null,
  created_at timestamptz not null default now()
);

comment on table public.motivation_session_credits is
  'One row per qualifying completed objective session. activity_day is frozen in study_timezone.';

create index motivation_session_credits_student_day_idx
  on public.motivation_session_credits (student_id, activity_day desc);

create index motivation_session_credits_student_week_idx
  on public.motivation_session_credits (student_id, week_start desc);

create table public.motivation_day_credits (
  student_id uuid not null references public.profiles (id) on delete cascade,
  activity_day date not null,
  study_timezone text not null,
  first_attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  rule_version text not null,
  created_at timestamptz not null default now(),
  primary key (student_id, activity_day)
);

comment on table public.motivation_day_credits is
  'Distinct local study days for streaks and weekly goals. Max one row per student per activity_day.';

create table public.motivation_question_credits (
  student_id uuid not null references public.profiles (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  first_attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  rule_version text not null,
  created_at timestamptz not null default now(),
  primary key (student_id, question_id)
);

comment on table public.motivation_question_credits is
  'Distinct objective question IDs answered in qualifying sessions for the 100-questions badge.';

create table public.student_achievements (
  student_id uuid not null references public.profiles (id) on delete cascade,
  badge_key text not null check (
    badge_key in ('first_session', 'seven_day_streak', 'hundred_questions', 'consistency_bronze')
  ),
  earned_at timestamptz not null,
  rule_version text not null,
  metadata jsonb not null default '{}'::jsonb,
  primary key (student_id, badge_key)
);

comment on table public.student_achievements is
  'Persistent motivation badges. Awards are retry-safe and never rewrite earned_at.';

-- Terminal non-credit outcomes so reconcile does not re-scan the same ineligible attempts forever.
create table public.motivation_session_skips (
  attempt_id uuid primary key references public.exam_attempts (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (
    reason in ('insufficient_answers', 'before_launch', 'not_objective', 'unsupported_mode')
  ),
  qualifying_answers integer not null default 0 check (qualifying_answers >= 0),
  rule_version text not null,
  created_at timestamptz not null default now()
);

comment on table public.motivation_session_skips is
  'Permanently ineligible completed attempts for the current motivation rules. Excluded from reconcile batches.';

create index motivation_session_skips_student_idx
  on public.motivation_session_skips (student_id, created_at desc);

alter table public.motivation_settings enable row level security;
alter table public.motivation_session_credits enable row level security;
alter table public.motivation_day_credits enable row level security;
alter table public.motivation_question_credits enable row level security;
alter table public.student_achievements enable row level security;
alter table public.motivation_session_skips enable row level security;

create policy motivation_settings_select_authenticated
  on public.motivation_settings for select to authenticated
  using (true);

create policy motivation_session_credits_select_own
  on public.motivation_session_credits for select to authenticated
  using (student_id = (select auth.uid()));

create policy motivation_day_credits_select_own
  on public.motivation_day_credits for select to authenticated
  using (student_id = (select auth.uid()));

create policy motivation_question_credits_select_own
  on public.motivation_question_credits for select to authenticated
  using (student_id = (select auth.uid()));

create policy student_achievements_select_own
  on public.student_achievements for select to authenticated
  using (student_id = (select auth.uid()));

create policy motivation_session_skips_select_own
  on public.motivation_session_skips for select to authenticated
  using (student_id = (select auth.uid()));

revoke all on table public.motivation_settings from public, anon;
revoke all on table public.motivation_session_credits from public, anon;
revoke all on table public.motivation_day_credits from public, anon;
revoke all on table public.motivation_question_credits from public, anon;
revoke all on table public.student_achievements from public, anon;
revoke all on table public.motivation_session_skips from public, anon;
grant select on table public.motivation_settings to authenticated;
grant select on table public.motivation_session_credits to authenticated;
grant select on table public.motivation_day_credits to authenticated;
grant select on table public.motivation_question_credits to authenticated;
grant select on table public.student_achievements to authenticated;
grant select on table public.motivation_session_skips to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.motivation_set_lock_timeout()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('lock_timeout', '3s', true);
end;
$$;

revoke all on function public.motivation_set_lock_timeout() from public, anon, authenticated;

create or replace function public.motivation_default_timezone()
returns text
language sql
immutable
as $$
  select 'Africa/Accra'::text;
$$;

create or replace function public.motivation_resolve_timezone(p_student_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  select nullif(trim(study_timezone), '') into v_tz
  from public.profiles
  where id = p_student_id;
  if v_tz is null or not exists (select 1 from pg_timezone_names z where z.name = v_tz) then
    return public.motivation_default_timezone();
  end if;
  return v_tz;
end;
$$;

revoke all on function public.motivation_resolve_timezone(uuid) from public, anon, authenticated;

create or replace function public.motivation_local_day(p_at timestamptz, p_tz text)
returns date
language sql
stable
as $$
  select (p_at at time zone p_tz)::date;
$$;

create or replace function public.motivation_week_start(p_day date)
returns date
language sql
immutable
as $$
  -- Monday-start week. date_trunc('week') is ISO Monday in PostgreSQL.
  select date_trunc('week', p_day::timestamp)::date;
$$;

create or replace function public.motivation_delivery(p_attempt public.exam_attempts)
returns text
language sql
immutable
as $$
  select case
    when p_attempt.learning_mode = 'learn' then 'learn'
    when p_attempt.learning_mode = 'past_paper' then 'past_paper'
    when p_attempt.learning_mode = 'mock'
         and coalesce(p_attempt.practice_setup ->> 'feedbackMode', 'end') = 'instant'
      then 'mock_instant'
    when p_attempt.learning_mode = 'mock' then 'mock_end'
    else 'other'
  end;
$$;

create or replace function public.motivation_is_checked_delivery(p_delivery text)
returns boolean
language sql
immutable
as $$
  select p_delivery in ('learn', 'mock_instant');
$$;

-- Qualifying objective answers for an attempt. Only post-launch answer evidence counts.
create or replace function public.motivation_qualifying_answers(p_attempt_id uuid)
returns table (
  qualifying_count integer,
  activity_at timestamptz,
  question_ids uuid[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_delivery text;
  v_checked boolean;
  v_launch timestamptz;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    return;
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'objective' then
    qualifying_count := 0;
    activity_at := null;
    question_ids := array[]::uuid[];
    return next;
    return;
  end if;

  v_delivery := public.motivation_delivery(v_attempt);
  if v_delivery = 'other' then
    qualifying_count := 0;
    activity_at := null;
    question_ids := array[]::uuid[];
    return next;
    return;
  end if;

  select launch_at into v_launch from public.motivation_settings where id = 1;
  if v_launch is null then
    qualifying_count := 0;
    activity_at := null;
    question_ids := array[]::uuid[];
    return next;
    return;
  end if;

  v_checked := public.motivation_is_checked_delivery(v_delivery);

  return query
  with answers as (
    select
      aq.question_id,
      case
        when v_checked then aa.checked_at
        else aa.answered_at
      end as evidence_at
    from public.attempt_questions aq
    join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
      and (
        case
          when v_checked then (
            aa.checked_at is not null
            and aa.checked_at >= v_launch
          )
          else (
            aa.answered_at is not null
            and aa.answered_at >= v_launch
            and nullif(aa.selection_snapshot ->> 'optionId', '') is not null
          )
        end
      )
  )
  select
    count(*)::integer,
    max(evidence_at),
    coalesce(array_agg(distinct question_id), array[]::uuid[])
  from answers;
end;
$$;

revoke all on function public.motivation_qualifying_answers(uuid) from public, anon, authenticated;

create or replace function public.motivation_compute_streaks(p_student_id uuid, p_today date)
returns table (current_streak integer, best_streak integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days date[];
  v_day date;
  v_prev date;
  v_run integer := 0;
  v_best integer := 0;
  v_current integer := 0;
  v_latest date;
begin
  select coalesce(array_agg(d.activity_day order by d.activity_day), array[]::date[])
  into v_days
  from public.motivation_day_credits d
  where d.student_id = p_student_id;

  if coalesce(cardinality(v_days), 0) = 0 then
    current_streak := 0;
    best_streak := 0;
    return next;
    return;
  end if;

  v_latest := v_days[cardinality(v_days)];
  foreach v_day in array v_days
  loop
    if v_prev is null or v_day = v_prev + 1 then
      v_run := v_run + 1;
    else
      v_run := 1;
    end if;
    if v_run > v_best then
      v_best := v_run;
    end if;
    v_prev := v_day;
  end loop;

  if v_latest = p_today or v_latest = p_today - 1 then
    v_current := 0;
    v_prev := null;
    for i in reverse cardinality(v_days)..1 loop
      v_day := v_days[i];
      if v_prev is null then
        if v_day = p_today or v_day = p_today - 1 then
          v_current := 1;
          v_prev := v_day;
        else
          exit;
        end if;
      elsif v_day = v_prev - 1 then
        v_current := v_current + 1;
        v_prev := v_day;
      else
        exit;
      end if;
    end loop;
  else
    v_current := 0;
  end if;

  current_streak := v_current;
  best_streak := v_best;
  return next;
end;
$$;

revoke all on function public.motivation_compute_streaks(uuid, date) from public, anon, authenticated;

create or replace function public.motivation_week_days_met(p_student_id uuid, p_week_start date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.motivation_day_credits d
  where d.student_id = p_student_id
    and d.activity_day >= p_week_start
    and d.activity_day < p_week_start + 7;
$$;

revoke all on function public.motivation_week_days_met(uuid, date) from public, anon, authenticated;

create or replace function public.motivation_award_badge(
  p_student_id uuid,
  p_badge text,
  p_rule_version text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.student_achievements (student_id, badge_key, earned_at, rule_version, metadata)
  values (p_student_id, p_badge, clock_timestamp(), p_rule_version, coalesce(p_metadata, '{}'::jsonb))
  on conflict (student_id, badge_key) do nothing;
end;
$$;

revoke all on function public.motivation_award_badge(uuid, text, text, jsonb) from public, anon, authenticated;

create or replace function public.motivation_evaluate_badges(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_goal integer;
  v_tz text;
  v_today date;
  v_streaks record;
  v_sessions integer;
  v_questions integer;
  v_week date;
  v_prev date;
  v_met integer;
  v_prev_met integer;
begin
  select rule_version, weekly_goal_days into v_rule, v_goal
  from public.motivation_settings where id = 1;
  v_tz := public.motivation_resolve_timezone(p_student_id);
  v_today := public.motivation_local_day(clock_timestamp(), v_tz);

  select count(*)::integer into v_sessions
  from public.motivation_session_credits
  where student_id = p_student_id;
  if v_sessions >= 1 then
    perform public.motivation_award_badge(p_student_id, 'first_session', v_rule,
      jsonb_build_object('sessions', v_sessions));
  end if;

  select * into v_streaks from public.motivation_compute_streaks(p_student_id, v_today);
  if v_streaks.best_streak >= 7 or v_streaks.current_streak >= 7 then
    perform public.motivation_award_badge(p_student_id, 'seven_day_streak', v_rule,
      jsonb_build_object('bestStreak', v_streaks.best_streak, 'currentStreak', v_streaks.current_streak));
  end if;

  select count(*)::integer into v_questions
  from public.motivation_question_credits
  where student_id = p_student_id;
  if v_questions >= 100 then
    perform public.motivation_award_badge(p_student_id, 'hundred_questions', v_rule,
      jsonb_build_object('distinctQuestions', v_questions));
  end if;

  -- Consistency Bronze: two consecutive completed calendar weeks each meeting the five-day goal.
  -- The current week is excluded until its Sunday has passed (today > week_start + 6).
  v_week := public.motivation_week_start(v_today);
  v_prev := v_week - 7;
  if v_today > v_prev + 6 then
    v_met := public.motivation_week_days_met(p_student_id, v_prev);
    v_prev_met := public.motivation_week_days_met(p_student_id, v_prev - 7);
    if v_met >= v_goal and v_prev_met >= v_goal then
      perform public.motivation_award_badge(p_student_id, 'consistency_bronze', v_rule,
        jsonb_build_object('weeks', jsonb_build_array(v_prev - 7, v_prev), 'goalDays', v_goal));
    end if;
  end if;

  -- Also recognise any older consecutive completed pair already stored as day credits.
  if exists (
    select 1
    from (
      select public.motivation_week_start(d.activity_day) as week_start,
             count(*)::integer as days_met
      from public.motivation_day_credits d
      where d.student_id = p_student_id
        and public.motivation_week_start(d.activity_day) <= v_prev
      group by 1
      having count(*) >= v_goal
    ) w
    join (
      select public.motivation_week_start(d.activity_day) as week_start,
             count(*)::integer as days_met
      from public.motivation_day_credits d
      where d.student_id = p_student_id
        and public.motivation_week_start(d.activity_day) <= v_prev
      group by 1
      having count(*) >= v_goal
    ) w2 on w2.week_start = w.week_start + 7
  ) then
    perform public.motivation_award_badge(p_student_id, 'consistency_bronze', v_rule,
      jsonb_build_object('goalDays', v_goal));
  end if;
end;
$$;

revoke all on function public.motivation_evaluate_badges(uuid) from public, anon, authenticated;

create or replace function public.motivation_mark_skip(
  p_attempt_id uuid,
  p_student_id uuid,
  p_reason text,
  p_qualifying_answers integer,
  p_rule_version text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.motivation_session_skips (
    attempt_id, student_id, reason, qualifying_answers, rule_version
  ) values (
    p_attempt_id,
    p_student_id,
    p_reason,
    greatest(coalesce(p_qualifying_answers, 0), 0),
    p_rule_version
  )
  on conflict (attempt_id) do nothing;
end;
$$;

revoke all on function public.motivation_mark_skip(uuid, uuid, text, integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Record a completed attempt (idempotent)
-- ---------------------------------------------------------------------------

create or replace function public.motivation_record_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_launch timestamptz;
  v_rule text;
  v_goal integer;
  v_delivery text;
  v_q record;
  v_tz text;
  v_activity_at timestamptz;
  v_day date;
  v_week date;
  v_qid uuid;
begin
  perform public.motivation_set_lock_timeout();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  select launch_at, rule_version, weekly_goal_days into v_launch, v_rule, v_goal
  from public.motivation_settings where id = 1 for share;

  if v_attempt.submitted_at is null then
    return jsonb_build_object('status', 'not_completed');
  end if;

  if v_attempt.status not in ('submitted', 'auto_submitted') then
    return jsonb_build_object('status', 'not_completed');
  end if;

  if exists (select 1 from public.motivation_session_credits c where c.attempt_id = p_attempt_id) then
    perform public.motivation_evaluate_badges(v_attempt.student_id);
    return jsonb_build_object('status', 'already_recorded', 'attemptId', p_attempt_id);
  end if;

  if exists (select 1 from public.motivation_session_skips s where s.attempt_id = p_attempt_id) then
    return jsonb_build_object('status', 'already_skipped', 'attemptId', p_attempt_id);
  end if;

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'objective' then
    perform public.motivation_mark_skip(p_attempt_id, v_attempt.student_id, 'not_objective', 0, v_rule);
    return jsonb_build_object('status', 'not_objective');
  end if;

  v_delivery := public.motivation_delivery(v_attempt);
  if v_delivery = 'other' then
    perform public.motivation_mark_skip(p_attempt_id, v_attempt.student_id, 'unsupported_mode', 0, v_rule);
    return jsonb_build_object('status', 'unsupported_mode');
  end if;

  -- Counts only answers whose evidence timestamp is on/after launch_at.
  select * into v_q from public.motivation_qualifying_answers(p_attempt_id);
  if v_q.qualifying_count is null or v_q.qualifying_count < 5 or v_q.activity_at is null then
    perform public.motivation_mark_skip(
      p_attempt_id,
      v_attempt.student_id,
      'insufficient_answers',
      coalesce(v_q.qualifying_count, 0),
      v_rule
    );
    return jsonb_build_object(
      'status', 'insufficient_answers',
      'qualifyingAnswers', coalesce(v_q.qualifying_count, 0)
    );
  end if;

  -- Activity evidence comes from post-launch answer timestamps, not lazy expiry finalisation time.
  v_activity_at := v_q.activity_at;
  if v_attempt.expires_at is not null and v_activity_at > v_attempt.expires_at then
    v_activity_at := v_attempt.expires_at;
  end if;

  if v_activity_at < v_launch then
    perform public.motivation_mark_skip(p_attempt_id, v_attempt.student_id, 'before_launch', v_q.qualifying_count, v_rule);
    return jsonb_build_object('status', 'before_launch');
  end if;

  v_tz := public.motivation_resolve_timezone(v_attempt.student_id);
  v_day := public.motivation_local_day(v_activity_at, v_tz);
  v_week := public.motivation_week_start(v_day);

  insert into public.motivation_session_credits (
    attempt_id, student_id, learning_mode, delivery, qualifying_answers,
    activity_at, activity_day, study_timezone, week_start, rule_version
  ) values (
    p_attempt_id, v_attempt.student_id, v_attempt.learning_mode::text, v_delivery, v_q.qualifying_count,
    v_activity_at, v_day, v_tz, v_week, v_rule
  );

  insert into public.motivation_day_credits (
    student_id, activity_day, study_timezone, first_attempt_id, rule_version
  ) values (
    v_attempt.student_id, v_day, v_tz, p_attempt_id, v_rule
  )
  on conflict (student_id, activity_day) do nothing;

  -- Distinct question credits only from post-launch qualifying answers.
  if v_q.question_ids is not null then
    foreach v_qid in array v_q.question_ids
    loop
      insert into public.motivation_question_credits (
        student_id, question_id, first_attempt_id, rule_version
      ) values (
        v_attempt.student_id, v_qid, p_attempt_id, v_rule
      )
      on conflict (student_id, question_id) do nothing;
    end loop;
  end if;

  perform public.motivation_evaluate_badges(v_attempt.student_id);

  return jsonb_build_object(
    'status', 'recorded',
    'attemptId', p_attempt_id,
    'activityDay', v_day,
    'qualifyingAnswers', v_q.qualifying_count,
    'timezone', v_tz
  );
exception
  when lock_not_available then
    -- Transient; do not mark skip. Caller (try_record / reconcile / summary) must not lose exam work.
    return jsonb_build_object('status', 'busy', 'attemptId', p_attempt_id);
  when unique_violation then
    perform public.motivation_evaluate_badges(v_attempt.student_id);
    return jsonb_build_object('status', 'already_recorded', 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.motivation_record_attempt(uuid) from public, anon, authenticated;

create or replace function public.motivation_try_record(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.motivation_record_attempt(p_attempt_id);
exception
  when others then
    return;
end;
$$;

revoke all on function public.motivation_try_record(uuid) from public, anon, authenticated;

create or replace function public.student_reconcile_motivation()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_result jsonb;
  v_done integer := 0;
  v_skipped integer := 0;
  v_busy integer := 0;
begin
  if v_uid is null then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.role = 'student' and p.is_active
  ) then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;

  perform public.motivation_set_lock_timeout();
  for v_row in
    select a.id
    from public.exam_attempts a
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and a.submitted_at is not null
      and coalesce(a.practice_setup ->> 'questionType', '') = 'objective'
      and a.learning_mode in ('learn', 'mock', 'past_paper')
      and not exists (
        select 1 from public.motivation_session_credits c where c.attempt_id = a.id
      )
      and not exists (
        select 1 from public.motivation_session_skips s where s.attempt_id = a.id
      )
    order by a.submitted_at, a.id
    limit 50
  loop
    begin
      v_result := public.motivation_record_attempt(v_row.id);
      if v_result->>'status' = 'recorded' then
        v_done := v_done + 1;
      elsif v_result->>'status' = 'busy' then
        v_busy := v_busy + 1;
      elsif v_result->>'status' in (
        'insufficient_answers', 'before_launch', 'not_objective', 'unsupported_mode', 'already_skipped'
      ) then
        v_skipped := v_skipped + 1;
      end if;
    exception
      when lock_not_available then
        v_busy := v_busy + 1;
      when others then
        null;
    end;
  end loop;

  begin
    perform public.motivation_evaluate_badges(v_uid);
  exception
    when lock_not_available then
      null;
    when others then
      null;
  end;

  return jsonb_build_object(
    'reconciled', v_done,
    'skipped', v_skipped,
    'busy', v_busy
  );
end;
$$;

revoke all on function public.student_reconcile_motivation() from public, anon;
grant execute on function public.student_reconcile_motivation() to authenticated;

-- ---------------------------------------------------------------------------
-- Dashboard summary
-- ---------------------------------------------------------------------------

create or replace function public.student_motivation_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rule text;
  v_goal integer;
  v_tz text;
  v_today date;
  v_week date;
  v_streaks record;
  v_days_met integer;
  v_questions integer;
  v_sessions integer;
  v_badges jsonb;
  v_next jsonb;
  v_progress numeric;
  v_badge_key text;
  v_earned boolean;
  v_order text[] := array['first_session', 'seven_day_streak', 'hundred_questions', 'consistency_bronze'];
  v_item jsonb;
  v_list jsonb := '[]'::jsonb;
  v_need integer;
  v_have integer;
  v_prev_week date;
  v_prev_met integer;
  v_curr_met integer;
begin
  if v_uid is null then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.role = 'student' and p.is_active
  ) then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;

  -- Quiet retry for missed hooks; failures must not block the dashboard read.
  begin
    perform public.student_reconcile_motivation();
  exception
    when others then
      null;
  end;

  select rule_version, weekly_goal_days into v_rule, v_goal
  from public.motivation_settings where id = 1;
  v_tz := public.motivation_resolve_timezone(v_uid);
  v_today := public.motivation_local_day(clock_timestamp(), v_tz);
  v_week := public.motivation_week_start(v_today);
  select * into v_streaks from public.motivation_compute_streaks(v_uid, v_today);
  v_days_met := public.motivation_week_days_met(v_uid, v_week);
  select count(*)::integer into v_questions from public.motivation_question_credits where student_id = v_uid;
  select count(*)::integer into v_sessions from public.motivation_session_credits where student_id = v_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
    'key', a.badge_key,
    'earnedAt', a.earned_at,
    'ruleVersion', a.rule_version
  ) order by a.earned_at), '[]'::jsonb)
  into v_badges
  from public.student_achievements a
  where a.student_id = v_uid;

  v_next := null;
  foreach v_badge_key in array v_order
  loop
    v_earned := exists (
      select 1 from public.student_achievements a
      where a.student_id = v_uid and a.badge_key = v_badge_key
    );
    if v_badge_key = 'first_session' then
      v_have := least(v_sessions, 1);
      v_need := 1;
    elsif v_badge_key = 'seven_day_streak' then
      v_have := least(greatest(v_streaks.current_streak, v_streaks.best_streak), 7);
      v_need := 7;
    elsif v_badge_key = 'hundred_questions' then
      v_have := least(v_questions, 100);
      v_need := 100;
    else
      v_prev_week := v_week - 7;
      v_curr_met := public.motivation_week_days_met(v_uid, v_week);
      v_prev_met := public.motivation_week_days_met(v_uid, v_prev_week);
      v_have := (case when v_prev_met >= v_goal then 1 else 0 end)
             + (case when v_curr_met >= v_goal then 1 else 0 end);
      v_need := 2;
    end if;

    v_item := jsonb_build_object(
      'key', v_badge_key,
      'state', case when v_earned then 'earned' when v_have > 0 then 'in_progress' else 'locked' end,
      'have', v_have,
      'need', v_need
    );
    v_list := v_list || jsonb_build_array(v_item);

    if v_next is null and not v_earned then
      v_next := v_item || jsonb_build_object(
        'progress', case when v_need <= 0 then 0 else least(1, v_have::numeric / v_need::numeric) end
      );
    end if;
  end loop;

  if v_next is null then
    v_next := jsonb_build_object('key', null, 'state', 'complete', 'have', 4, 'need', 4, 'progress', 1);
  end if;

  v_progress := case when v_goal <= 0 then 0 else least(1, v_days_met::numeric / v_goal::numeric) end;

  return jsonb_build_object(
    'available', true,
    'ruleVersion', v_rule,
    'timezone', v_tz,
    'timezoneIsDefault', v_tz = public.motivation_default_timezone()
      and not exists (
        select 1 from public.profiles p
        where p.id = v_uid and nullif(trim(p.study_timezone), '') is not null
      ),
    'currentStreak', v_streaks.current_streak,
    'bestStreak', v_streaks.best_streak,
    'weeklyGoal', jsonb_build_object(
      'targetDays', v_goal,
      'daysMet', v_days_met,
      'progress', v_progress,
      'weekStart', v_week,
      'labelKind', 'days'
    ),
    'nextBadge', v_next,
    'badges', v_list,
    'earned', v_badges,
    'stats', jsonb_build_object(
      'qualifyingSessions', v_sessions,
      'distinctQuestions', v_questions
    )
  );
end;
$$;

revoke all on function public.student_motivation_summary() from public, anon;
grant execute on function public.student_motivation_summary() to authenticated;

create or replace function public.student_set_study_timezone(p_timezone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := nullif(trim(p_timezone), '');
begin
  if v_uid is null then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.role = 'student' and p.is_active
  ) then
    raise exception 'MOTIVATION_FORBIDDEN' using errcode = '42501';
  end if;

  if v_tz is not null and not exists (select 1 from pg_timezone_names z where z.name = v_tz) then
    raise exception 'MOTIVATION_BAD_TIMEZONE' using errcode = '22023';
  end if;

  perform public.motivation_set_lock_timeout();
  -- Lock the profile row so concurrent timezone writes fail fast instead of waiting unboundedly.
  perform 1 from public.profiles where id = v_uid for update;

  -- Preference change affects future credits only. Past activity_day rows stay frozen.
  update public.profiles
  set study_timezone = v_tz, updated_at = clock_timestamp()
  where id = v_uid;

  if v_tz is null then
    return jsonb_build_object(
      'timezone', public.motivation_default_timezone(),
      'isDefault', true
    );
  end if;

  return jsonb_build_object('timezone', v_tz, 'isDefault', false);
exception
  when lock_not_available then
    raise exception 'MOTIVATION_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_set_study_timezone(text) from public, anon;
grant execute on function public.student_set_study_timezone(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Hook completion paths (failures must not undo exam scores)
-- ---------------------------------------------------------------------------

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

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    perform public.student_learning_close_theory(p_attempt_id, p_status, p_reason);
    return;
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

  if v_attempt.learning_mode = 'past_paper'
     and coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
  then
    perform public.ranking_try_record(p_attempt_id);
  end if;

  perform public.motivation_try_record(p_attempt_id);
end;
$$;

revoke all on function public.student_learning_score(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;

create or replace function public.student_submit_objective_practice(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.student_submit_objective_practice(uuid) from public, anon;
grant execute on function public.student_submit_objective_practice(uuid) to authenticated;

comment on function public.motivation_record_attempt(uuid) is
  'Credits a qualifying objective Learn/Mock/Past Paper session for streaks, weekly goals and badges. Idempotent on attempt_id.';
comment on function public.student_motivation_summary() is
  'Student dashboard motivation strip and achievements. Does not expose other students or affect rankings.';
comment on function public.student_set_study_timezone(text) is
  'Sets the student study timezone for future motivation credits. Past activity_day values are never rewritten.';
