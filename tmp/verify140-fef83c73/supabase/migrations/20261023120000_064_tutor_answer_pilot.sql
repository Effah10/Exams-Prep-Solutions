-- Admin tutor answer pilot usage.
-- 053–063 stay unchanged. Student chat stays disabled.
-- ai_usage_logs is not reused: it is student-owned and has no model or token fields.
--
-- A run is reserved under one per-admin lock, marked dispatched in a short
-- transaction, then the provider is called only after that transaction commits.
-- reserved | dispatched | unknown still occupy the daily cap and block another
-- provider call for that question. Confirmed failures are status failed.
-- There is no age-based abandon.
-- A timeout does not prove that the provider avoided a charge. DeepSeek returns
-- the chat completion in that same HTTP response and this server stores no
-- request id that could be fetched later. tutor_ai_reconcile_unknown_run records
-- a confirmed result the server already holds. It does not call the provider.

create table public.tutor_ai_settings (
  singleton boolean primary key default true check (singleton),
  run_limit integer not null check (run_limit between 1 and 100)
);

insert into public.tutor_ai_settings (singleton, run_limit) values (true, 20);

comment on table public.tutor_ai_settings is
  'Trusted tutor answer cap. Authenticated clients cannot write it.';

alter table public.tutor_ai_settings enable row level security;
revoke all on table public.tutor_ai_settings from public, anon, authenticated, service_role;

create table public.tutor_ai_answer_runs (
  id uuid primary key,
  requested_by uuid not null references public.profiles (id) on delete cascade,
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
      status = 'succeeded'
      and dispatched_at is not null
      and completed_at is not null
      and answer_status is not null
      and error_code is null
      and outcome_hash is not null
      and outcome_certainty = 'confirmed'
      and (
        (uncertainty_error_code is null and uncertainty_detail is null and resolved_at is null)
        or (uncertainty_error_code is not null and uncertainty_detail is not null and resolved_at is not null and provider_detail = uncertainty_detail)
      )
    )
    or (
      status = 'failed'
      and dispatched_at is not null
      and completed_at is not null
      and answer_status is null
      and answer_text is null
      and error_code is not null
      and outcome_hash is not null
      and outcome_certainty = 'confirmed'
      and (
        (uncertainty_error_code is null and uncertainty_detail is null and resolved_at is null)
        or (uncertainty_error_code is not null and uncertainty_detail is not null and resolved_at is not null and provider_detail = uncertainty_detail)
      )
    )
    or (
      status = 'unknown'
      and dispatched_at is not null
      and completed_at is not null
      and answer_status is null
      and answer_text is null
      and error_code is not null
      and outcome_hash is not null
      and outcome_certainty = 'unknown'
      and uncertainty_error_code = error_code
      and uncertainty_detail is not null
      and provider_detail = uncertainty_detail
      and resolved_at is null
    )
  ),
  check (answer_status is distinct from 'answered' or answer_text is not null)
);

comment on table public.tutor_ai_answer_runs is
  'Admin tutor answer pilot provenance. Unknown and dispatched runs keep their slot and are not sent again. A later confirmed result may be recorded on the same unknown run. A citation does not verify the answer.';

create unique index tutor_ai_answer_runs_open_question
  on public.tutor_ai_answer_runs (requested_by, question_hash, country_code, curriculum_code, subject_id, level_code, language_code)
  where status in ('reserved', 'dispatched', 'unknown');

create index tutor_ai_answer_runs_actor_day_idx
  on public.tutor_ai_answer_runs (requested_by, created_at desc);

alter table public.tutor_ai_answer_runs enable row level security;
revoke all on table public.tutor_ai_answer_runs from public, anon, authenticated, service_role;

create or replace function public.tutor_ai_answer_runs_protect()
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
     or new.requested_by is distinct from old.requested_by
     or new.question_hash is distinct from old.question_hash
     or new.input_hash is distinct from old.input_hash
     or new.country_code is distinct from old.country_code
     or new.curriculum_code is distinct from old.curriculum_code
     or new.subject_id is distinct from old.subject_id
     or new.level_code is distinct from old.level_code
     or new.language_code is distinct from old.language_code
     or new.provider is distinct from old.provider
     or new.model is distinct from old.model
     or new.created_at is distinct from old.created_at
     or (old.dispatched_at is not null and new.dispatched_at is distinct from old.dispatched_at)
     or (old.completed_at is not null and new.completed_at is distinct from old.completed_at)
     or (old.provider_detail is not null and new.provider_detail is distinct from old.provider_detail)
     or (old.uncertainty_detail is not null and new.uncertainty_detail is distinct from old.uncertainty_detail)
     or (old.uncertainty_error_code is not null and new.uncertainty_error_code is distinct from old.uncertainty_error_code)
     or (old.resolved_at is not null and new.resolved_at is distinct from old.resolved_at) then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  if (new.uncertainty_detail is distinct from old.uncertainty_detail or new.uncertainty_error_code is distinct from old.uncertainty_error_code)
     and not (old.status = 'dispatched' and new.status = 'unknown') then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.tutor_ai_answer_runs_protect() from public, anon, authenticated, service_role;

create trigger tutor_ai_answer_runs_protect
  before update or delete on public.tutor_ai_answer_runs
  for each row execute function public.tutor_ai_answer_runs_protect();

create or replace function public.tutor_ai_set_run_limit(p_run_limit integer)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_limit is null or p_run_limit < 1 or p_run_limit > 100 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.tutor_ai_settings
  set run_limit = p_run_limit
  where singleton = true;
  if not found then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_set_run_limit(integer) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_set_run_limit(integer) to service_role;

create or replace function public.admin_begin_tutor_ai_answer(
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
  v_uid uuid := public.tutor_knowledge_require('content.edit');
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_limit integer;
  v_count integer;
  v_existing public.tutor_ai_answer_runs%rowtype;
  v_hit boolean := false;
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

  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tutor-ai-answer:' || v_uid::text, 0));
  exception
    when lock_not_available or deadlock_detected then
      raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  end;

  select run_limit into v_limit from public.tutor_ai_settings where singleton = true;
  if v_limit is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_existing
  from public.tutor_ai_answer_runs
  where id = p_operation_id
    and requested_by = v_uid;
  v_hit := found;
  if v_hit then
    if v_existing.question_hash is distinct from p_question_hash
       or v_existing.country_code is distinct from v_country
       or v_existing.curriculum_code is distinct from v_curriculum
       or v_existing.subject_id is distinct from p_subject_id
       or v_existing.level_code is distinct from v_level
       or v_existing.language_code is distinct from v_language then
      raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
    end if;
  else
    select * into v_existing
    from public.tutor_ai_answer_runs
    where requested_by = v_uid
      and status in ('reserved', 'dispatched', 'unknown')
      and question_hash = p_question_hash
      and country_code = v_country
      and curriculum_code = v_curriculum
      and subject_id = p_subject_id
      and level_code = v_level
      and language_code = v_language;
    v_hit := found;
  end if;

  if v_hit then
    return pg_catalog.jsonb_build_object(
      'runId', v_existing.id,
      'status', v_existing.status,
      'resumed', true,
      'runLimit', v_limit,
      'answerStatus', v_existing.answer_status,
      'answerText', v_existing.answer_text,
      'citationIds', v_existing.citation_ids,
      'insufficientReason', v_existing.insufficient_reason,
      'errorCode', v_existing.error_code,
      'providerDetail', v_existing.provider_detail,
      'providerCalled', v_existing.provider_called
    );
  end if;

  select count(*)::integer into v_count
  from public.tutor_ai_answer_runs
  where requested_by = v_uid
    and created_at >= pg_catalog.date_trunc('day', v_now);

  if v_count >= v_limit then
    raise exception 'TUTOR_AI_LIMIT' using errcode = 'P0001';
  end if;

  insert into public.tutor_ai_answer_runs (
    id, requested_by, status, provider, model, country_code, curriculum_code, subject_id,
    level_code, language_code, question_hash, input_hash, created_at
  ) values (
    p_operation_id, v_uid, 'reserved', p_provider, p_model, v_country, v_curriculum, p_subject_id,
    v_level, v_language, p_question_hash, p_input_hash, v_now
  );

  return pg_catalog.jsonb_build_object(
    'runId', p_operation_id,
    'status', 'reserved',
    'resumed', false,
    'runCount', v_count + 1,
    'runLimit', v_limit,
    'answerStatus', null,
    'answerText', null,
    'citationIds', '[]'::jsonb,
    'insufficientReason', null,
    'errorCode', null,
    'providerDetail', null,
    'providerCalled', false
  );
exception
  when unique_violation then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_begin_tutor_ai_answer(text, text, uuid, text, text, text, text, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_begin_tutor_ai_answer(text, text, uuid, text, text, text, text, text, text, uuid)
  to authenticated;

-- Commits the dispatch marker before any provider HTTP call. Service role only.
create or replace function public.tutor_ai_mark_dispatched(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null then
    raise exception 'TUTOR_AI_NOT_FOUND' using errcode = 'P0001';
  end if;
  select requested_by into v_actor from public.tutor_ai_answer_runs where id = p_run_id;
  if v_actor is null then
    raise exception 'TUTOR_AI_NOT_FOUND' using errcode = 'P0001';
  end if;
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tutor-ai-answer:' || v_actor::text, 0));
  exception
    when lock_not_available or deadlock_detected then
      raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  end;
  select * into v_run from public.tutor_ai_answer_runs where id = p_run_id for update;
  if v_run.status = 'dispatched' then
    return pg_catalog.jsonb_build_object('runId', p_run_id, 'acquired', false, 'status', 'dispatched');
  end if;
  if v_run.status <> 'reserved' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  update public.tutor_ai_answer_runs
  set status = 'dispatched',
      dispatched_at = pg_catalog.clock_timestamp()
  where id = p_run_id;
  return pg_catalog.jsonb_build_object('runId', p_run_id, 'acquired', true, 'status', 'dispatched');
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_mark_dispatched(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_mark_dispatched(uuid) to service_role;

-- Persists a finished outcome. The same outcome hash succeeds again. A different hash is refused.
create or replace function public.tutor_ai_complete_answer_run(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
  v_status text := p_outcome ->> 'status';
  v_answer_status text := nullif(p_outcome ->> 'answerStatus', '');
  v_hash text := p_outcome ->> 'outcomeHash';
  v_detail text;
  v_tokens integer;
  v_cached integer;
  v_output integer;
  v_latency integer;
  v_cost numeric;
  v_from_unknown boolean := false;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object'
     or coalesce(v_status, '') not in ('succeeded', 'failed', 'unknown')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if coalesce(p_outcome ->> 'provider', '') !~ '^[a-z0-9_-]{1,40}$'
     or coalesce(p_outcome ->> 'model', '') !~ '^[A-Za-z0-9._:/-]{1,80}$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p_outcome -> 'citationIds', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p_outcome -> 'teachingIds', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb)) <> 'array' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  select requested_by into v_actor from public.tutor_ai_answer_runs where id = p_run_id;
  if v_actor is null then
    raise exception 'TUTOR_AI_NOT_FOUND' using errcode = 'P0001';
  end if;
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tutor-ai-answer:' || v_actor::text, 0));
  exception
    when lock_not_available or deadlock_detected then
      raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  end;
  select * into v_run from public.tutor_ai_answer_runs where id = p_run_id for update;
  if v_run.status in ('succeeded', 'failed') then
    if v_run.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_run.status, 'idempotent', true);
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_run.status = 'unknown' then
    if v_run.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_run.status, 'idempotent', true);
    end if;
    if v_status = 'unknown' then
      raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
    end if;
    v_from_unknown := true;
  elsif (p_outcome ->> 'reconcile') = 'true' or v_run.status <> 'dispatched' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if (p_outcome ->> 'provider') is distinct from v_run.provider
     or (p_outcome ->> 'model') is distinct from v_run.model then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;

  v_detail := pg_catalog.left(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(coalesce(p_outcome ->> 'providerDetail', ''), 'sk-[A-Za-z0-9_-]+', '[redacted]', 'g')
    ),
    400
  );
  if v_detail = '' then
    v_detail := null;
  end if;

  if nullif(p_outcome ->> 'inputTokens', '') is null then
    v_tokens := null;
  elsif (p_outcome ->> 'inputTokens') ~ '^[0-9]+$' then
    v_tokens := (p_outcome ->> 'inputTokens')::integer;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if nullif(p_outcome ->> 'outputTokens', '') is null then
    v_output := null;
  elsif (p_outcome ->> 'outputTokens') ~ '^[0-9]+$' then
    v_output := (p_outcome ->> 'outputTokens')::integer;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if nullif(p_outcome ->> 'cachedInputTokens', '') is null then
    v_cached := null;
  elsif (p_outcome ->> 'cachedInputTokens') ~ '^[0-9]+$' then
    v_cached := (p_outcome ->> 'cachedInputTokens')::integer;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if nullif(p_outcome ->> 'latencyMs', '') is null then
    v_latency := null;
  elsif (p_outcome ->> 'latencyMs') ~ '^[0-9]+$' then
    v_latency := (p_outcome ->> 'latencyMs')::integer;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  if nullif(p_outcome ->> 'estimatedCostUsd', '') is null then
    v_cost := null;
  elsif (p_outcome ->> 'estimatedCostUsd') ~ '^[0-9]+(\.[0-9]{1,6})?$' then
    v_cost := (p_outcome ->> 'estimatedCostUsd')::numeric;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  if v_status = 'succeeded' then
    if coalesce(v_answer_status, '') not in ('answered', 'insufficient_evidence') then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    if v_answer_status = 'answered'
       and (nullif(p_outcome ->> 'answerText', '') is null or pg_catalog.char_length(p_outcome ->> 'answerText') > 4000) then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    if v_from_unknown then
      update public.tutor_ai_answer_runs
      set status = 'succeeded',
          answer_status = v_answer_status,
          answer_text = case when v_answer_status = 'answered' then p_outcome ->> 'answerText' else null end,
          citation_ids = coalesce(p_outcome -> 'citationIds', '[]'::jsonb),
          teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
          syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
          insufficient_reason = nullif(p_outcome ->> 'insufficientReason', ''),
          error_code = null,
          outcome_hash = v_hash,
          outcome_certainty = 'confirmed',
          input_tokens = v_tokens,
          output_tokens = v_output,
          cached_input_tokens = v_cached,
          estimated_cost_usd = v_cost,
          latency_ms = v_latency,
          resolved_at = v_now
      where id = p_run_id;
    else
      update public.tutor_ai_answer_runs
      set status = 'succeeded',
          provider_called = (p_outcome ->> 'providerCalled') = 'true',
          answer_status = v_answer_status,
          answer_text = case when v_answer_status = 'answered' then p_outcome ->> 'answerText' else null end,
          citation_ids = coalesce(p_outcome -> 'citationIds', '[]'::jsonb),
          teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
          syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
          insufficient_reason = nullif(p_outcome ->> 'insufficientReason', ''),
          provider_detail = v_detail,
          outcome_hash = v_hash,
          outcome_certainty = 'confirmed',
          input_tokens = v_tokens,
          output_tokens = v_output,
          cached_input_tokens = v_cached,
          estimated_cost_usd = v_cost,
          latency_ms = v_latency,
          completed_at = v_now
      where id = p_run_id;
    end if;
  elsif v_from_unknown then
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_answer_runs
    set status = 'failed',
        error_code = p_outcome ->> 'errorCode',
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        resolved_at = v_now
    where id = p_run_id;
  else
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_answer_runs
    set status = v_status,
        provider_called = (p_outcome ->> 'providerCalled') = 'true',
        error_code = p_outcome ->> 'errorCode',
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        provider_detail = case when v_status = 'unknown' then coalesce(v_detail, p_outcome ->> 'errorCode') else v_detail end,
        uncertainty_detail = case when v_status = 'unknown' then coalesce(v_detail, p_outcome ->> 'errorCode') else null end,
        uncertainty_error_code = case when v_status = 'unknown' then p_outcome ->> 'errorCode' else null end,
        outcome_hash = v_hash,
        outcome_certainty = case when v_status = 'unknown' then 'unknown' else 'confirmed' end,
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        completed_at = v_now
    where id = p_run_id;
  end if;

  return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_status, 'idempotent', false);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_complete_answer_run(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_complete_answer_run(uuid, jsonb) to service_role;

-- Explicit service-role resolution of one unknown run. Does not call the provider.
create or replace function public.tutor_ai_reconcile_unknown_run(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object'
     or coalesce(p_outcome ->> 'status', '') not in ('succeeded', 'failed') then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  return public.tutor_ai_complete_answer_run(p_run_id, p_outcome || pg_catalog.jsonb_build_object('reconcile', true));
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_reconcile_unknown_run(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_reconcile_unknown_run(uuid, jsonb) to service_role;
