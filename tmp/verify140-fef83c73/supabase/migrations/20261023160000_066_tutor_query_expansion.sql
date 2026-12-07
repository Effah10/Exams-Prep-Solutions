-- Optional admin tutor query expansion. Migrations 053–065 are unchanged.
-- One parent run remains the daily allowance and the answer record.
-- The expansion call is a separate stage on that same run.
-- Search phrases are not teaching evidence. The model cannot change scope.
-- Each function is its own short transaction. Do not call the provider inside one.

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
     and not (
       (old.status = 'dispatched' and new.status = 'unknown')
       or (old.status = 'reserved' and new.status = 'unknown')
     ) then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.tutor_ai_answer_runs_protect() from public, anon, authenticated, service_role;

create table public.tutor_ai_run_stages (
  run_id uuid not null references public.tutor_ai_answer_runs (id) on delete cascade,
  stage text not null check (stage = 'expansion'),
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
  dispatched_at timestamptz not null,
  completed_at timestamptz,
  resolved_at timestamptz,
  primary key (run_id, stage),
  check (
    (
      status = 'dispatched'
      and completed_at is null
      and phrases is null
      and error_code is null
      and outcome_hash is null
      and outcome_certainty is null
      and uncertainty_detail is null
      and uncertainty_error_code is null
      and resolved_at is null
    )
    or (
      status = 'succeeded'
      and completed_at is not null
      and phrases is not null
      and pg_catalog.jsonb_typeof(phrases) = 'array'
      and pg_catalog.jsonb_array_length(phrases) <= 3
      and error_code is null
      and outcome_hash is not null
      and outcome_certainty = 'confirmed'
      and latency_ms is not null
      and (
        (uncertainty_error_code is null and uncertainty_detail is null and resolved_at is null)
        or (
          uncertainty_error_code is not null
          and uncertainty_detail is not null
          and resolved_at is not null
          and provider_detail = uncertainty_detail
        )
      )
    )
    or (
      status = 'failed'
      and completed_at is not null
      and phrases is null
      and error_code is not null
      and outcome_hash is not null
      and outcome_certainty = 'confirmed'
      and latency_ms is not null
      and (
        (uncertainty_error_code is null and uncertainty_detail is null and resolved_at is null)
        or (
          uncertainty_error_code is not null
          and uncertainty_detail is not null
          and resolved_at is not null
          and provider_detail = uncertainty_detail
        )
      )
    )
    or (
      status = 'unknown'
      and completed_at is not null
      and phrases is null
      and error_code is not null
      and outcome_hash is not null
      and outcome_certainty = 'unknown'
      and latency_ms is not null
      and uncertainty_error_code = error_code
      and uncertainty_detail is not null
      and provider_detail = uncertainty_detail
      and resolved_at is null
    )
  )
);

comment on table public.tutor_ai_run_stages is
  'One expansion call for an admin tutor run. Phrases are search aids only. Answer usage stays on the parent run.';

alter table public.tutor_ai_run_stages enable row level security;
revoke all on table public.tutor_ai_run_stages from public, anon, authenticated, service_role;

create or replace function public.tutor_ai_run_stages_protect()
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
     or (old.uncertainty_detail is not null and new.uncertainty_detail is distinct from old.uncertainty_detail)
     or (old.uncertainty_error_code is not null and new.uncertainty_error_code is distinct from old.uncertainty_error_code)
     or (old.provider_detail is not null and new.provider_detail is distinct from old.provider_detail)
     or (old.resolved_at is not null and new.resolved_at is distinct from old.resolved_at) then
    raise exception 'TUTOR_AI_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.tutor_ai_run_stages_protect() from public, anon, authenticated, service_role;

create trigger tutor_ai_run_stages_protect
  before update or delete on public.tutor_ai_run_stages
  for each row execute function public.tutor_ai_run_stages_protect();

create or replace function public.tutor_ai_read_expansion(p_run_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_stage public.tutor_ai_run_stages%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.tutor_ai_answer_runs where id = p_run_id) then
    raise exception 'TUTOR_AI_NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_stage
  from public.tutor_ai_run_stages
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
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_read_expansion(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_read_expansion(uuid) to service_role;

-- Writes the dispatch row before the expansion HTTP call. A second call does not acquire it.
create or replace function public.tutor_ai_mark_expansion_dispatched(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
  v_stage public.tutor_ai_run_stages%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  -- Same order as 064: admin advisory lock, then the parent row, then the stage.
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
  if v_run.status <> 'reserved' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;

  select * into v_stage
  from public.tutor_ai_run_stages
  where run_id = p_run_id and stage = 'expansion'
  for update;
  if found then
    return pg_catalog.jsonb_build_object(
      'acquired', false,
      'status', v_stage.status,
      'phrases', coalesce(v_stage.phrases, '[]'::jsonb)
    );
  end if;

  insert into public.tutor_ai_run_stages (
    run_id, stage, status, provider, model, dispatched_at
  ) values (
    p_run_id, 'expansion', 'dispatched', v_run.provider, v_run.model, v_now
  );

  return pg_catalog.jsonb_build_object('acquired', true, 'status', 'dispatched', 'phrases', '[]'::jsonb);
exception
  when unique_violation then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_mark_expansion_dispatched(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_mark_expansion_dispatched(uuid) to service_role;

create or replace function public.tutor_ai_complete_expansion(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
  v_stage public.tutor_ai_run_stages%rowtype;
  v_status text := p_outcome ->> 'status';
  v_hash text := p_outcome ->> 'outcomeHash';
  v_phrases jsonb := coalesce(p_outcome -> 'phrases', '[]'::jsonb);
  v_uncertain text;
  v_detail text;
  v_tokens integer;
  v_output integer;
  v_cached integer;
  v_latency integer;
  v_cost numeric;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null or p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_status not in ('succeeded', 'failed', 'unknown')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  -- Same order as 064: admin advisory lock, then the parent row, then the stage.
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
  select * into v_stage
  from public.tutor_ai_run_stages
  where run_id = p_run_id and stage = 'expansion'
  for update;
  if not found then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if v_stage.status in ('succeeded', 'failed', 'unknown') then
    if v_stage.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object(
        'idempotent', true,
        'status', v_stage.status,
        'phrases', coalesce(v_stage.phrases, '[]'::jsonb)
      );
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if (p_outcome ->> 'provider') is distinct from v_stage.provider
     or (p_outcome ->> 'model') is distinct from v_stage.model then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_run.status <> 'reserved' or v_stage.status <> 'dispatched' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;

  v_detail := pg_catalog.left(pg_catalog.btrim(coalesce(p_outcome ->> 'providerDetail', '')), 400);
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
  if nullif(p_outcome ->> 'latencyMs', '') is null or (p_outcome ->> 'latencyMs') !~ '^[0-9]+$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  v_latency := (p_outcome ->> 'latencyMs')::integer;
  if nullif(p_outcome ->> 'estimatedCostUsd', '') is null then
    v_cost := null;
  elsif (p_outcome ->> 'estimatedCostUsd') ~ '^[0-9]+(\.[0-9]{1,6})?$' then
    v_cost := (p_outcome ->> 'estimatedCostUsd')::numeric;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  if v_status = 'succeeded' then
    if pg_catalog.jsonb_typeof(v_phrases) <> 'array' or pg_catalog.jsonb_array_length(v_phrases) > 3 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_phrases) as item
      where pg_catalog.jsonb_typeof(item) <> 'string'
         or pg_catalog.char_length(pg_catalog.btrim(item #>> '{}')) < 2
         or pg_catalog.char_length(pg_catalog.btrim(item #>> '{}')) > 80
         or pg_catalog.btrim(item #>> '{}') ~ '[[:cntrl:]]'
    ) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    update public.tutor_ai_run_stages
    set status = 'succeeded',
        phrases = v_phrases,
        error_code = null,
        provider_detail = v_detail,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        completed_at = v_now
    where run_id = p_run_id and stage = 'expansion';
  elsif v_status = 'unknown' then
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    v_uncertain := coalesce(v_detail, p_outcome ->> 'errorCode');
    update public.tutor_ai_run_stages
    set status = 'unknown',
        phrases = null,
        error_code = p_outcome ->> 'errorCode',
        provider_detail = v_uncertain,
        uncertainty_detail = v_uncertain,
        uncertainty_error_code = p_outcome ->> 'errorCode',
        outcome_hash = v_hash,
        outcome_certainty = 'unknown',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        completed_at = v_now
    where run_id = p_run_id and stage = 'expansion';
  else
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_run_stages
    set status = 'failed',
        phrases = null,
        error_code = p_outcome ->> 'errorCode',
        provider_detail = v_detail,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        completed_at = v_now
    where run_id = p_run_id and stage = 'expansion';
  end if;

  return pg_catalog.jsonb_build_object(
    'idempotent', false,
    'status', v_status,
    'phrases', case when v_status = 'succeeded' then v_phrases else '[]'::jsonb end
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_complete_expansion(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_complete_expansion(uuid, jsonb) to service_role;

-- Closes a reserved parent after expansion, with no answer-provider call.
-- Succeeded is only insufficient evidence. An answer still uses tutor_ai_complete_answer_run.
create or replace function public.tutor_ai_complete_reserved_run(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
  v_stage public.tutor_ai_run_stages%rowtype;
  v_status text := p_outcome ->> 'status';
  v_hash text := p_outcome ->> 'outcomeHash';
  v_detail text;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null or p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_status not in ('succeeded', 'failed', 'unknown')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
     or (p_outcome ->> 'providerCalled') = 'true' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  -- Same order as 064: admin advisory lock, then the parent row, then the stage.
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

  if v_run.status in ('succeeded', 'failed', 'unknown') then
    if v_run.outcome_hash = v_hash then
      return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_run.status, 'idempotent', true);
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_run.status <> 'reserved' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;

  select * into v_stage
  from public.tutor_ai_run_stages
  where run_id = p_run_id and stage = 'expansion'
  for update;
  if not found then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if (v_status = 'succeeded' and v_stage.status <> 'succeeded')
     or (v_status = 'failed' and v_stage.status <> 'failed')
     or (v_status = 'unknown' and v_stage.status <> 'unknown') then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;

  v_detail := pg_catalog.left(pg_catalog.btrim(coalesce(p_outcome ->> 'providerDetail', '')), 400);
  if v_detail = '' then
    v_detail := null;
  end if;

  if v_status = 'succeeded' then
    if coalesce(p_outcome ->> 'answerStatus', '') <> 'insufficient_evidence'
       or nullif(p_outcome ->> 'answerText', '') is not null
       or nullif(pg_catalog.btrim(coalesce(p_outcome ->> 'insufficientReason', '')), '') is null
       or pg_catalog.char_length(pg_catalog.btrim(p_outcome ->> 'insufficientReason')) > 80 then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_answer_runs
    set status = 'succeeded',
        provider_called = false,
        answer_status = 'insufficient_evidence',
        answer_text = null,
        citation_ids = '[]'::jsonb,
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        insufficient_reason = pg_catalog.btrim(p_outcome ->> 'insufficientReason'),
        error_code = null,
        provider_detail = v_detail,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = null,
        output_tokens = null,
        cached_input_tokens = null,
        estimated_cost_usd = null,
        latency_ms = null,
        dispatched_at = v_now,
        completed_at = v_now
    where id = p_run_id;
  elsif v_status = 'unknown' then
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_answer_runs
    set status = 'unknown',
        provider_called = false,
        error_code = p_outcome ->> 'errorCode',
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        provider_detail = coalesce(v_detail, p_outcome ->> 'errorCode'),
        uncertainty_detail = coalesce(v_detail, p_outcome ->> 'errorCode'),
        uncertainty_error_code = p_outcome ->> 'errorCode',
        outcome_hash = v_hash,
        outcome_certainty = 'unknown',
        dispatched_at = v_now,
        completed_at = v_now
    where id = p_run_id;
  else
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_answer_runs
    set status = 'failed',
        provider_called = false,
        error_code = p_outcome ->> 'errorCode',
        teaching_ids = coalesce(p_outcome -> 'teachingIds', '[]'::jsonb),
        syllabus_ids = coalesce(p_outcome -> 'syllabusIds', '[]'::jsonb),
        provider_detail = v_detail,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        dispatched_at = v_now,
        completed_at = v_now
    where id = p_run_id;
  end if;

  return pg_catalog.jsonb_build_object('runId', p_run_id, 'status', v_status, 'idempotent', false);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_complete_reserved_run(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_complete_reserved_run(uuid, jsonb) to service_role;

-- Records a confirmed expansion result the server already holds. Does not call a provider.
-- A reserved parent stays reserved when the phrases are confirmed, so Ask tutor can continue
-- without another expansion call. A confirmed failure closes that reserved parent.
-- An unknown or finished parent is not reopened and is not sent to a provider.
create or replace function public.tutor_ai_reconcile_unknown_expansion(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_actor uuid;
  v_run public.tutor_ai_answer_runs%rowtype;
  v_stage public.tutor_ai_run_stages%rowtype;
  v_status text := p_outcome ->> 'status';
  v_hash text := p_outcome ->> 'outcomeHash';
  v_phrases jsonb := coalesce(p_outcome -> 'phrases', '[]'::jsonb);
  v_tokens integer;
  v_output integer;
  v_cached integer;
  v_latency integer;
  v_cost numeric;
  v_action text;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_run_id is null or p_outcome is null or pg_catalog.jsonb_typeof(p_outcome) <> 'object' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_status not in ('succeeded', 'failed')
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$' then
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
  select * into v_stage
  from public.tutor_ai_run_stages
  where run_id = p_run_id and stage = 'expansion'
  for update;
  if not found then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if v_stage.status in ('succeeded', 'failed') then
    if v_stage.outcome_hash = v_hash then
      v_action := case
        when v_run.status = 'dispatched' then 'unchanged'
        when v_run.status = 'reserved' and v_stage.status = 'succeeded' then 'resume'
        else 'closed'
      end;
      return pg_catalog.jsonb_build_object(
        'idempotent', true,
        'status', v_stage.status,
        'phrases', coalesce(v_stage.phrases, '[]'::jsonb),
        'parentStatus', v_run.status,
        'parentAction', v_action
      );
    end if;
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
  end if;
  if v_stage.status <> 'unknown' then
    raise exception 'TUTOR_AI_NOT_PENDING' using errcode = 'P0001';
  end if;
  if v_stage.outcome_hash = v_hash then
    v_action := case
      when v_run.status = 'dispatched' then 'unchanged'
      when v_run.status = 'reserved' and v_stage.status = 'succeeded' then 'resume'
      else 'closed'
    end;
    return pg_catalog.jsonb_build_object(
      'idempotent', true,
      'status', 'unknown',
      'phrases', '[]'::jsonb,
      'parentStatus', v_run.status,
      'parentAction', v_action
    );
  end if;
  if (p_outcome ->> 'provider') is distinct from v_stage.provider
     or (p_outcome ->> 'model') is distinct from v_stage.model then
    raise exception 'TUTOR_AI_CONFLICT' using errcode = 'P0001';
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
  if nullif(p_outcome ->> 'latencyMs', '') is null or (p_outcome ->> 'latencyMs') !~ '^[0-9]+$' then
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;
  v_latency := (p_outcome ->> 'latencyMs')::integer;
  if nullif(p_outcome ->> 'estimatedCostUsd', '') is null then
    v_cost := null;
  elsif (p_outcome ->> 'estimatedCostUsd') ~ '^[0-9]+(\.[0-9]{1,6})?$' then
    v_cost := (p_outcome ->> 'estimatedCostUsd')::numeric;
  else
    raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
  end if;

  if v_status = 'succeeded' then
    if pg_catalog.jsonb_typeof(v_phrases) <> 'array' or pg_catalog.jsonb_array_length(v_phrases) > 3 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_phrases) as item
      where pg_catalog.jsonb_typeof(item) <> 'string'
         or pg_catalog.char_length(pg_catalog.btrim(item #>> '{}')) < 2
         or pg_catalog.char_length(pg_catalog.btrim(item #>> '{}')) > 80
         or pg_catalog.btrim(item #>> '{}') ~ '[[:cntrl:]]'
    ) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    update public.tutor_ai_run_stages
    set status = 'succeeded',
        phrases = v_phrases,
        error_code = null,
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        resolved_at = v_now
    where run_id = p_run_id and stage = 'expansion';
  else
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'TUTOR_AI_INVALID_RESULT' using errcode = 'P0001';
    end if;
    update public.tutor_ai_run_stages
    set status = 'failed',
        phrases = null,
        error_code = p_outcome ->> 'errorCode',
        outcome_hash = v_hash,
        outcome_certainty = 'confirmed',
        input_tokens = v_tokens,
        output_tokens = v_output,
        cached_input_tokens = v_cached,
        estimated_cost_usd = v_cost,
        latency_ms = v_latency,
        resolved_at = v_now
    where run_id = p_run_id and stage = 'expansion';
    if v_run.status = 'reserved' then
      update public.tutor_ai_answer_runs
      set status = 'failed',
          provider_called = false,
          error_code = p_outcome ->> 'errorCode',
          outcome_hash = v_hash,
          outcome_certainty = 'confirmed',
          dispatched_at = v_now,
          completed_at = v_now
      where id = p_run_id;
      v_run.status := 'failed';
    end if;
  end if;

  if v_status = 'succeeded' and v_run.status = 'reserved' then
    v_action := 'resume';
  elsif v_run.status = 'dispatched' then
    v_action := 'unchanged';
  else
    v_action := 'closed';
  end if;

  return pg_catalog.jsonb_build_object(
    'idempotent', false,
    'status', v_status,
    'phrases', case when v_status = 'succeeded' then v_phrases else '[]'::jsonb end,
    'parentStatus', v_run.status,
    'parentAction', v_action
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_ai_reconcile_unknown_expansion(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.tutor_ai_reconcile_unknown_expansion(uuid, jsonb) to service_role;
