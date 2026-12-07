-- 048: First personalised revision plan (deterministic, Learn-backed).
-- Unapplied; edit in place is allowed. Answer keys never enter plan payloads.
--
-- Recommendation rules (documented for the product):
-- 1. Weak topic: at least 5 objective scored/checked answers from frozen
--    question_snapshot topicId, accuracy below 60%. Theory is excluded.
-- 2. Order weak topics by ascending accuracy, then scored desc, subject name,
--    topic name. Prefer practise-available topics with a live objective pool.
-- 3. Fill remaining slots (up to 3 active) with general subject Learn practice
--    from the student's pinned subjects; if none are pinned, active subjects
--    with a published objective pool, ordered by name. Topic is null so
--    questions without topics remain reachable.
-- 4. Recommended question count is the largest of 5/10/15/20 that fits the
--    eligible pool, or the pool size when it is below 5.
-- 5. An activity is complete only when its linked Learn attempt is submitted
--    or auto_submitted. Starting is not completion; completion is not mastery.
-- 6. Ordinary plan loads never re-open a topic/subject that already has a
--    completed activity on this plan. Explicit refresh may recommend again when
--    evidence still warrants practice. Refresh replaces ready/unavailable slots
--    only; in_progress and completed rows are preserved.
-- 7. Start/resume always rechecks entitlement. New starts also recheck live
--    content availability. Resuming a frozen linked Learn attempt keeps the
--    existing Learn contract (snapshots stay usable; live pool withdrawal does
--    not invent a conflicting resume rule).
-- 8. Lock order is plan then activity. Public locking RPCs use a 3s lock_timeout.

create table if not exists public.student_revision_plans (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint student_revision_plans_one_per_student unique (student_id)
);

create table if not exists public.student_revision_plan_activities (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_revision_plans (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  kind text not null check (kind in ('weak_topic', 'general_subject')),
  subject_id uuid not null references public.subjects (id),
  topic_id uuid references public.topics (id),
  evidence_scored integer,
  evidence_correct integer,
  evidence_accuracy numeric(5, 1),
  recommended_count integer not null check (recommended_count between 1 and 50),
  status text not null check (status in ('ready', 'in_progress', 'completed', 'unavailable')),
  attempt_id uuid references public.exam_attempts (id),
  start_request_id uuid,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint student_revision_plan_activities_weak_topic
    check (kind <> 'weak_topic' or topic_id is not null),
  constraint student_revision_plan_activities_general
    check (kind <> 'general_subject' or topic_id is null),
  constraint student_revision_plan_activities_attempt_unique
    unique (attempt_id),
  constraint student_revision_plan_activities_start_request_unique
    unique (student_id, start_request_id)
);

create index if not exists student_revision_plan_activities_plan_status_idx
  on public.student_revision_plan_activities (plan_id, status, position);

create index if not exists student_revision_plan_activities_student_idx
  on public.student_revision_plan_activities (student_id, status);

alter table public.student_revision_plans enable row level security;
alter table public.student_revision_plan_activities enable row level security;

drop policy if exists student_revision_plans_select_own on public.student_revision_plans;
create policy student_revision_plans_select_own
  on public.student_revision_plans
  for select
  to authenticated
  using (student_id = auth.uid());

drop policy if exists student_revision_plan_activities_select_own on public.student_revision_plan_activities;
create policy student_revision_plan_activities_select_own
  on public.student_revision_plan_activities
  for select
  to authenticated
  using (student_id = auth.uid());

-- Default privileges in some environments grant ALL to authenticated; revoke writes explicitly.
revoke all on table public.student_revision_plans from public, anon, authenticated;
revoke all on table public.student_revision_plan_activities from public, anon, authenticated;
grant select on table public.student_revision_plans to authenticated;
grant select on table public.student_revision_plan_activities to authenticated;

create or replace function public.revision_plan_actor()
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
    raise exception 'REVISION_FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.revision_plan_actor() from public, anon, authenticated;

create or replace function public.revision_plan_set_lock_timeout()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('lock_timeout', '3s', true);
end;
$$;

revoke all on function public.revision_plan_set_lock_timeout() from public, anon, authenticated;

create or replace function public.revision_objective_pool_count(
  p_subject_id uuid,
  p_topic_id uuid
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.questions q
  left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.subject_id = p_subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and (q.topic_id is null or t.is_active = true)
    and (p_topic_id is null or q.topic_id = p_topic_id)
    and (select count(*) from public.question_options qo where qo.question_id = q.id) >= 2
    and (
      select count(*) from public.question_options qo
      where qo.question_id = q.id and qo.is_correct = true
    ) = 1;
$$;

revoke all on function public.revision_objective_pool_count(uuid, uuid) from public, anon, authenticated;

create or replace function public.revision_recommended_count(p_available integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_available is null or p_available <= 0 then 0
    when p_available >= 20 then 20
    when p_available >= 15 then 15
    when p_available >= 10 then 10
    when p_available >= 5 then 5
    else p_available
  end;
$$;

revoke all on function public.revision_recommended_count(integer) from public, anon;
grant execute on function public.revision_recommended_count(integer) to authenticated;

-- True when an exam_attempts row is a compatible Learn practice attempt for this activity.
create or replace function public.revision_attempt_matches_activity(
  p_attempt public.exam_attempts,
  p_activity public.student_revision_plan_activities
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    p_attempt.student_id is not distinct from p_activity.student_id
    and p_attempt.mode = 'practice'
    and coalesce(p_attempt.learning_mode, 'learn') = 'learn'
    and p_attempt.exam_id is null
    and p_attempt.subject_id is not distinct from p_activity.subject_id
    and p_attempt.practice_setup is not null
    and coalesce(p_attempt.practice_setup ->> 'questionType', '') = 'objective'
    and coalesce((p_attempt.practice_setup ->> 'untimed')::boolean, false) is true
    and (
      (
        p_activity.topic_id is null
        and coalesce(p_attempt.practice_setup ->> 'topicId', '') = ''
      )
      or (
        p_activity.topic_id is not null
        and (p_attempt.practice_setup ->> 'topicId')
          ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and (p_attempt.practice_setup ->> 'topicId')::uuid = p_activity.topic_id
      )
    );
$$;

revoke all on function public.revision_attempt_matches_activity(public.exam_attempts, public.student_revision_plan_activities)
  from public, anon, authenticated;

create or replace function public.revision_plan_sync_completions(p_plan_id uuid, p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.student_revision_plan_activities a
  set
    status = 'completed',
    completed_at = coalesce(a.completed_at, ea.submitted_at, clock_timestamp()),
    updated_at = clock_timestamp()
  from public.exam_attempts ea
  where a.plan_id = p_plan_id
    and a.student_id = p_student_id
    and a.attempt_id = ea.id
    and ea.student_id = p_student_id
    and a.status in ('ready', 'in_progress', 'unavailable')
    and ea.status in ('submitted', 'auto_submitted')
    and ea.mode = 'practice'
    and coalesce(ea.learning_mode, 'learn') = 'learn'
    and public.revision_attempt_matches_activity(ea, a);
end;
$$;

revoke all on function public.revision_plan_sync_completions(uuid, uuid) from public, anon, authenticated;

create or replace function public.revision_plan_fill(
  p_plan_id uuid,
  p_student_id uuid,
  p_replace_ready boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open integer;
  v_slot smallint;
  v_rec record;
  -- Ordinary loads exclude completed history to avoid endless repeats.
  -- Explicit refresh may re-recommend a still-weak topic/subject.
  v_block_statuses text[] := case
    when p_replace_ready then array['ready', 'in_progress', 'unavailable']
    else array['ready', 'in_progress', 'unavailable', 'completed']
  end;
begin
  if p_replace_ready then
    delete from public.student_revision_plan_activities a
    where a.plan_id = p_plan_id
      and a.student_id = p_student_id
      and a.status in ('ready', 'unavailable')
      and a.attempt_id is null;
  end if;

  select count(*)::integer into v_open
  from public.student_revision_plan_activities a
  where a.plan_id = p_plan_id
    and a.student_id = p_student_id
    and a.status in ('ready', 'in_progress', 'unavailable');

  if v_open >= 3 then
    return;
  end if;

  for v_rec in
    with scored as (
      select
        att.subject_id,
        case
          when (aq.question_snapshot ->> 'topicId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (aq.question_snapshot ->> 'topicId')::uuid
          else null
        end as topic_id,
        nullif(aq.question_snapshot ->> 'topicName', '') as topic_name,
        aa.is_correct
      from public.exam_attempts att
      join public.attempt_questions aq on aq.attempt_id = att.id
      join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = p_student_id
      where att.student_id = p_student_id
        and aa.is_correct is not null
        and coalesce(att.practice_setup ->> 'questionType', '') is distinct from 'theory'
        and (
          att.status in ('submitted', 'auto_submitted')
          or aa.checked_at is not null
        )
    ),
    topics as (
      select
        s.subject_id,
        s.topic_id,
        max(s.topic_name) as topic_name,
        count(*)::integer as scored,
        count(*) filter (where s.is_correct)::integer as correct
      from scored s
      where s.topic_id is not null
      group by s.subject_id, s.topic_id
    ),
    weak as (
      select
        t.subject_id,
        t.topic_id,
        coalesce(t.topic_name, topic.name) as topic_name,
        t.scored,
        t.correct,
        round(100.0 * t.correct / t.scored, 1) as accuracy,
        public.revision_objective_pool_count(t.subject_id, t.topic_id) as available_count
      from topics t
      join public.subjects subject on subject.id = t.subject_id and subject.is_active
      join public.topics topic on topic.id = t.topic_id and topic.subject_id = t.subject_id and topic.is_active
      where t.scored >= 5
        and t.correct * 100 < 60 * t.scored
        and not exists (
          select 1
          from public.student_revision_plan_activities a
          where a.plan_id = p_plan_id
            and a.student_id = p_student_id
            and a.topic_id = t.topic_id
            and a.status = any (v_block_statuses)
        )
      order by (100.0 * t.correct / t.scored), t.scored desc, subject.name, coalesce(t.topic_name, topic.name), t.topic_id
    )
    select *
    from weak
    where available_count > 0
    limit greatest(0, 3 - v_open)
  loop
    select min(slot) into v_slot
    from generate_series(1, 3) as slot
    where not exists (
      select 1
      from public.student_revision_plan_activities a
      where a.plan_id = p_plan_id
        and a.student_id = p_student_id
        and a.status in ('ready', 'in_progress', 'unavailable')
        and a.position = slot
    );

    if v_slot is null then
      exit;
    end if;

    insert into public.student_revision_plan_activities (
      plan_id, student_id, position, kind, subject_id, topic_id,
      evidence_scored, evidence_correct, evidence_accuracy,
      recommended_count, status
    ) values (
      p_plan_id, p_student_id, v_slot, 'weak_topic', v_rec.subject_id, v_rec.topic_id,
      v_rec.scored, v_rec.correct, v_rec.accuracy,
      public.revision_recommended_count(v_rec.available_count),
      case when v_rec.available_count > 0 then 'ready' else 'unavailable' end
    );
    v_open := v_open + 1;
  end loop;

  if v_open >= 3 then
    return;
  end if;

  for v_rec in
    with pinned_slugs as (
      select slug, ordinality
      from public.student_subject_pins p
      cross join lateral unnest(p.subject_slugs) with ordinality as u(slug, ordinality)
      where p.user_id = p_student_id
    ),
    selected as (
      select s.id as subject_id, s.name, s.slug, 0 as pin_ord, pinned_slugs.ordinality as pin_pos
      from pinned_slugs
      join public.subjects s on s.slug = pinned_slugs.slug and s.is_active
      union all
      select s.id, s.name, s.slug, 1, 0
      from public.subjects s
      where s.is_active
        and not exists (select 1 from pinned_slugs)
    ),
    candidates as (
      select
        selected.subject_id,
        selected.name,
        public.revision_objective_pool_count(selected.subject_id, null) as available_count
      from selected
      where not exists (
        select 1
        from public.student_revision_plan_activities a
        where a.plan_id = p_plan_id
          and a.student_id = p_student_id
          and a.subject_id = selected.subject_id
          and a.topic_id is null
          and a.status = any (v_block_statuses)
      )
      order by selected.pin_ord, selected.pin_pos, selected.name, selected.subject_id
    )
    select *
    from candidates
    where available_count > 0
    limit greatest(0, 3 - v_open)
  loop
    select min(slot) into v_slot
    from generate_series(1, 3) as slot
    where not exists (
      select 1
      from public.student_revision_plan_activities a
      where a.plan_id = p_plan_id
        and a.student_id = p_student_id
        and a.status in ('ready', 'in_progress', 'unavailable')
        and a.position = slot
    );

    if v_slot is null then
      exit;
    end if;

    insert into public.student_revision_plan_activities (
      plan_id, student_id, position, kind, subject_id, topic_id,
      evidence_scored, evidence_correct, evidence_accuracy,
      recommended_count, status
    ) values (
      p_plan_id, p_student_id, v_slot, 'general_subject', v_rec.subject_id, null,
      null, null, null,
      public.revision_recommended_count(v_rec.available_count),
      'ready'
    );
    v_open := v_open + 1;
  end loop;
end;
$$;

revoke all on function public.revision_plan_fill(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.revision_plan_payload(p_plan_id uuid, p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan public.student_revision_plans%rowtype;
begin
  select * into v_plan
  from public.student_revision_plans
  where id = p_plan_id and student_id = p_student_id;

  if not found then
    raise exception 'REVISION_NOT_FOUND' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'planId', v_plan.id,
    'createdAt', v_plan.created_at,
    'updatedAt', v_plan.updated_at,
    'minimumEvidence', 5,
    'weakAccuracyBelow', 60,
    'entitled', public.has_active_entitlement(p_student_id),
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'kind', a.kind,
        'status', a.status,
        'position', a.position,
        'subjectId', a.subject_id,
        'subjectSlug', s.slug,
        'subjectName', s.name,
        'topicId', a.topic_id,
        'topicName', coalesce(t.name, case when a.kind = 'weak_topic' then 'Topic' else null end),
        'evidenceScored', a.evidence_scored,
        'evidenceCorrect', a.evidence_correct,
        'evidenceAccuracy', a.evidence_accuracy,
        'recommendedCount', a.recommended_count,
        'availableCount', public.revision_objective_pool_count(a.subject_id, a.topic_id),
        'attemptId', a.attempt_id,
        'completedAt', a.completed_at
      ) order by a.position, a.created_at)
      from public.student_revision_plan_activities a
      join public.subjects s on s.id = a.subject_id
      left join public.topics t on t.id = a.topic_id
      where a.plan_id = p_plan_id
        and a.student_id = p_student_id
        and a.status in ('ready', 'in_progress', 'unavailable')
    ), '[]'::jsonb),
    'completed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'kind', a.kind,
        'status', a.status,
        'subjectId', a.subject_id,
        'subjectSlug', s.slug,
        'subjectName', s.name,
        'topicId', a.topic_id,
        'topicName', coalesce(t.name, case when a.kind = 'weak_topic' then 'Topic' else null end),
        'evidenceScored', a.evidence_scored,
        'evidenceCorrect', a.evidence_correct,
        'evidenceAccuracy', a.evidence_accuracy,
        'recommendedCount', a.recommended_count,
        'attemptId', a.attempt_id,
        'completedAt', a.completed_at
      ) order by a.completed_at desc nulls last, a.created_at desc)
      from public.student_revision_plan_activities a
      join public.subjects s on s.id = a.subject_id
      left join public.topics t on t.id = a.topic_id
      where a.plan_id = p_plan_id
        and a.student_id = p_student_id
        and a.status = 'completed'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.revision_plan_payload(uuid, uuid) from public, anon, authenticated;

create or replace function public.student_revision_plan()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.revision_plan_actor();
  v_plan_id uuid;
begin
  perform public.revision_plan_set_lock_timeout();

  insert into public.student_revision_plans (student_id)
  values (v_uid)
  on conflict (student_id) do update
    set updated_at = public.student_revision_plans.updated_at
  returning id into v_plan_id;

  perform 1 from public.student_revision_plans where id = v_plan_id for update;
  perform public.revision_plan_sync_completions(v_plan_id, v_uid);
  perform public.revision_plan_fill(v_plan_id, v_uid, false);

  update public.student_revision_plans
  set updated_at = clock_timestamp()
  where id = v_plan_id;

  return public.revision_plan_payload(v_plan_id, v_uid);
exception
  when lock_not_available then
    raise exception 'REVISION_BUSY' using errcode = 'P0001';
end;
$$;

create or replace function public.student_revision_plan_refresh()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.revision_plan_actor();
  v_plan_id uuid;
begin
  perform public.revision_plan_set_lock_timeout();

  insert into public.student_revision_plans (student_id)
  values (v_uid)
  on conflict (student_id) do update
    set updated_at = public.student_revision_plans.updated_at
  returning id into v_plan_id;

  perform 1 from public.student_revision_plans where id = v_plan_id for update;
  perform public.revision_plan_sync_completions(v_plan_id, v_uid);
  perform public.revision_plan_fill(v_plan_id, v_uid, true);

  update public.student_revision_plans
  set updated_at = clock_timestamp()
  where id = v_plan_id;

  return public.revision_plan_payload(v_plan_id, v_uid);
exception
  when lock_not_available then
    raise exception 'REVISION_BUSY' using errcode = 'P0001';
end;
$$;

create or replace function public.student_revision_plan_start(
  p_activity_id uuid,
  p_client_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.revision_plan_actor();
  v_plan_id uuid;
  v_owner uuid;
  v_activity public.student_revision_plan_activities%rowtype;
  v_attempt public.exam_attempts%rowtype;
  v_available integer;
  v_count integer;
  v_session jsonb;
  v_attempt_id uuid;
  v_existing_id uuid;
begin
  if p_activity_id is null or p_client_request_id is null then
    raise exception 'REVISION_BAD_REQUEST' using errcode = '22023';
  end if;

  perform public.revision_plan_set_lock_timeout();

  -- Resolve ownership without locking the activity first (plan-before-activity order).
  select a.plan_id, a.student_id into v_plan_id, v_owner
  from public.student_revision_plan_activities a
  where a.id = p_activity_id;

  if not found or v_owner is distinct from v_uid then
    raise exception 'REVISION_FORBIDDEN' using errcode = '42501';
  end if;

  perform 1
  from public.student_revision_plans p
  where p.id = v_plan_id and p.student_id = v_uid
  for update;

  select * into v_activity
  from public.student_revision_plan_activities a
  where a.id = p_activity_id
  for update;

  if not found
     or v_activity.student_id is distinct from v_uid
     or v_activity.plan_id is distinct from v_plan_id
  then
    raise exception 'REVISION_FORBIDDEN' using errcode = '42501';
  end if;

  if v_activity.status = 'completed' then
    raise exception 'REVISION_ALREADY_COMPLETED' using errcode = 'P0001';
  end if;

  -- Entitlement is required for every start/resume return (Learn access policy).
  if not public.has_active_entitlement(v_uid) then
    raise exception 'REVISION_NOT_ENTITLED' using errcode = 'P0001';
  end if;

  -- Resume the already-linked unfinished Learn attempt (frozen snapshots preserved).
  if v_activity.attempt_id is not null then
    select * into v_attempt
    from public.exam_attempts ea
    where ea.id = v_activity.attempt_id;

    if found
       and public.revision_attempt_matches_activity(v_attempt, v_activity)
       and v_attempt.status = 'in_progress'
    then
      if v_activity.start_request_id is not null
         and v_activity.start_request_id is distinct from p_client_request_id
      then
        raise exception 'REVISION_REQUEST_MISMATCH' using errcode = 'P0001';
      end if;

      update public.student_revision_plan_activities
      set
        status = 'in_progress',
        start_request_id = coalesce(start_request_id, p_client_request_id),
        updated_at = clock_timestamp()
      where id = v_activity.id;

      return jsonb_build_object(
        'status', 'ok',
        'action', 'resume',
        'attemptId', v_activity.attempt_id,
        'plan', public.revision_plan_payload(v_plan_id, v_uid)
      );
    end if;

    perform public.revision_plan_sync_completions(v_plan_id, v_uid);
    select * into v_activity from public.student_revision_plan_activities where id = p_activity_id;
    if v_activity.status = 'completed' then
      raise exception 'REVISION_ALREADY_COMPLETED' using errcode = 'P0001';
    end if;
  end if;

  -- Idempotent retry for the same client request already linked to this activity.
  if v_activity.start_request_id is not null
     and v_activity.start_request_id = p_client_request_id
     and v_activity.attempt_id is not null
  then
    select * into v_attempt from public.exam_attempts ea where ea.id = v_activity.attempt_id;
    if not found or not public.revision_attempt_matches_activity(v_attempt, v_activity) then
      raise exception 'REVISION_REQUEST_MISMATCH' using errcode = 'P0001';
    end if;
    if v_attempt.status = 'in_progress' then
      return jsonb_build_object(
        'status', 'ok',
        'action', 'resume',
        'attemptId', v_activity.attempt_id,
        'plan', public.revision_plan_payload(v_plan_id, v_uid)
      );
    end if;
    raise exception 'REVISION_REQUEST_MISMATCH' using errcode = 'P0001';
  end if;

  -- Reuse an existing attempt only when it fully matches this activity and is still open.
  select ea.id into v_existing_id
  from public.exam_attempts ea
  where ea.student_id = v_uid
    and ea.client_request_id = p_client_request_id
  limit 1;

  if v_existing_id is not null then
    select * into v_attempt from public.exam_attempts ea where ea.id = v_existing_id;
    if not public.revision_attempt_matches_activity(v_attempt, v_activity)
       or v_attempt.status is distinct from 'in_progress'
    then
      -- Never promote an unrelated/completed attempt onto this activity.
      raise exception 'REVISION_REQUEST_MISMATCH' using errcode = 'P0001';
    end if;

    update public.student_revision_plan_activities
    set
      attempt_id = v_existing_id,
      start_request_id = p_client_request_id,
      status = 'in_progress',
      updated_at = clock_timestamp()
    where id = v_activity.id;

    return jsonb_build_object(
      'status', 'ok',
      'action', 'resume',
      'attemptId', v_existing_id,
      'plan', public.revision_plan_payload(v_plan_id, v_uid)
    );
  end if;

  -- New start: live content availability (Learn new-session policy).
  if not exists (select 1 from public.subjects s where s.id = v_activity.subject_id and s.is_active) then
    update public.student_revision_plan_activities
    set status = 'unavailable', updated_at = clock_timestamp()
    where id = v_activity.id;
    return jsonb_build_object(
      'status', 'unavailable',
      'code', 'content_unavailable',
      'plan', public.revision_plan_payload(v_plan_id, v_uid)
    );
  end if;

  if v_activity.topic_id is not null and not exists (
    select 1 from public.topics t
    where t.id = v_activity.topic_id and t.subject_id = v_activity.subject_id and t.is_active
  ) then
    update public.student_revision_plan_activities
    set status = 'unavailable', updated_at = clock_timestamp()
    where id = v_activity.id;
    return jsonb_build_object(
      'status', 'unavailable',
      'code', 'content_unavailable',
      'plan', public.revision_plan_payload(v_plan_id, v_uid)
    );
  end if;

  v_available := public.revision_objective_pool_count(v_activity.subject_id, v_activity.topic_id);
  if v_available <= 0 then
    update public.student_revision_plan_activities
    set status = 'unavailable', updated_at = clock_timestamp()
    where id = v_activity.id;
    return jsonb_build_object(
      'status', 'unavailable',
      'code', 'content_unavailable',
      'plan', public.revision_plan_payload(v_plan_id, v_uid)
    );
  end if;

  v_count := least(v_activity.recommended_count, v_available);
  if v_count < 1 then
    update public.student_revision_plan_activities
    set status = 'unavailable', updated_at = clock_timestamp()
    where id = v_activity.id;
    return jsonb_build_object(
      'status', 'unavailable',
      'code', 'content_unavailable',
      'plan', public.revision_plan_payload(v_plan_id, v_uid)
    );
  end if;

  begin
    v_session := public.student_start_objective_practice(
      v_activity.subject_id,
      v_activity.topic_id,
      v_count,
      p_client_request_id
    );
  exception
    when others then
      if sqlerrm like '%PRACTICE_NOT_ENTITLED%' then
        raise exception 'REVISION_NOT_ENTITLED' using errcode = 'P0001';
      elsif sqlerrm like '%PRACTICE_SUBJECT_UNAVAILABLE%'
         or sqlerrm like '%PRACTICE_TOPIC_UNAVAILABLE%'
         or sqlerrm like '%PRACTICE_POOL_EMPTY%'
         or sqlerrm like '%PRACTICE_NO_QUESTIONS%'
      then
        update public.student_revision_plan_activities
        set status = 'unavailable', updated_at = clock_timestamp()
        where id = v_activity.id;
        return jsonb_build_object(
          'status', 'unavailable',
          'code', 'content_unavailable',
          'plan', public.revision_plan_payload(v_plan_id, v_uid)
        );
      end if;
      raise;
  end;

  v_attempt_id := nullif(v_session ->> 'attemptId', '')::uuid;
  if v_attempt_id is null then
    raise exception 'REVISION_START_FAILED' using errcode = 'P0001';
  end if;

  select * into v_attempt from public.exam_attempts ea where ea.id = v_attempt_id;
  if not found
     or not public.revision_attempt_matches_activity(v_attempt, v_activity)
     or v_attempt.status is distinct from 'in_progress'
  then
    raise exception 'REVISION_START_FAILED' using errcode = 'P0001';
  end if;

  update public.student_revision_plan_activities
  set
    attempt_id = v_attempt_id,
    start_request_id = p_client_request_id,
    recommended_count = v_count,
    status = 'in_progress',
    updated_at = clock_timestamp()
  where id = v_activity.id;

  update public.student_revision_plans
  set updated_at = clock_timestamp()
  where id = v_plan_id;

  return jsonb_build_object(
    'status', 'ok',
    'action', 'started',
    'attemptId', v_attempt_id,
    'plan', public.revision_plan_payload(v_plan_id, v_uid)
  );
exception
  when unique_violation then
    -- Race on attempt_id / start_request_id: re-lock plan→activity and only resume a validated open match.
    perform public.revision_plan_set_lock_timeout();
    select a.plan_id into v_plan_id
    from public.student_revision_plan_activities a
    where a.id = p_activity_id and a.student_id = v_uid;
    if v_plan_id is null then
      raise exception 'REVISION_CONFLICT' using errcode = 'P0001';
    end if;
    perform 1 from public.student_revision_plans p where p.id = v_plan_id and p.student_id = v_uid for update;
    select * into v_activity
    from public.student_revision_plan_activities a
    where a.id = p_activity_id and a.student_id = v_uid
    for update;
    if not found or v_activity.attempt_id is null then
      raise exception 'REVISION_CONFLICT' using errcode = 'P0001';
    end if;
    if not public.has_active_entitlement(v_uid) then
      raise exception 'REVISION_NOT_ENTITLED' using errcode = 'P0001';
    end if;
    select * into v_attempt from public.exam_attempts ea where ea.id = v_activity.attempt_id;
    if found
       and public.revision_attempt_matches_activity(v_attempt, v_activity)
       and v_attempt.status = 'in_progress'
       and (
         v_activity.start_request_id is null
         or v_activity.start_request_id = p_client_request_id
       )
    then
      return jsonb_build_object(
        'status', 'ok',
        'action', 'resume',
        'attemptId', v_activity.attempt_id,
        'plan', public.revision_plan_payload(v_plan_id, v_uid)
      );
    end if;
    raise exception 'REVISION_CONFLICT' using errcode = 'P0001';
  when lock_not_available then
    raise exception 'REVISION_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_revision_plan() from public, anon;
grant execute on function public.student_revision_plan() to authenticated;

revoke all on function public.student_revision_plan_refresh() from public, anon;
grant execute on function public.student_revision_plan_refresh() to authenticated;

revoke all on function public.student_revision_plan_start(uuid, uuid) from public, anon;
grant execute on function public.student_revision_plan_start(uuid, uuid) to authenticated;

comment on table public.student_revision_plans is
  'One current revision plan per active student. Activities hold recommendations and Learn attempt links.';

comment on table public.student_revision_plan_activities is
  'Revision recommendations. Completion requires a submitted Learn attempt. No answer keys.';

comment on function public.student_revision_plan() is
  'Active student only. Returns or creates the current plan, syncs completions, fills up to three activities. No answer keys. Locks plan first.';

comment on function public.student_revision_plan_refresh() is
  'Active student only. Replaces ready/unavailable slots. Keeps in_progress and completed. May re-recommend still-weak completed topics. Locks plan first.';

comment on function public.student_revision_plan_start(uuid, uuid) is
  'Active student only. Starts or resumes a validated Learn attempt after entitlement checks. Content unavailability persists via structured status=unavailable. Locks plan then activity.';
