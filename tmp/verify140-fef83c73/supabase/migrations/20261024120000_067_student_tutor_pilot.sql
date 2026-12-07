-- Student tutor pilot. Migrations 053–066 are unchanged.
-- The daily cap is the student's current plan ai_daily_limit, shared with every ai_feature.
-- One tutor operation inserts one ai_usage_logs row with request_units = 1 before the provider call.
-- That row counts toward the shared allowance. The later outcome updates the same row.
-- ai_usage_record_outcome records a call that already happened and does not add a unit.
-- A plain insert remains a reservation: it checks the current entitlement and the shared cap.
-- Expansion and answer stay in student_tutor_ai_stages and do not add another unit.
-- The run row is the reservation, the idempotency record, and that one daily slot.
-- The shared student-ai lock waits at most 3 seconds for every insert.
-- Every function is service_role only and its own short transaction.
-- Do not call a provider inside one of these functions.
-- A timeout does not prove the provider avoided a charge. Unknown runs are not sent again.
-- Completing an already dispatched run does not check the current entitlement.
-- Students do not receive content.edit, admin tutor RPCs, or table access.
-- Theory marking does not write this table. mock-feedback, similar-question and
-- study-recommendation have no application writer. A plain insert of those features
-- reserves one shared unit with the same lock and cap as a tutor operation.

alter table public.ai_usage_logs
  add column counts_allowance boolean not null default true;

comment on column public.ai_usage_logs.counts_allowance is
  'True when the row reserves shared daily allowance before a provider call. False is an outcome for a call that already happened and is excluded from the cap.';

create table public.student_tutor_ai_runs (
  id uuid primary key,
  student_id uuid not null references public.profiles (id) on delete restrict,
  status text not null default 'reserved' check (status in ('reserved', 'dispatched', 'succeeded', 'failed', 'unknown')),
  provider text not null check (provider ~ '^[a-z0-9_-]{1,40}$'),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,80}$'),
  provider_called boolean not null default false,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  curriculum_code text not null check (curriculum_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  subject_id uuid not null references public.subjects (id),
  level_code text not null check (level_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  language_code text not null check (language_code in ('en', 'fr', 'it')),
  question_hash text not null check (question_hash ~ '^[a-f0-9]{64}$'),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  answer_status text check (answer_status in ('answered', 'insufficient_evidence')),
  answer_text text check (answer_text is null or char_length(answer_text) between 1 and 4000),
  citation_ids jsonb not null default '[]'::jsonb check (jsonb_typeof(citation_ids) = 'array'),
  syllabus_ids jsonb not null default '[]'::jsonb check (jsonb_typeof(syllabus_ids) = 'array'),
  teaching_ids jsonb not null default '[]'::jsonb check (jsonb_typeof(teaching_ids) = 'array'),
  insufficient_reason text check (insufficient_reason is null or char_length(btrim(insufficient_reason)) between 1 and 80),
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  provider_detail text check (provider_detail is null or char_length(provider_detail) <= 400),
  uncertainty_detail text check (uncertainty_detail is null or char_length(uncertainty_detail) <= 400),
  uncertainty_error_code text check (uncertainty_error_code is null or uncertainty_error_code ~ '^[a-z_]{1,40}$'),
  outcome_hash text check (outcome_hash is null or outcome_hash ~ '^[a-f0-9]{64}$'),
  outcome_certainty text check (outcome_certainty is null or outcome_certainty in ('confirmed', 'unknown')),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  cached_input_tokens integer check (cached_input_tokens is null or cached_input_tokens >= 0),
  estimated_cost_usd numeric(12, 6) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  usage_log_id uuid not null references public.ai_usage_logs (id),
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  completed_at timestamptz,
  resolved_at timestamptz,
  check (
    (
      status = 'reserved'
      and dispatched_at is null
      and completed_at is null
      and answer_status is null
      and answer_text is null
      and error_code is null
      and outcome_hash is null
      and outcome_certainty is null
      and provider_called = false
      and uncertainty_detail is null
      and uncertainty_error_code is null
      and resolved_at is null
    )
    or (
      status = 'dispatched'
      and dispatched_at is not null
      and completed_at is null
      and answer_status is null
      and answer_text is null
      and error_code is null
      and outcome_hash is null
      and outcome_certainty is null
      and provider_called = false
      and uncertainty_detail is null
      and uncertainty_error_code is null
      and resolved_at is null
    )
    or (
      status in ('succeeded', 'failed', 'unknown')
      and dispatched_at is not null
      and completed_at is not null
      and outcome_hash is not null
    )
  ),
  check (answer_status is distinct from 'answered' or answer_text is not null),
  check (
    status <> 'succeeded'
    or (
      answer_status is not null
      and error_code is null
      and outcome_certainty = 'confirmed'
    )
  ),
  check (
    status <> 'failed'
    or (
      answer_status is null
      and answer_text is null
      and error_code is not null
      and outcome_certainty = 'confirmed'
    )
  ),
  check (
    status <> 'unknown'
    or (
      answer_status is null
      and answer_text is null
      and error_code is not null
      and outcome_certainty = 'unknown'
      and uncertainty_error_code = error_code
      and uncertainty_detail is not null
      and provider_detail = uncertainty_detail
      and resolved_at is null
    )
  )
);

comment on table public.student_tutor_ai_runs is
  'One student tutor operation. Counts once against subscription_plans.ai_daily_limit. Unknown and dispatched runs are not sent again. A citation does not verify the answer.';

create unique index student_tutor_ai_runs_open_question
  on public.student_tutor_ai_runs (student_id, question_hash, country_code, curriculum_code, subject_id, level_code, language_code)
  where status in ('reserved', 'dispatched', 'unknown');

create index student_tutor_ai_runs_student_day_idx
  on public.student_tutor_ai_runs (student_id, created_at desc);

alter table public.student_tutor_ai_runs enable row level security;
revoke all on table public.student_tutor_ai_runs from public, anon, authenticated, service_role;

create table public.student_tutor_ai_stages (
  run_id uuid not null references public.student_tutor_ai_runs (id) on delete restrict,
  stage text not null check (stage in ('expansion', 'answer')),
  status text not null check (status in ('dispatched', 'succeeded', 'failed', 'unknown')),
  provider text not null check (provider ~ '^[a-z0-9_-]{1,40}$'),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,80}$'),
  phrases jsonb,
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  provider_detail text check (provider_detail is null or char_length(provider_detail) <= 400),
  uncertainty_detail text check (uncertainty_detail is null or char_length(uncertainty_detail) <= 400),
  uncertainty_error_code text check (uncertainty_error_code is null or uncertainty_error_code ~ '^[a-z_]{1,40}$'),
  outcome_certainty text check (outcome_certainty is null or outcome_certainty in ('confirmed', 'unknown')),
  outcome_hash text check (outcome_hash is null or outcome_hash ~ '^[a-f0-9]{64}$'),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  cached_input_tokens integer check (cached_input_tokens is null or cached_input_tokens >= 0),
  estimated_cost_usd numeric(12, 6) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  usage_logged boolean not null default false,
  dispatched_at timestamptz not null,
  completed_at timestamptz,
  primary key (run_id, stage),
  check (
    (
      status = 'dispatched'
      and completed_at is null
      and error_code is null
      and outcome_hash is null
      and outcome_certainty is null
      and usage_logged = false
    )
    or (
      status in ('succeeded', 'failed', 'unknown')
      and completed_at is not null
      and outcome_hash is not null
      and latency_ms is not null
    )
  ),
  check (stage <> 'answer' or phrases is null),
  check (stage <> 'expansion' or status <> 'succeeded' or (phrases is not null and jsonb_typeof(phrases) = 'array' and jsonb_array_length(phrases) <= 3))
);

comment on table public.student_tutor_ai_stages is
  'Expansion and answer calls for one student tutor run. Two stage rows still occupy one daily slot.';

alter table public.student_tutor_ai_stages enable row level security;
revoke all on table public.student_tutor_ai_stages from public, anon, authenticated, service_role;

create or replace function public.student_tutor_ai_runs_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status in ('succeeded', 'failed') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status = 'unknown' and new.status not in ('succeeded', 'failed') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status = 'dispatched' and new.status not in ('dispatched', 'succeeded', 'failed', 'unknown') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status = 'reserved' and new.status not in ('reserved', 'dispatched', 'succeeded', 'failed', 'unknown') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if new.id is distinct from old.id
     or new.student_id is distinct from old.student_id
     or new.question_hash is distinct from old.question_hash
     or new.input_hash is distinct from old.input_hash
     or new.country_code is distinct from old.country_code
     or new.curriculum_code is distinct from old.curriculum_code
     or new.subject_id is distinct from old.subject_id
     or new.level_code is distinct from old.level_code
     or new.language_code is distinct from old.language_code
     or new.provider is distinct from old.provider
     or new.model is distinct from old.model
     or new.usage_log_id is distinct from old.usage_log_id
     or new.created_at is distinct from old.created_at
     or (old.dispatched_at is not null and new.dispatched_at is distinct from old.dispatched_at)
     or (old.completed_at is not null and new.completed_at is distinct from old.completed_at)
     or (old.provider_detail is not null and new.provider_detail is distinct from old.provider_detail)
     or (old.uncertainty_detail is not null and new.uncertainty_detail is distinct from old.uncertainty_detail)
     or (old.uncertainty_error_code is not null and new.uncertainty_error_code is distinct from old.uncertainty_error_code)
     or (old.resolved_at is not null and new.resolved_at is distinct from old.resolved_at) then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.student_tutor_ai_runs_protect() from public, anon, authenticated, service_role;

create trigger student_tutor_ai_runs_protect
  before update or delete on public.student_tutor_ai_runs
  for each row execute function public.student_tutor_ai_runs_protect();

create or replace function public.student_tutor_ai_stages_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status in ('succeeded', 'failed') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status = 'unknown' and new.status not in ('succeeded', 'failed') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if old.status = 'dispatched' and new.status not in ('dispatched', 'succeeded', 'failed', 'unknown') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if new.run_id is distinct from old.run_id
     or new.stage is distinct from old.stage
     or new.provider is distinct from old.provider
     or new.model is distinct from old.model
     or new.dispatched_at is distinct from old.dispatched_at
     or (old.completed_at is not null and new.completed_at is distinct from old.completed_at)
     or (old.provider_detail is not null and new.provider_detail is distinct from old.provider_detail)
     or (old.uncertainty_detail is not null and new.uncertainty_detail is distinct from old.uncertainty_detail)
     or (old.uncertainty_error_code is not null and new.uncertainty_error_code is distinct from old.uncertainty_error_code)
     or (old.usage_logged = true and new.usage_logged = false) then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.student_tutor_ai_stages_protect() from public, anon, authenticated, service_role;

create trigger student_tutor_ai_stages_protect
  before update or delete on public.student_tutor_ai_stages
  for each row execute function public.student_tutor_ai_stages_protect();

create or replace function public.student_tutor_require(p_student_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_limit integer;
begin
  if p_student_id is null or not exists (
    select 1 from public.profiles
    where id = p_student_id and role = 'student' and is_active = true
  ) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  if not public.has_active_entitlement(p_student_id) then
    raise exception 'TUTOR_NOT_ENTITLED' using errcode = 'P0001';
  end if;
  select coalesce(max(plan.ai_daily_limit), 0) into v_limit
  from public.subscriptions sub
  join public.subscription_plans plan on plan.id = sub.plan_id
  where sub.student_id = p_student_id
    and sub.status in ('trial', 'active')
    and sub.starts_at <= pg_catalog.clock_timestamp()
    and sub.expires_at > pg_catalog.clock_timestamp();
  if v_limit is null or v_limit <= 0 then
    raise exception 'TUTOR_AI_LIMIT' using errcode = 'P0001';
  end if;
  return v_limit;
end;
$fn$;

revoke all on function public.student_tutor_require(uuid) from public, anon, authenticated, service_role;

-- One allowance unit for a new operation. The outcome starts unresolved and is updated
-- when that same operation reaches a terminal answer. Stages do not call this.
create or replace function public.student_tutor_log_usage(p_student_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id uuid;
begin
  insert into public.ai_usage_logs (student_id, feature, request_units, response_status)
  values (p_student_id, 'tutor', 1, 'error'::public.ai_response_status)
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.student_tutor_log_usage(uuid) from public, anon, authenticated, service_role;

create or replace function public.student_tutor_set_usage_status(
  p_log_id uuid,
  p_status text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  update public.ai_usage_logs
  set response_status = case
    when p_error_code = 'rate_limited' then 'rate_limited'::public.ai_response_status
    when p_status = 'succeeded' then 'success'::public.ai_response_status
    else 'error'::public.ai_response_status
  end
  where id = p_log_id
    and feature = 'tutor'
    and request_units = 1;
end;
$fn$;

revoke all on function public.student_tutor_set_usage_status(uuid, text, text) from public, anon, authenticated, service_role;

create or replace function public.student_tutor_run_json(p_run public.student_tutor_ai_runs, p_resumed boolean)
returns jsonb
language sql
stable
set search_path = ''
as $fn$
  select pg_catalog.jsonb_build_object(
    'runId', p_run.id,
    'status', p_run.status,
    'resumed', p_resumed,
    'answerStatus', p_run.answer_status,
    'answerText', p_run.answer_text,
    'citationIds', p_run.citation_ids,
    'insufficientReason', p_run.insufficient_reason,
    'errorCode', p_run.error_code,
    'providerCalled', p_run.provider_called
  );
$fn$;

revoke all on function public.student_tutor_run_json(public.student_tutor_ai_runs, boolean) from public, anon, authenticated, service_role;

create or replace function public.student_tutor_begin(
  p_student_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_question_hash text,
  p_input_hash text,
  p_provider text,
  p_model text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_limit integer;
  v_count integer;
  v_log uuid;
  v_existing public.student_tutor_ai_runs%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or p_question_hash is null or p_question_hash !~ '^[a-f0-9]{64}$'
     or p_input_hash is null or p_input_hash !~ '^[a-f0-9]{64}$'
     or p_provider is null or p_provider !~ '^[a-z0-9_-]{1,40}$'
     or p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,80}$'
     or p_operation_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.subjects where id = p_subject_id and is_active = true) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_limit := public.student_tutor_require(p_student_id);

  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-ai:' || p_student_id::text, 0));
  exception
    when lock_not_available or deadlock_detected then
      raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  end;

  select * into v_existing from public.student_tutor_ai_runs where id = p_operation_id;
  if found then
    if v_existing.student_id is distinct from p_student_id then
      raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
    end if;
    if v_existing.question_hash is distinct from p_question_hash
       or v_existing.country_code is distinct from v_country
       or v_existing.curriculum_code is distinct from v_curriculum
       or v_existing.subject_id is distinct from p_subject_id
       or v_existing.level_code is distinct from v_level
       or v_existing.language_code is distinct from v_language then
      raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
    end if;
    return public.student_tutor_run_json(v_existing, true);
  end if;

  select * into v_existing
  from public.student_tutor_ai_runs
  where student_id = p_student_id
    and question_hash = p_question_hash
    and country_code = v_country
    and curriculum_code = v_curriculum
    and subject_id = p_subject_id
    and level_code = v_level
    and language_code = v_language
    and (
      status in ('reserved', 'dispatched', 'unknown')
      or (status = 'succeeded' and created_at >= pg_catalog.date_trunc('day', v_now))
    )
  order by created_at desc
  limit 1;
  if found then
    return public.student_tutor_run_json(v_existing, true);
  end if;

  select coalesce(sum(request_units), 0)::integer into v_count
  from public.ai_usage_logs
  where student_id = p_student_id
    and counts_allowance
    and created_at >= pg_catalog.date_trunc('day', v_now);
  if v_count >= v_limit then
    raise exception 'TUTOR_AI_LIMIT' using errcode = 'P0001';
  end if;

  v_log := public.student_tutor_log_usage(p_student_id);
  insert into public.student_tutor_ai_runs (
    id, student_id, status, provider, model, country_code, curriculum_code, subject_id,
    level_code, language_code, question_hash, input_hash, usage_log_id, created_at
  ) values (
    p_operation_id, p_student_id, 'reserved', p_provider, p_model, v_country, v_curriculum, p_subject_id,
    v_level, v_language, p_question_hash, p_input_hash, v_log, v_now
  )
  returning * into v_existing;

  return public.student_tutor_run_json(v_existing, false);
exception
  when unique_violation then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_begin(uuid, text, text, uuid, text, text, text, text, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_begin(uuid, text, text, uuid, text, text, text, text, text, text, uuid)
  to service_role;

create or replace function public.student_tutor_mark_dispatched(p_student_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  perform public.student_tutor_require(p_student_id);
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id for update;
  if not found or v_run.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  if v_run.status <> 'reserved' then
    return pg_catalog.jsonb_build_object('acquired', false, 'status', v_run.status);
  end if;
  update public.student_tutor_ai_runs
  set status = 'dispatched', dispatched_at = pg_catalog.clock_timestamp()
  where id = p_run_id;
  return pg_catalog.jsonb_build_object('acquired', true, 'status', 'dispatched');
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_mark_dispatched(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_mark_dispatched(uuid, uuid) to service_role;

create or replace function public.student_tutor_complete(
  p_student_id uuid,
  p_run_id uuid,
  p_outcome jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
  v_status text := p_outcome ->> 'status';
  v_answer_status text := nullif(p_outcome ->> 'answerStatus', '');
  v_hash text := p_outcome ->> 'outcomeHash';
  v_detail text;
  v_error text := nullif(p_outcome ->> 'errorCode', '');
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_called boolean := (p_outcome ->> 'providerCalled') = 'true';
  v_from_unknown boolean := false;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object'
     or coalesce(v_status, '') not in ('succeeded', 'failed', 'unknown')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id for update;
  if not found or v_run.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  if v_run.status in ('succeeded', 'failed') then
    if v_run.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_run.status, 'idempotent', true);
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_run.status = 'unknown' then
    if v_run.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', 'unknown', 'idempotent', true);
    end if;
    if coalesce(p_outcome ->> 'reconcile', '') <> 'true' or v_status = 'unknown' then
      raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
    end if;
    v_from_unknown := true;
  elsif v_run.status not in ('reserved', 'dispatched') then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if (p_outcome ->> 'provider') is distinct from v_run.provider
     or (p_outcome ->> 'model') is distinct from v_run.model then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;

  v_detail := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_outcome ->> 'providerDetail', '')), 400), '');
  if v_status = 'unknown' and v_detail is null then
    v_detail := 'unconfirmed';
  end if;

  if v_status = 'succeeded' then
    if coalesce(v_answer_status, '') not in ('answered', 'insufficient_evidence') then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.student_tutor_ai_runs
    set status = 'succeeded',
        dispatched_at = coalesce(dispatched_at, v_now),
        completed_at = coalesce(completed_at, v_now),
        provider_called = case when v_from_unknown then provider_called else v_called end,
        answer_status = v_answer_status,
        answer_text = case when v_answer_status = 'answered' then p_outcome ->> 'answerText' else null end,
        citation_ids = coalesce(p_outcome -> 'citationIds', '[]'::jsonb),
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        insufficient_reason = nullif(p_outcome ->> 'insufficientReason', ''),
        error_code = null,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = nullif(p_outcome ->> 'inputTokens', '')::integer,
        output_tokens = nullif(p_outcome ->> 'outputTokens', '')::integer,
        cached_input_tokens = nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
        estimated_cost_usd = nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
        latency_ms = nullif(p_outcome ->> 'latencyMs', '')::integer,
        resolved_at = case when v_from_unknown then v_now else resolved_at end
    where id = p_run_id;
  elsif v_status = 'unknown' then
    if v_error is null then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.student_tutor_ai_runs
    set status = 'unknown',
        dispatched_at = coalesce(dispatched_at, v_now),
        completed_at = v_now,
        provider_called = v_called,
        error_code = v_error,
        provider_detail = v_detail,
        uncertainty_detail = v_detail,
        uncertainty_error_code = v_error,
        outcome_hash = v_hash,
        outcome_certainty = 'unknown',
        latency_ms = coalesce(nullif(p_outcome ->> 'latencyMs', '')::integer, 0)
    where id = p_run_id;
  else
    if v_error is null then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.student_tutor_ai_runs
    set status = 'failed',
        dispatched_at = coalesce(dispatched_at, v_now),
        completed_at = coalesce(completed_at, v_now),
        provider_called = case when v_from_unknown then provider_called else v_called end,
        answer_status = null,
        answer_text = null,
        error_code = v_error,
        provider_detail = case when v_from_unknown then provider_detail else v_detail end,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        resolved_at = case when v_from_unknown then v_now else resolved_at end,
        latency_ms = nullif(p_outcome ->> 'latencyMs', '')::integer
    where id = p_run_id;
  end if;

  if v_called and not exists (
    select 1 from public.student_tutor_ai_stages
    where run_id = p_run_id and stage = 'answer' and usage_logged = true
  ) then
    insert into public.student_tutor_ai_stages (
      run_id, stage, status, provider, model, phrases, error_code, provider_detail,
      uncertainty_detail, uncertainty_error_code, outcome_certainty, outcome_hash,
      input_tokens, output_tokens, cached_input_tokens, estimated_cost_usd, latency_ms,
      usage_logged, dispatched_at, completed_at
    ) values (
      p_run_id, 'answer', v_status, v_run.provider, v_run.model, null,
      case when v_status = 'succeeded' then null else v_error end,
      v_detail,
      case when v_status = 'unknown' then v_detail else null end,
      case when v_status = 'unknown' then v_error else null end,
      case when v_status = 'unknown' then 'unknown' else 'confirmed' end,
      v_hash,
      nullif(p_outcome ->> 'inputTokens', '')::integer,
      nullif(p_outcome ->> 'outputTokens', '')::integer,
      nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
      nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
      coalesce(nullif(p_outcome ->> 'latencyMs', '')::integer, 0),
      true,
      coalesce(v_run.dispatched_at, v_now),
      v_now
    );
  end if;

  perform public.student_tutor_set_usage_status(v_run.usage_log_id, v_status, v_error);
  return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_status, 'idempotent', false);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when invalid_text_representation then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_complete(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_complete(uuid, uuid, jsonb) to service_role;

create or replace function public.student_tutor_read_expansion(p_student_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_stage public.student_tutor_ai_stages%rowtype;
begin
  if not exists (
    select 1 from public.student_tutor_ai_runs
    where id = p_run_id and student_id = p_student_id
  ) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_stage
  from public.student_tutor_ai_stages
  where run_id = p_run_id and stage = 'expansion';
  if not found then
    return pg_catalog.jsonb_build_object('status', 'absent', 'phrases', '[]'::jsonb, 'errorCode', null, 'latencyMs', null);
  end if;
  return pg_catalog.jsonb_build_object(
    'status', v_stage.status,
    'phrases', coalesce(v_stage.phrases, '[]'::jsonb),
    'errorCode', v_stage.error_code,
    'latencyMs', v_stage.latency_ms
  );
end;
$fn$;

revoke all on function public.student_tutor_read_expansion(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_read_expansion(uuid, uuid) to service_role;

create or replace function public.student_tutor_mark_expansion_dispatched(p_student_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
  v_stage public.student_tutor_ai_stages%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  perform public.student_tutor_require(p_student_id);
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id for update;
  if not found or v_run.student_id is distinct from p_student_id or v_run.status <> 'reserved' then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_stage from public.student_tutor_ai_stages where run_id = p_run_id and stage = 'expansion';
  if found then
    return pg_catalog.jsonb_build_object(
      'acquired', false,
      'status', v_stage.status,
      'phrases', coalesce(v_stage.phrases, '[]'::jsonb)
    );
  end if;
  insert into public.student_tutor_ai_stages (
    run_id, stage, status, provider, model, dispatched_at
  ) values (
    p_run_id, 'expansion', 'dispatched', v_run.provider, v_run.model, pg_catalog.clock_timestamp()
  );
  return pg_catalog.jsonb_build_object('acquired', true, 'status', 'dispatched', 'phrases', '[]'::jsonb);
exception
  when unique_violation then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_mark_expansion_dispatched(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_mark_expansion_dispatched(uuid, uuid) to service_role;

create or replace function public.student_tutor_complete_expansion(
  p_student_id uuid,
  p_run_id uuid,
  p_outcome jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
  v_stage public.student_tutor_ai_stages%rowtype;
  v_status text := p_outcome ->> 'status';
  v_hash text := p_outcome ->> 'outcomeHash';
  v_error text := nullif(p_outcome ->> 'errorCode', '');
  v_detail text;
  v_phrases jsonb := coalesce(p_outcome -> 'phrases', '[]'::jsonb);
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if coalesce(v_status, '') not in ('succeeded', 'failed', 'unknown')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
     or pg_catalog.jsonb_typeof(v_phrases) <> 'array'
     or pg_catalog.jsonb_array_length(v_phrases) > 3 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id for update;
  if not found or v_run.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_stage from public.student_tutor_ai_stages where run_id = p_run_id and stage = 'expansion' for update;
  if not found or v_stage.status <> 'dispatched' then
    if found and v_stage.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('idempotent', true, 'status', v_stage.status);
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  v_detail := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_outcome ->> 'providerDetail', '')), 400), '');
  if v_status = 'unknown' and v_detail is null then
    v_detail := 'unconfirmed';
  end if;
  if v_status = 'succeeded' then
    v_error := null;
    v_detail := null;
  elsif v_error is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.student_tutor_ai_stages
  set status = v_status,
      phrases = case when v_status = 'succeeded' then v_phrases else null end,
      error_code = v_error,
      provider_detail = v_detail,
      uncertainty_detail = case when v_status = 'unknown' then v_detail else null end,
      uncertainty_error_code = case when v_status = 'unknown' then v_error else null end,
      outcome_certainty = case when v_status = 'unknown' then 'unknown' else 'confirmed' end,
      outcome_hash = v_hash,
      input_tokens = nullif(p_outcome ->> 'inputTokens', '')::integer,
      output_tokens = nullif(p_outcome ->> 'outputTokens', '')::integer,
      cached_input_tokens = nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
      estimated_cost_usd = nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
      latency_ms = coalesce(nullif(p_outcome ->> 'latencyMs', '')::integer, 0),
      usage_logged = true,
      completed_at = v_now
  where run_id = p_run_id and stage = 'expansion';
  return pg_catalog.jsonb_build_object('idempotent', false, 'status', v_status);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when invalid_text_representation then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_complete_expansion(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_complete_expansion(uuid, uuid, jsonb) to service_role;

create or replace function public.student_tutor_section_visible(
  p_title text,
  p_body text,
  p_provenance text,
  p_include_synthetic boolean
)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select coalesce(p_include_synthetic, false)
    or (
      pg_catalog.lower(pg_catalog.btrim(coalesce(p_title, ''))) is distinct from 'synthetic plant teaching note'
      and pg_catalog.strpos(coalesce(p_body, '') || ' ' || coalesce(p_provenance, ''), 'SYNTHETIC TEST FIXTURE') = 0
      and pg_catalog.strpos(coalesce(p_body, '') || ' ' || coalesce(p_provenance, ''), 'SYNTHETIC_TEACHING') = 0
    );
$fn$;

revoke all on function public.student_tutor_section_visible(text, text, text, boolean)
  from public, anon, authenticated, service_role;

-- Scores every approved section in the exact scope, then returns at most four teaching
-- passages and two syllabus passages. The candidate list is not cut down before scoring.
create or replace function public.student_tutor_search_scope(
  p_student_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_query text,
  p_include_synthetic boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_all text[];
  v_tokens text[];
  v_truncated boolean := false;
  v_teaching integer := 0;
  v_syllabus integer := 0;
  v_teaching_passages jsonb := '[]'::jsonb;
  v_syllabus_passages jsonb := '[]'::jsonb;
  v_reason text := null;
  v_approved boolean := false;
begin
  perform public.student_tutor_require(p_student_id);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.subjects where id = p_subject_id and is_active = true) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from public.tutor_knowledge_sections section
    join public.tutor_knowledge_versions version on version.id = section.version_id
    join public.tutor_knowledge_sources source on source.id = version.source_id
    where version.status = 'approved'
      and source.resource_kind = 'teaching_explanation'
      and source.country_code = v_country
      and source.curriculum_code = v_curriculum
      and source.subject_id = p_subject_id
      and source.level_code = v_level
      and source.language_code = v_language
      and public.student_tutor_section_visible(source.document_title, section.body_text, version.provenance_label, p_include_synthetic)
  ) into v_approved;

  if pg_catalog.char_length(v_query) > 500 then
    v_reason := 'query_too_long';
  else
    v_all := public.tutor_knowledge_tokens(v_query);
    if pg_catalog.cardinality(v_all) > 12 then
      v_truncated := true;
    end if;
    select coalesce(pg_catalog.array_agg(picked.token order by pg_catalog.char_length(picked.token) desc, picked.token), '{}'::text[])
    into v_tokens
    from (
      select token
      from pg_catalog.unnest(v_all) as token
      order by pg_catalog.char_length(token) desc, token
      limit 12
    ) picked;

    if pg_catalog.cardinality(v_tokens) = 0 then
      v_reason := 'empty_query';
    else
      with scored as (
        select
          section.id as section_id,
          section.section_order,
          section.section_label,
          section.page_start,
          section.page_end,
          section.body_text,
          version.id as version_id,
          version.version_number,
          version.provenance_label,
          source.id as source_id,
          source.document_title,
          source.resource_kind,
          source.country_code,
          source.curriculum_code,
          source.subject_id,
          source.level_code,
          source.language_code,
          (
            select count(*)::integer
            from pg_catalog.unnest(v_tokens) as query_token(token)
            where query_token.token = any(public.tutor_knowledge_tokens(section.body_text || ' ' || section.section_label))
          ) as overlap
        from public.tutor_knowledge_sections section
        join public.tutor_knowledge_versions version on version.id = section.version_id
        join public.tutor_knowledge_sources source on source.id = version.source_id
        where version.status = 'approved'
          and source.country_code = v_country
          and source.curriculum_code = v_curriculum
          and source.subject_id = p_subject_id
          and source.level_code = v_level
          and source.language_code = v_language
          and public.student_tutor_section_visible(source.document_title, section.body_text, version.provenance_label, p_include_synthetic)
      ),
      matched as (
        select * from scored where overlap > 0
      ),
      packed as (
        select
          match.*,
          public.tutor_knowledge_excerpt(match.body_text, v_tokens) as excerpt,
          pg_catalog.row_number() over (
            partition by match.resource_kind
            order by match.overlap desc, match.version_number desc, match.page_start asc nulls last, match.section_order asc, match.section_id asc
          ) as rank
        from matched match
      )
      select
        count(*) filter (where resource_kind = 'teaching_explanation')::integer,
        count(*) filter (where resource_kind = 'syllabus_objective')::integer,
        coalesce((
          select pg_catalog.jsonb_agg(row_payload.payload order by row_payload.rank)
          from (
            select
              packed.rank,
              pg_catalog.jsonb_build_object(
                'role', 'reference',
                'versionId', packed.version_id,
                'sectionId', packed.section_id,
                'sourceId', packed.source_id,
                'documentTitle', packed.document_title,
                'resourceKind', packed.resource_kind,
                'sectionLabel', packed.section_label,
                'sectionOrder', packed.section_order,
                'pageStart', packed.page_start,
                'pageEnd', packed.page_end,
                'countryCode', packed.country_code,
                'curriculumCode', packed.curriculum_code,
                'subjectId', packed.subject_id,
                'levelCode', packed.level_code,
                'languageCode', packed.language_code,
                'versionNumber', packed.version_number,
                'provenanceLabel', packed.provenance_label,
                'overlap', packed.overlap,
                'text', packed.excerpt ->> 'text',
                'truncated', (packed.excerpt ->> 'truncated')::boolean
              ) as payload
            from packed
            where packed.resource_kind = 'teaching_explanation' and packed.rank <= 4
          ) row_payload
        ), '[]'::jsonb),
        coalesce((
          select pg_catalog.jsonb_agg(row_payload.payload order by row_payload.rank)
          from (
            select
              packed.rank,
              pg_catalog.jsonb_build_object(
                'role', 'reference',
                'versionId', packed.version_id,
                'sectionId', packed.section_id,
                'sourceId', packed.source_id,
                'documentTitle', packed.document_title,
                'resourceKind', packed.resource_kind,
                'sectionLabel', packed.section_label,
                'sectionOrder', packed.section_order,
                'pageStart', packed.page_start,
                'pageEnd', packed.page_end,
                'countryCode', packed.country_code,
                'curriculumCode', packed.curriculum_code,
                'subjectId', packed.subject_id,
                'levelCode', packed.level_code,
                'languageCode', packed.language_code,
                'versionNumber', packed.version_number,
                'provenanceLabel', packed.provenance_label,
                'overlap', packed.overlap,
                'text', packed.excerpt ->> 'text',
                'truncated', (packed.excerpt ->> 'truncated')::boolean
              ) as payload
            from packed
            where packed.resource_kind = 'syllabus_objective' and packed.rank <= 2
          ) row_payload
        ), '[]'::jsonb)
      into v_teaching, v_syllabus, v_teaching_passages, v_syllabus_passages
      from matched;

      if v_teaching = 0 and v_syllabus = 0 then
        v_reason := 'no_approved_match';
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'approvedTeaching', v_approved,
    'queryTruncated', v_truncated,
    'reason', v_reason,
    'teachingOmitted', v_teaching > 4,
    'syllabusOmitted', v_syllabus > 2,
    'teaching', v_teaching_passages,
    'syllabus', v_syllabus_passages
  );
end;
$fn$;

revoke all on function public.student_tutor_search_scope(uuid, text, text, uuid, text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_search_scope(uuid, text, text, uuid, text, text, text, boolean)
  to service_role;

-- Current approved teaching for stored citation ids. Withdrawn and draft text is absent.
create or replace function public.student_tutor_read_citations(
  p_student_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_section_ids jsonb,
  p_include_synthetic boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_sections jsonb;
begin
  perform public.student_tutor_require(p_student_id);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or p_section_ids is null
     or pg_catalog.jsonb_typeof(p_section_ids) <> 'array' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(item.payload), '[]'::jsonb) into v_sections
  from (
    select pg_catalog.jsonb_build_object(
      'versionId', version.id,
      'sectionId', section.id,
      'sourceId', source.id,
      'documentTitle', source.document_title,
      'resourceKind', source.resource_kind,
      'sectionLabel', section.section_label,
      'sectionOrder', section.section_order,
      'pageStart', section.page_start,
      'pageEnd', section.page_end,
      'countryCode', source.country_code,
      'curriculumCode', source.curriculum_code,
      'subjectId', source.subject_id,
      'levelCode', source.level_code,
      'languageCode', source.language_code,
      'versionNumber', version.version_number,
      'provenanceLabel', version.provenance_label,
      'status', version.status,
      'bodyText', case
        when pg_catalog.char_length(section.body_text) > 700 then pg_catalog.left(section.body_text, 700)
        else section.body_text
      end
    ) as payload
    from public.tutor_knowledge_sections section
    join public.tutor_knowledge_versions version on version.id = section.version_id
    join public.tutor_knowledge_sources source on source.id = version.source_id
    where version.status = 'approved'
      and source.resource_kind = 'teaching_explanation'
      and source.country_code = v_country
      and source.curriculum_code = v_curriculum
      and source.subject_id = p_subject_id
      and source.level_code = v_level
      and source.language_code = v_language
      and section.id::text in (
        select pg_catalog.btrim(item.value)
        from pg_catalog.jsonb_array_elements_text(p_section_ids) as item(value)
      )
      and public.student_tutor_section_visible(source.document_title, section.body_text, version.provenance_label, p_include_synthetic)
  ) item;

  return pg_catalog.jsonb_build_object('sections', v_sections);
end;
$fn$;

revoke all on function public.student_tutor_read_citations(uuid, text, text, uuid, text, text, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_read_citations(uuid, text, text, uuid, text, text, jsonb, boolean)
  to service_role;

-- Confirms an expansion result the server already holds. Does not call a provider,
-- does not take another allowance unit, and keeps the original unknown diagnostic.
create or replace function public.student_tutor_reconcile_expansion(
  p_student_id uuid,
  p_run_id uuid,
  p_outcome jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
  v_stage public.student_tutor_ai_stages%rowtype;
  v_status text := p_outcome ->> 'status';
  v_hash text := p_outcome ->> 'outcomeHash';
  v_phrases jsonb := coalesce(p_outcome -> 'phrases', '[]'::jsonb);
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object'
     or v_status not in ('succeeded', 'failed')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
     or pg_catalog.jsonb_typeof(v_phrases) <> 'array'
     or pg_catalog.jsonb_array_length(v_phrases) > 3 then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id for update;
  if not found or v_run.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_stage from public.student_tutor_ai_stages where run_id = p_run_id and stage = 'expansion' for update;
  if not found then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if v_stage.status in ('succeeded', 'failed') then
    if v_stage.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('idempotent', true, 'status', v_stage.status, 'parentStatus', v_run.status);
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_stage.status <> 'unknown' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if v_stage.outcome_hash = v_hash then
    return pg_catalog.jsonb_build_object('idempotent', true, 'status', 'unknown', 'parentStatus', v_run.status);
  end if;
  if (p_outcome ->> 'provider') is distinct from v_stage.provider
     or (p_outcome ->> 'model') is distinct from v_stage.model then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_status = 'succeeded' then
    update public.student_tutor_ai_stages
    set status = 'succeeded',
        phrases = v_phrases,
        error_code = null,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = nullif(p_outcome ->> 'inputTokens', '')::integer,
        output_tokens = nullif(p_outcome ->> 'outputTokens', '')::integer,
        cached_input_tokens = nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
        estimated_cost_usd = nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
        latency_ms = coalesce(nullif(p_outcome ->> 'latencyMs', '')::integer, v_stage.latency_ms)
    where run_id = p_run_id and stage = 'expansion';
  else
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.student_tutor_ai_stages
    set status = 'failed',
        phrases = null,
        error_code = p_outcome ->> 'errorCode',
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = nullif(p_outcome ->> 'inputTokens', '')::integer,
        output_tokens = nullif(p_outcome ->> 'outputTokens', '')::integer,
        cached_input_tokens = nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
        estimated_cost_usd = nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
        latency_ms = coalesce(nullif(p_outcome ->> 'latencyMs', '')::integer, v_stage.latency_ms)
    where run_id = p_run_id and stage = 'expansion';
  end if;
  return pg_catalog.jsonb_build_object(
    'idempotent', false,
    'status', v_status,
    'parentStatus', v_run.status,
    'recordedAt', v_now
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when invalid_text_representation then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.student_tutor_reconcile_expansion(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_reconcile_expansion(uuid, uuid, jsonb)
  to service_role;

create or replace function public.student_tutor_read_run(p_student_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_run public.student_tutor_ai_runs%rowtype;
begin
  select * into v_run from public.student_tutor_ai_runs where id = p_run_id;
  if not found then
    return null;
  end if;
  if v_run.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  return public.student_tutor_run_json(v_run, true);
end;
$fn$;

revoke all on function public.student_tutor_read_run(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_read_run(uuid, uuid) to service_role;

-- Shared daily cap for a new reservation. An outcome insert, marked for this
-- transaction by ai_usage_record_outcome, keeps the row and does not take a unit.
-- The lock timeout is on this function so a direct insert waits at most 3 seconds.
create or replace function public.ai_usage_logs_enforce_allowance()
returns trigger
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_limit integer;
  v_used integer;
  v_outcome boolean := pg_catalog.current_setting('eps.ai_usage_outcome', true) = '1';
begin
  if v_outcome then
    new.counts_allowance := false;
  else
    new.counts_allowance := true;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student-ai:' || new.student_id::text, 0));
  if not new.counts_allowance then
    return new;
  end if;
  v_limit := public.student_tutor_require(new.student_id);
  select coalesce(sum(request_units), 0)::integer into v_used
  from public.ai_usage_logs
  where student_id = new.student_id
    and counts_allowance
    and created_at >= pg_catalog.date_trunc('day', pg_catalog.clock_timestamp());
  if v_used + new.request_units > v_limit then
    raise exception 'TUTOR_AI_LIMIT' using errcode = 'P0001';
  end if;
  return new;
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.ai_usage_logs_enforce_allowance() from public, anon, authenticated, service_role;

drop trigger if exists ai_usage_logs_enforce_allowance on public.ai_usage_logs;
create trigger ai_usage_logs_enforce_allowance
  before insert on public.ai_usage_logs
  for each row execute function public.ai_usage_logs_enforce_allowance();

create or replace function public.ai_usage_record_outcome(
  p_student_id uuid,
  p_feature public.ai_feature,
  p_response_status public.ai_response_status,
  p_request_units integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id uuid;
begin
  if p_student_id is null or p_request_units is null or p_request_units <= 0 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  perform pg_catalog.set_config('eps.ai_usage_outcome', '1', true);
  insert into public.ai_usage_logs (student_id, feature, request_units, response_status, counts_allowance)
  values (p_student_id, p_feature, p_request_units, p_response_status, false)
  returning id into v_id;
  perform pg_catalog.set_config('eps.ai_usage_outcome', '', true);
  return v_id;
exception
  when others then
    perform pg_catalog.set_config('eps.ai_usage_outcome', '', true);
    raise;
end;
$fn$;

revoke all on function public.ai_usage_record_outcome(uuid, public.ai_feature, public.ai_response_status, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_usage_record_outcome(uuid, public.ai_feature, public.ai_response_status, integer)
  to service_role;
