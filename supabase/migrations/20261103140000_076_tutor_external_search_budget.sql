-- 076: Stage B2 external search budget, provider quota, and public search-hit cache.
-- Does not enable live search. Search accounting stays separate from student AI allowance.
-- Student answer text must never be stored in the public search cache.
-- Ledger states: reserved → dispatched → completed | uncertain.
-- Uncertain (ambiguous timeout) is never released and still counts against budgets.

alter table public.student_tutor_ai_runs
  add column if not exists external_citations jsonb not null default '[]'::jsonb
  check (jsonb_typeof(external_citations) = 'array');

comment on column public.student_tutor_ai_runs.external_citations is
  'Official examination page citations for verified_external answers. Private to the run; never written to the shared search cache.';

create table if not exists public.tutor_external_search_ledger (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  operation_id uuid not null,
  day_key text not null check (day_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  month_key text not null check (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  status text not null check (status in ('reserved', 'dispatched', 'completed', 'uncertain', 'failed')),
  provider text null check (provider is null or provider in ('tavily', 'deepseek', 'fake')),
  cache_hit boolean not null default false,
  charge_state text not null default 'none'
    check (charge_state in ('none', 'confirmed', 'uncertain')),
  created_at timestamptz not null default clock_timestamp(),
  dispatched_at timestamptz null,
  completed_at timestamptz null
);

comment on table public.tutor_external_search_ledger is
  'Atomic reservations for external search. reserved/dispatched/completed/uncertain count toward budgets; uncertain is never released after a possible provider charge.';

create unique index if not exists tutor_external_search_ledger_operation_uidx
  on public.tutor_external_search_ledger (operation_id)
  where status in ('reserved', 'dispatched', 'completed', 'uncertain');

create index if not exists tutor_external_search_ledger_student_day_idx
  on public.tutor_external_search_ledger (student_id, day_key)
  where status in ('reserved', 'dispatched', 'completed', 'uncertain') and cache_hit = false;

create index if not exists tutor_external_search_ledger_day_idx
  on public.tutor_external_search_ledger (day_key)
  where status in ('reserved', 'dispatched', 'completed', 'uncertain') and cache_hit = false;

create index if not exists tutor_external_search_ledger_month_idx
  on public.tutor_external_search_ledger (month_key)
  where status in ('reserved', 'dispatched', 'completed', 'uncertain') and cache_hit = false;

alter table public.tutor_external_search_ledger enable row level security;
revoke all on table public.tutor_external_search_ledger from public, anon, authenticated;
grant all on table public.tutor_external_search_ledger to service_role;

create table if not exists public.tutor_external_search_cache (
  cache_key text primary key,
  hits jsonb not null check (jsonb_typeof(hits) = 'array'),
  provider text not null check (provider in ('tavily', 'deepseek', 'fake')),
  domain_policy_version text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);

comment on table public.tutor_external_search_cache is
  'Shared official-page discovery hits only. Must never store student questions, answers, or identifiers.';

alter table public.tutor_external_search_cache enable row level security;
revoke all on table public.tutor_external_search_cache from public, anon, authenticated;
grant all on table public.tutor_external_search_cache to service_role;

create table if not exists public.tutor_external_provider_quota (
  provider text primary key check (provider in ('tavily', 'deepseek')),
  free_exhausted_at timestamptz null,
  free_renewed_at timestamptz null,
  spend_month_key text null check (spend_month_key is null or spend_month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  spend_usd numeric(12, 6) not null default 0 check (spend_usd >= 0),
  updated_at timestamptz not null default clock_timestamp()
);

comment on table public.tutor_external_provider_quota is
  'Provider free-allowance exhaustion and DeepSeek Search spend. Renewal is explicit; do not assume calendar-month reset.';

alter table public.tutor_external_provider_quota enable row level security;
revoke all on table public.tutor_external_provider_quota from public, anon, authenticated;
grant all on table public.tutor_external_provider_quota to service_role;

-- ---------------------------------------------------------------------------
-- Budget RPCs
-- ---------------------------------------------------------------------------

create or replace function public.tutor_external_reserve_search(
  p_student_id uuid,
  p_operation_id uuid,
  p_day_key text,
  p_month_key text,
  p_student_day_limit integer,
  p_app_day_limit integer,
  p_month_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_student_day integer;
  v_app_day integer;
  v_month integer;
  v_id uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if p_student_id is null or p_operation_id is null
     or p_day_key is null or p_month_key is null
     or p_day_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or p_month_key !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_student_id and role = 'student'
  ) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.tutor_external_search_ledger
    where operation_id = p_operation_id
      and status in ('reserved', 'dispatched', 'completed', 'uncertain')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'operation_exists');
  end if;

  select count(*)::integer into v_student_day
  from public.tutor_external_search_ledger
  where student_id = p_student_id
    and day_key = p_day_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  if v_student_day >= greatest(p_student_day_limit, 0) then
    return jsonb_build_object('ok', false, 'reason', 'student_day_limit');
  end if;

  select count(*)::integer into v_app_day
  from public.tutor_external_search_ledger
  where day_key = p_day_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  if v_app_day >= greatest(p_app_day_limit, 0) then
    return jsonb_build_object('ok', false, 'reason', 'app_day_limit');
  end if;

  select count(*)::integer into v_month
  from public.tutor_external_search_ledger
  where month_key = p_month_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  if v_month >= greatest(p_month_limit, 0) then
    return jsonb_build_object('ok', false, 'reason', 'month_limit');
  end if;

  insert into public.tutor_external_search_ledger (
    student_id, operation_id, day_key, month_key, status, provider, cache_hit, charge_state
  ) values (
    p_student_id, p_operation_id, p_day_key, p_month_key, 'reserved', null, false, 'none'
  )
  returning id into v_id;

  return jsonb_build_object('ok', true, 'reservationId', v_id, 'cacheEligible', true);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'operation_exists');
  when lock_not_available or deadlock_detected then
    return jsonb_build_object('ok', false, 'reason', 'busy');
end;
$fn$;

revoke all on function public.tutor_external_reserve_search(uuid, uuid, text, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.tutor_external_reserve_search(uuid, uuid, text, text, integer, integer, integer)
  to service_role;

create or replace function public.tutor_external_mark_search_dispatched(
  p_reservation_id uuid,
  p_provider text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider is null or p_provider not in ('tavily', 'deepseek', 'fake') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.tutor_external_search_ledger
  set status = 'dispatched',
      provider = p_provider,
      dispatched_at = coalesce(dispatched_at, clock_timestamp())
  where id = p_reservation_id
    and status = 'reserved';
  if not found then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
end;
$fn$;

revoke all on function public.tutor_external_mark_search_dispatched(uuid, text)
  from public, anon, authenticated;
grant execute on function public.tutor_external_mark_search_dispatched(uuid, text)
  to service_role;

-- Confirmed provider response (success or finished error). Counts as a used search credit.
create or replace function public.tutor_external_complete_search(
  p_reservation_id uuid,
  p_provider text,
  p_cache_hit boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider is null or p_provider not in ('tavily', 'deepseek', 'fake') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.tutor_external_search_ledger
  set status = 'completed',
      provider = p_provider,
      cache_hit = coalesce(p_cache_hit, false),
      charge_state = 'confirmed',
      completed_at = clock_timestamp()
  where id = p_reservation_id
    and status in ('reserved', 'dispatched', 'completed');
end;
$fn$;

revoke all on function public.tutor_external_complete_search(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.tutor_external_complete_search(uuid, text, boolean)
  to service_role;

-- Ambiguous timeout / dropped connection after dispatch. Never released; still counts.
create or replace function public.tutor_external_mark_search_uncertain(
  p_reservation_id uuid,
  p_provider text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider is null or p_provider not in ('tavily', 'deepseek', 'fake') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.tutor_external_search_ledger
  set status = 'uncertain',
      provider = p_provider,
      charge_state = 'uncertain',
      completed_at = clock_timestamp()
  where id = p_reservation_id
    and status in ('reserved', 'dispatched', 'uncertain');
end;
$fn$;

revoke all on function public.tutor_external_mark_search_uncertain(uuid, text)
  from public, anon, authenticated;
grant execute on function public.tutor_external_mark_search_uncertain(uuid, text)
  to service_role;

-- Confirmed non-success after a finished response still records the credit (same as complete).
create or replace function public.tutor_external_fail_search(
  p_reservation_id uuid,
  p_provider text,
  p_cache_hit boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform public.tutor_external_complete_search(p_reservation_id, p_provider, p_cache_hit);
end;
$fn$;

revoke all on function public.tutor_external_fail_search(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.tutor_external_fail_search(uuid, text, boolean)
  to service_role;

create or replace function public.tutor_external_search_counts(
  p_student_id uuid,
  p_day_key text,
  p_month_key text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_student_day integer;
  v_app_day integer;
  v_month integer;
begin
  select count(*)::integer into v_student_day
  from public.tutor_external_search_ledger
  where student_id = p_student_id
    and day_key = p_day_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  select count(*)::integer into v_app_day
  from public.tutor_external_search_ledger
  where day_key = p_day_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  select count(*)::integer into v_month
  from public.tutor_external_search_ledger
  where month_key = p_month_key
    and status in ('reserved', 'dispatched', 'completed', 'uncertain')
    and cache_hit = false;
  return jsonb_build_object('studentDay', v_student_day, 'appDay', v_app_day, 'month', v_month);
end;
$fn$;

revoke all on function public.tutor_external_search_counts(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.tutor_external_search_counts(uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Cache RPCs (hits only — never student answers)
-- ---------------------------------------------------------------------------

create or replace function public.tutor_external_cache_get(p_cache_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_row public.tutor_external_search_cache%rowtype;
begin
  if p_cache_key is null or length(p_cache_key) < 16 then
    return null;
  end if;
  select * into v_row from public.tutor_external_search_cache where cache_key = p_cache_key;
  if not found then
    return null;
  end if;
  if v_row.expires_at <= clock_timestamp() then
    delete from public.tutor_external_search_cache where cache_key = p_cache_key;
    return null;
  end if;
  return jsonb_build_object(
    'hits', v_row.hits,
    'provider', v_row.provider,
    'domainPolicyVersion', v_row.domain_policy_version,
    'expiresAt', (extract(epoch from v_row.expires_at) * 1000)::bigint
  );
end;
$fn$;

revoke all on function public.tutor_external_cache_get(text) from public, anon, authenticated;
grant execute on function public.tutor_external_cache_get(text) to service_role;

create or replace function public.tutor_external_cache_set(
  p_cache_key text,
  p_hits jsonb,
  p_provider text,
  p_domain_policy_version text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_cache_key is null or length(p_cache_key) < 16
     or p_hits is null or jsonb_typeof(p_hits) <> 'array'
     or p_provider not in ('tavily', 'deepseek', 'fake')
     or p_domain_policy_version is null
     or p_expires_at is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_external_search_cache (cache_key, hits, provider, domain_policy_version, expires_at)
  values (p_cache_key, p_hits, p_provider, p_domain_policy_version, p_expires_at)
  on conflict (cache_key) do update
    set hits = excluded.hits,
        provider = excluded.provider,
        domain_policy_version = excluded.domain_policy_version,
        expires_at = excluded.expires_at;
end;
$fn$;

revoke all on function public.tutor_external_cache_set(text, jsonb, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.tutor_external_cache_set(text, jsonb, text, text, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- Provider quota RPCs (survive restarts)
-- ---------------------------------------------------------------------------

create or replace function public.tutor_external_quota_is_free_exhausted(p_provider text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_row public.tutor_external_provider_quota%rowtype;
begin
  if p_provider not in ('tavily', 'deepseek') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_row from public.tutor_external_provider_quota where provider = p_provider;
  if not found then
    return false;
  end if;
  if v_row.free_exhausted_at is null then
    return false;
  end if;
  if v_row.free_renewed_at is not null and v_row.free_renewed_at >= v_row.free_exhausted_at then
    return false;
  end if;
  return true;
end;
$fn$;

revoke all on function public.tutor_external_quota_is_free_exhausted(text) from public, anon, authenticated;
grant execute on function public.tutor_external_quota_is_free_exhausted(text) to service_role;

create or replace function public.tutor_external_quota_mark_free_exhausted(p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider not in ('tavily', 'deepseek') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_external_provider_quota (provider, free_exhausted_at, updated_at)
  values (p_provider, clock_timestamp(), clock_timestamp())
  on conflict (provider) do update
    set free_exhausted_at = clock_timestamp(),
        updated_at = clock_timestamp();
end;
$fn$;

revoke all on function public.tutor_external_quota_mark_free_exhausted(text) from public, anon, authenticated;
grant execute on function public.tutor_external_quota_mark_free_exhausted(text) to service_role;

create or replace function public.tutor_external_quota_mark_free_renewed(p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider not in ('tavily', 'deepseek') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_external_provider_quota (provider, free_renewed_at, updated_at)
  values (p_provider, clock_timestamp(), clock_timestamp())
  on conflict (provider) do update
    set free_renewed_at = clock_timestamp(),
        updated_at = clock_timestamp();
end;
$fn$;

revoke all on function public.tutor_external_quota_mark_free_renewed(text) from public, anon, authenticated;
grant execute on function public.tutor_external_quota_mark_free_renewed(text) to service_role;

create or replace function public.tutor_external_quota_add_spend(
  p_provider text,
  p_usd numeric,
  p_month_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_provider <> 'deepseek' or p_usd is null or p_usd < 0
     or p_month_key is null or p_month_key !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_external_provider_quota (provider, spend_month_key, spend_usd, updated_at)
  values (p_provider, p_month_key, p_usd, clock_timestamp())
  on conflict (provider) do update
    set spend_month_key = p_month_key,
        spend_usd = case
          when public.tutor_external_provider_quota.spend_month_key is distinct from p_month_key then p_usd
          else public.tutor_external_provider_quota.spend_usd + p_usd
        end,
        updated_at = clock_timestamp();
end;
$fn$;

revoke all on function public.tutor_external_quota_add_spend(text, numeric, text)
  from public, anon, authenticated;
grant execute on function public.tutor_external_quota_add_spend(text, numeric, text)
  to service_role;

create or replace function public.tutor_external_quota_spend_usd(p_provider text, p_month_key text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_row public.tutor_external_provider_quota%rowtype;
begin
  if p_provider <> 'deepseek' or p_month_key is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_row from public.tutor_external_provider_quota where provider = p_provider;
  if not found or v_row.spend_month_key is distinct from p_month_key then
    return 0;
  end if;
  return v_row.spend_usd;
end;
$fn$;

revoke all on function public.tutor_external_quota_spend_usd(text, text) from public, anon, authenticated;
grant execute on function public.tutor_external_quota_spend_usd(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Student run JSON + complete (external citations)
-- ---------------------------------------------------------------------------

create or replace function public.student_tutor_run_json(p_run public.student_tutor_ai_runs, p_resumed boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'runId', p_run.id,
    'status', p_run.status,
    'resumed', p_resumed,
    'answerStatus', p_run.answer_status,
    'answerText', p_run.answer_text,
    'citationIds', p_run.citation_ids,
    'externalCitations', coalesce(p_run.external_citations, '[]'::jsonb),
    'insufficientReason', p_run.insufficient_reason,
    'errorCode', p_run.error_code,
    'providerCalled', p_run.provider_called
  );
$fn$;

revoke all on function public.student_tutor_run_json(public.student_tutor_ai_runs, boolean)
  from public, anon, authenticated;
grant execute on function public.student_tutor_run_json(public.student_tutor_ai_runs, boolean)
  to service_role;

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
        external_citations = coalesce(p_outcome -> 'externalCitations', '[]'::jsonb),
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
