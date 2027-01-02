-- Universal AI theory marking.
--
-- Root cause fixed here: a theory answer was sent to human review whenever its
-- question had no recorded marks, no approved reference, or a disabled guide.
-- The provider was never called. exam_papers.ai_theory_marking only relaxed the
-- publication check and marking never read it.
--
-- Rules:
--   * A recorded mark allocation is always used as it is.
--   * When marks are missing or disagree, a separate practice allocation is stored
--     with its source. Question content, exam snapshots and released results are
--     never rewritten, and a practice allocation is never labelled official.
--   * Every eligible answer is queued. Reference material improves the marking but
--     its absence does not stop it.
--   * Only jobs created by this version retry on their own. Older submissions are
--     recovered only when an administrator asks for it.

-- ---------------------------------------------------------------------------
-- Mark allocations
-- ---------------------------------------------------------------------------

create table public.theory_mark_allocations (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  content_revision text not null check (content_revision ~ '^[a-f0-9]{64}$'),
  source text not null check (source in ('estimated', 'ai_suggested', 'staff', 'document')),
  basis text not null check (basis ~ '^[a-z_]{1,40}$'),
  status text not null check (status in ('proposed', 'active', 'superseded', 'rejected')),
  maximum numeric(8, 2) not null check (maximum > 0 and maximum <= 500),
  targets jsonb not null check (jsonb_typeof(targets) = 'array' and jsonb_array_length(targets) between 1 and 80),
  rationale text check (rationale is null or char_length(rationale) <= 1000),
  created_by uuid references public.profiles (id) on delete set null,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.theory_mark_allocations is
  'Marks used when a question has no usable recorded marks. Practice allocations unless source is document. Never written back to the question.';
create unique index theory_mark_allocations_active_idx
  on public.theory_mark_allocations (question_id, content_revision) where status = 'active';
create unique index theory_mark_allocations_proposed_idx
  on public.theory_mark_allocations (question_id, content_revision) where status = 'proposed';
alter table public.theory_mark_allocations enable row level security;
revoke all on public.theory_mark_allocations from public, anon, authenticated;

create table public.theory_attempt_allocations (
  attempt_question_id uuid primary key references public.attempt_questions (id) on delete cascade,
  allocation_id uuid references public.theory_mark_allocations (id) on delete set null,
  source text not null check (source in ('estimated', 'ai_suggested', 'staff', 'document')),
  basis text not null,
  mode text not null check (mode in ('whole', 'parts')),
  maximum numeric(8, 2) not null check (maximum > 0),
  targets jsonb not null check (jsonb_typeof(targets) = 'array'),
  created_at timestamptz not null default now()
);
comment on table public.theory_attempt_allocations is
  'Allocation frozen for one submitted answer. Later allocation changes never affect an attempt that already has one.';
alter table public.theory_attempt_allocations enable row level security;
revoke all on public.theory_attempt_allocations from public, anon, authenticated;

create function public.theory_effective_scheme(p_attempt_question_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('mode', a.mode, 'maximum', a.maximum, 'questionMaximum', aq.maximum_marks,
       'targets', a.targets, 'source', a.source, 'basis', a.basis)
     from public.theory_attempt_allocations a where a.attempt_question_id = aq.id),
    public.theory_assessment_scheme(aq.question_snapshot, aq.maximum_marks))
  from public.attempt_questions aq where aq.id = p_attempt_question_id;
$$;
revoke all on function public.theory_effective_scheme(uuid) from public, anon, authenticated;

create function public.theory_effective_maximum(p_attempt_question_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when s.scheme ->> 'mode' in ('whole', 'parts') then (s.scheme ->> 'maximum')::numeric end
  from (select public.theory_effective_scheme(p_attempt_question_id) as scheme) s;
$$;
revoke all on function public.theory_effective_maximum(uuid) from public, anon, authenticated;

-- Relative size of one answer part, from what its wording asks for.
create function public.theory_part_weight(p_prompt text)
returns numeric language plpgsql immutable set search_path = '' as $$
declare
  v_text text := lower(coalesce(p_prompt, ''));
  v_word text := substring(v_text from '\m(two|three|four|five|six|seven|eight|nine|ten|[2-9]|10)\M');
  v_items integer := case v_word when 'two' then 2 when 'three' then 3 when 'four' then 4 when 'five' then 5
    when 'six' then 6 when 'seven' then 7 when 'eight' then 8 when 'nine' then 9 when 'ten' then 10
    else coalesce(v_word::integer, 1) end;
  v_each numeric;
begin
  if v_text ~ '\m(calculate|determine|evaluate|solve|simplify|prove|show that|derive|construct|draw|sketch|plot|find the (value|area|volume|length|mean|gradient|equation|probability))' then
    -- Numbers in a calculation are data, not a count of required points.
    return 4;
  end if;
  v_each := case
    when v_text ~ '\m(explain|describe|discuss|distinguish|differentiate|compare|contrast|account for|justify|analyse|analyze|assess|examine|outline)' then 2
    else 1 end;
  return least(v_items * v_each, 20);
end;
$$;
revoke all on function public.theory_part_weight(text) from public, anon, authenticated;

-- Splits a total across parts in half marks. The result always adds up to the total.
create function public.theory_split_marks(p_total numeric, p_weights numeric[])
returns numeric[] language plpgsql immutable set search_path = '' as $$
declare
  v_n integer := cardinality(p_weights);
  v_units integer := (p_total * 2)::integer;
  v_sum numeric;
  v_out integer[];
  v_left integer;
begin
  if v_n = 0 or v_units < v_n or v_units <> p_total * 2 then return null; end if;
  select sum(w) into v_sum from unnest(p_weights) w;
  if v_sum is null or v_sum <= 0 then return null; end if;
  select array_agg(1 + floor((v_units - v_n) * w / v_sum)::integer order by i)
    into v_out from unnest(p_weights) with ordinality t(w, i);
  v_left := v_units - (select sum(u) from unnest(v_out) u);
  select array_agg((v_out[i] + case when r <= v_left then 1 else 0 end)::numeric / 2 order by i) into p_weights
  from (
    select i, row_number() over (order by ((v_units - v_n) * w / v_sum) - floor((v_units - v_n) * w / v_sum) desc, i) r
    from unnest(p_weights) with ordinality t(w, i)
  ) ranked;
  return p_weights;
end;
$$;
revoke all on function public.theory_split_marks(numeric, numeric[]) from public, anon, authenticated;

-- Marks recorded for this paper's section, else for the same paper format in the same subject.
create function public.theory_format_marks(p_paper_id uuid, p_structure jsonb, p_number integer, p_count integer)
returns numeric language sql stable security definer set search_path = '' as $$
  with sources as (
    select 0 as rank, coalesce(p_structure, own.structure) as structure
    from (select 1) one left join public.exam_papers own on own.id = p_paper_id
    union all
    (select 1, peer.structure
     from public.exam_papers own
     join public.exam_papers peer on peer.subject_id = own.subject_id and peer.id <> own.id
       and peer.paper_type = own.paper_type and own.paper_type = 'theory'
       and peer.exam_body is not distinct from own.exam_body
       and peer.structure is not null
       and peer.structure ->> 'totalQuestions' = p_count::text
     where own.id = p_paper_id
     order by abs(coalesce(peer.year, 0) - coalesce(own.year, 0)), peer.id limit 1)
  )
  select (section ->> 'questionMarks')::numeric
  from sources
  cross join lateral jsonb_array_elements(case when jsonb_typeof(structure -> 'parts') = 'array' then structure -> 'parts' else '[]'::jsonb end) part
  cross join lateral jsonb_array_elements(case when jsonb_typeof(part -> 'sections') = 'array' then part -> 'sections' else '[]'::jsonb end) section
  where section ->> 'questionMarks' ~ '^\d+(\.\d+)?$'
    and p_number between (section ->> 'from')::integer and (section ->> 'to')::integer
  order by rank limit 1;
$$;
revoke all on function public.theory_format_marks(uuid, jsonb, integer, integer) from public, anon, authenticated;

-- Builds a practice allocation from the nodes a student sees. Reads only.
create function public.theory_build_allocation(
  p_question_id uuid, p_nodes jsonb, p_maximum numeric, p_common numeric, p_format numeric)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_keys text[]; v_labels text[]; v_weights numeric[]; v_marks numeric[]; v_points numeric[];
  v_n integer; v_marked integer; v_sum numeric; v_total numeric; v_basis text; v_split numeric[];
begin
  select array_agg(node ->> 'key' order by ord), array_agg(node ->> 'label' order by ord),
    array_agg(public.theory_part_weight(node ->> 'prompt') order by ord),
    array_agg(nullif(node ->> 'marks', '')::numeric order by ord),
    array_agg((select sum(mp.marks) from public.theory_marking_points mp
      join public.theory_question_parts part on part.id = mp.part_id
      where mp.question_id = p_question_id and part.stable_key = node ->> 'key') order by ord)
  into v_keys, v_labels, v_weights, v_marks, v_points
  from jsonb_array_elements(coalesce(p_nodes, '[]'::jsonb)) with ordinality e(node, ord)
  where coalesce((node ->> 'answerable')::boolean, false);
  v_n := coalesce(cardinality(v_keys), 0);
  if v_n = 0 or v_n > 80 then return null; end if;
  select count(*) filter (where m > 0), sum(m) filter (where m > 0) into v_marked, v_sum from unnest(v_marks) m;

  if v_marked = v_n then
    -- Every part has printed marks. Where they disagree with the question total, the parts win.
    v_total := v_sum; v_split := v_marks; v_basis := 'part_marks';
  else
    if p_maximum > 0 then v_total := p_maximum; v_basis := 'question_total';
    elsif p_format > 0 then v_total := p_format; v_basis := 'paper_format';
    elsif p_common > 0 then v_total := p_common; v_basis := 'paper_questions';
    else v_total := greatest(20, ceil(v_n / 2.0)); v_basis := 'practice_default';
    end if;
    if array_position(v_points, null) is null then v_weights := v_points; end if;
    if v_n = 1 then v_split := array[v_total];
    elsif v_marked > 0 and v_total - v_sum >= (v_n - v_marked) * 0.5 then
      -- Keep printed part marks and share only what is left.
      select array_agg(case when v_marks[i] > 0 then v_marks[i] else rest.marks[rest.pos[i]] end order by i) into v_split
      from generate_subscripts(v_keys, 1) i
      cross join (
        select public.theory_split_marks(v_total - v_sum,
            (select array_agg(v_weights[j] order by j) from generate_subscripts(v_keys, 1) j where v_marks[j] is null)) as marks,
          (select array_agg(case when v_marks[j] is null then n end order by j) from (
            select j, count(*) filter (where v_marks[j] is null) over (order by j) n from generate_subscripts(v_keys, 1) j) p) as pos
      ) rest;
      if array_position(v_split, null) is not null then v_split := null; end if;
    end if;
    if v_split is null then v_split := public.theory_split_marks(v_total, v_weights); end if;
  end if;
  if v_split is null then
    return jsonb_build_object('mode', 'whole', 'maximum', v_total, 'basis', v_basis,
      'targets', jsonb_build_array(jsonb_build_object('key', '', 'label', null, 'maximum', v_total)));
  end if;
  return jsonb_build_object('mode', case when v_n = 1 and v_keys[1] = '' then 'whole' else 'parts' end,
    'maximum', v_total, 'basis', v_basis,
    'targets', (select jsonb_agg(jsonb_build_object('key', v_keys[i], 'label', v_labels[i], 'maximum', v_split[i]) order by i)
      from generate_subscripts(v_keys, 1) i));
end;
$$;
revoke all on function public.theory_build_allocation(uuid, jsonb, numeric, numeric, numeric) from public, anon, authenticated;

-- Targets must be exactly the answerable parts (or the whole question) and add up.
create function public.theory_allocation_valid(p_nodes jsonb, p_maximum numeric, p_targets jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(p_targets) = 'array' and p_maximum > 0
    and (select count(*) > 0 and count(distinct t ->> 'key') = count(*)
        and bool_and(jsonb_typeof(t -> 'maximum') = 'number' and (t ->> 'maximum')::numeric > 0
          and (t ->> 'maximum')::numeric * 4 = floor((t ->> 'maximum')::numeric * 4))
        and sum((t ->> 'maximum')::numeric) = p_maximum
      from jsonb_array_elements(p_targets) t)
    and (
      (select array_agg(t ->> 'key' order by t ->> 'key') from jsonb_array_elements(p_targets) t)
        = (select array_agg(n ->> 'key' order by n ->> 'key') from jsonb_array_elements(p_nodes) n where (n ->> 'answerable')::boolean)
      or (jsonb_array_length(p_targets) = 1 and p_targets -> 0 ->> 'key' = '')
    ), false);
$$;
revoke all on function public.theory_allocation_valid(jsonb, numeric, jsonb) from public, anon, authenticated;

-- Freezes an allocation for each theory answer that needs one. Rows are never replaced.
create function public.theory_freeze_attempt_allocations(p_attempt_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_row record; v_scheme jsonb; v_revision text; v_active public.theory_mark_allocations%rowtype;
  v_built jsonb; v_common numeric; v_count integer; v_total integer; v_paper uuid; v_answerable integer;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  v_paper := coalesce(v_attempt.follow_on_paper_id, v_attempt.exam_paper_id);
  select count(*), mode() within group (order by aq.maximum_marks) filter (where aq.maximum_marks > 0)
    into v_total, v_common
  from public.attempt_questions aq where aq.attempt_id = p_attempt_id and aq.question_snapshot ->> 'questionType' = 'theory';
  v_count := 0;
  for v_row in
    select aq.* from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.question_snapshot ->> 'questionType' = 'theory'
      and not exists (select 1 from public.theory_attempt_allocations f where f.attempt_question_id = aq.id)
      and not exists (select 1 from public.theory_assessment_marks m where m.attempt_question_id = aq.id)
      and not exists (select 1 from public.theory_auto_jobs j where j.attempt_question_id = aq.id
        and j.status not in ('superseded', 'needs_review', 'confirmed_failure', 'unknown'))
    order by aq.display_order
  loop
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    select count(*) into v_answerable from jsonb_array_elements(coalesce(v_row.question_snapshot -> 'nodes', '[]'::jsonb)) n
      where (n ->> 'answerable')::boolean;
    if v_scheme ->> 'mode' = 'parts' then continue; end if;
    -- A recorded whole-question mark stays whole when it has one answer or an approved whole-question guide.
    if v_scheme ->> 'mode' = 'whole' and (v_answerable <= 1 or exists (
      select 1 from public.theory_auto_guides g where g.question_id = v_row.question_id and g.enabled
        and g.approved_revision = g.content_revision)) then continue; end if;
    v_revision := public.theory_auto_content_revision(v_row.question_snapshot ->> 'questionText',
      nullif(v_row.question_snapshot ->> 'version', '')::integer, v_row.question_snapshot -> 'nodes');
    select * into v_active from public.theory_mark_allocations
      where question_id = v_row.question_id and content_revision = v_revision and status = 'active';
    if found and ((v_row.maximum_marks > 0 and v_active.maximum <> v_row.maximum_marks and v_active.source not in ('staff', 'document'))
      or not public.theory_allocation_valid(v_row.question_snapshot -> 'nodes', v_active.maximum, v_active.targets)) then
      v_active := null;
    end if;
    if v_active.id is null then
      v_built := public.theory_build_allocation(v_row.question_id, v_row.question_snapshot -> 'nodes', v_row.maximum_marks, v_common,
        public.theory_format_marks(v_paper, v_attempt.paper_snapshot -> 'structure',
          coalesce(nullif(v_row.question_snapshot ->> 'sourceNumber', '')::integer, v_row.display_order), v_total));
      if v_built is null then continue; end if;
      if v_revision is not null then
        insert into public.theory_mark_allocations (question_id, content_revision, source, basis, status, maximum, targets)
        values (v_row.question_id, v_revision, 'estimated', v_built ->> 'basis', 'active', (v_built ->> 'maximum')::numeric, v_built -> 'targets')
        on conflict do nothing;
        select * into v_active from public.theory_mark_allocations
          where question_id = v_row.question_id and content_revision = v_revision and status = 'active';
      end if;
    end if;
    -- Everyone who sits the same version of a question gets the same allocation.
    insert into public.theory_attempt_allocations (attempt_question_id, allocation_id, source, basis, mode, maximum, targets)
    values (v_row.id, v_active.id, coalesce(v_active.source, 'estimated'), coalesce(v_active.basis, v_built ->> 'basis'),
      case when coalesce(v_active.targets, v_built -> 'targets') -> 0 ->> 'key' = '' then 'whole' else 'parts' end,
      coalesce(v_active.maximum, (v_built ->> 'maximum')::numeric), coalesce(v_active.targets, v_built -> 'targets'))
    on conflict do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.theory_freeze_attempt_allocations(uuid) from public, anon, authenticated;

-- What the paper is out of, counting required answers the student left out.
create function public.theory_required_maximum(p_attempt_id uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_attempt public.exam_attempts%rowtype; v_sections jsonb; v_selected numeric; v_required numeric;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  select sum(public.theory_effective_maximum(aq.id)) into v_selected from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission and aq.question_snapshot ->> 'questionType' = 'theory';
  if v_attempt.practice_setup ->> 'questionType' = 'theory' then
    if public.student_theory_selection_ready(p_attempt_id) then return v_selected; end if;
    v_required := public.theory_paper_structure_maximum(p_attempt_id);
  elsif v_attempt.paper_snapshot ->> 'mixedTheorySelectionVersion' = '1' then
    v_sections := public.mixed_theory_selection_sections(v_attempt.paper_snapshot);
    select sum(coalesce(s.selected_maximum, 0) + greatest(s.pick - s.selected, 0) * coalesce(s.common, 0)) into v_required
    from (
      select (section ->> 'pick')::integer as pick, count(*) filter (where aq.selected_for_submission) as selected,
        sum(public.theory_effective_maximum(aq.id)) filter (where aq.selected_for_submission) as selected_maximum,
        min(public.theory_effective_maximum(aq.id)) as common
      from jsonb_array_elements(v_sections) section
      join public.attempt_questions aq on aq.attempt_id = p_attempt_id and aq.question_snapshot ->> 'questionType' = 'theory'
        and (section -> 'questionIds') ? aq.question_id::text
      group by section
    ) s;
  end if;
  return greatest(coalesce(v_required, 0), coalesce(v_selected, 0));
end;
$$;
revoke all on function public.theory_required_maximum(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Jobs: retry budget, student feedback and review flags
-- ---------------------------------------------------------------------------

alter table public.theory_auto_jobs
  add column dispatch_count integer not null default 0,
  add column retry_budget integer not null default 4 check (retry_budget between 0 and 40),
  add column next_attempt_at timestamptz,
  add column detail jsonb check (detail is null or (jsonb_typeof(detail) = 'object' and pg_column_size(detail) < 120000)),
  add column flags text[] not null default '{}';
alter table public.theory_auto_settings
  add column paused_until timestamptz,
  add column pause_reason text check (pause_reason is null or pause_reason ~ '^[a-z0-9_]{1,80}$');
alter table public.theory_auto_settings drop constraint theory_auto_settings_daily_cap_check;
alter table public.theory_auto_settings add constraint theory_auto_settings_daily_cap_check
  check (daily_cap is null or daily_cap between 0 and 100000);

create table public.theory_result_holds (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  held_by uuid references public.profiles (id) on delete set null,
  held_at timestamptz not null default now(),
  previous_result jsonb,
  ranking_hidden boolean not null default false,
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz
);
create unique index theory_result_holds_open_idx on public.theory_result_holds (attempt_id) where closed_at is null;
alter table public.theory_result_holds enable row level security;
revoke all on public.theory_result_holds from public, anon, authenticated;

-- Every pass calls this, so it writes only when the configured cap really changed.
create or replace function public.theory_auto_set_runtime(p_daily_cap integer)
returns void language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
begin
  if p_daily_cap is not null and p_daily_cap not between 0 and 100000 then
    raise exception 'AUTO_MARK_CAP_INVALID' using errcode = 'P0001';
  end if;
  update public.theory_auto_settings set daily_cap = p_daily_cap, updated_at = clock_timestamp()
  where id = true and daily_cap is distinct from p_daily_cap;
end;
$$;
revoke all on function public.theory_auto_set_runtime(integer) from public, anon, authenticated;
grant execute on function public.theory_auto_set_runtime(integer) to service_role;

create function public.theory_result_is_held(p_attempt_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.theory_result_holds where attempt_id = p_attempt_id and closed_at is null);
$$;
revoke all on function public.theory_result_is_held(uuid) from public, anon, authenticated;

create function public.theory_auto_job_can_retry(p_job public.theory_auto_jobs)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_job.snapshot ->> 'workerVersion' = '3'
    and p_job.status in ('unknown', 'confirmed_failure', 'needs_review')
    and p_job.dispatch_count < p_job.retry_budget
    and p_job.created_at > now() - interval '7 days'
    and (p_job.review_reason like 'provider\_%' or p_job.review_reason in (
      'worker_failure', 'lease_expired_after_dispatch', 'invalid_output', 'ambiguous_mark')), false);
$$;
revoke all on function public.theory_auto_job_can_retry(public.theory_auto_jobs) from public, anon, authenticated;

-- A new operation row per provider call; earlier calls and their usage stay on record.
create function public.theory_auto_reopen_job(p_job_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_next uuid := gen_random_uuid(); v_job public.theory_auto_jobs%rowtype;
begin
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if not found or v_job.status not in ('unknown', 'confirmed_failure', 'needs_review') then return null; end if;
  insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
  values (v_next, v_job.id, v_job.attempt_question_id, v_job.guide_revision, 'reserved');
  update public.theory_auto_jobs set
    prior_outcomes = prior_outcomes || jsonb_build_array(jsonb_build_object(
      'operationId', operation_id, 'status', status, 'reason', review_reason, 'at', clock_timestamp())),
    operation_id = v_next, status = 'queued', dispatched_at = null, provider = null, model = null, result = null,
    review_reason = null, lease_owner = null, lease_until = null, next_attempt_at = null, updated_at = clock_timestamp()
  where id = p_job_id;
  return v_next;
end;
$$;
revoke all on function public.theory_auto_reopen_job(uuid) from public, anon, authenticated;

create function public.theory_auto_claim_jobs_v3(p_worker text, p_limit integer, p_attempt_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 40); v_rows jsonb; v_id uuid;
begin
  if p_worker is null or char_length(btrim(p_worker)) not between 1 and 80 then
    raise exception 'AUTO_MARK_WORKER' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.theory_auto_settings where paused_until > clock_timestamp()) then return '[]'::jsonb; end if;
  perform public.theory_auto_recover_leases();
  for v_id in
    select j.id from public.theory_auto_jobs j
    where j.status in ('unknown', 'confirmed_failure', 'needs_review') and j.snapshot ->> 'workerVersion' = '3'
      and (p_attempt_id is null or j.attempt_id = p_attempt_id)
      and coalesce(j.next_attempt_at, '-infinity') <= clock_timestamp()
      and public.theory_auto_job_can_retry(j)
    order by j.updated_at for update skip locked limit v_limit
  loop
    perform public.theory_auto_reopen_job(v_id);
  end loop;
  with picked as (
    select id from public.theory_auto_jobs
    where status = 'queued' and dispatched_at is null
      and (p_attempt_id is null or attempt_id = p_attempt_id)
    order by created_at, id for update skip locked limit v_limit
  ), claimed as (
    update public.theory_auto_jobs job
    set status = 'leased', lease_owner = btrim(p_worker), lease_until = clock_timestamp() + interval '3 minutes', updated_at = clock_timestamp()
    from picked where job.id = picked.id
    returning job.id, job.operation_id, job.attempt_id, job.attempt_question_id, job.snapshot, job.dispatch_count
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'operationId', operation_id, 'attemptId', attempt_id,
    'attemptQuestionId', attempt_question_id, 'snapshot', snapshot, 'dispatchCount', dispatch_count)), '[]'::jsonb)
  into v_rows from claimed;
  return v_rows;
end;
$$;
revoke all on function public.theory_auto_claim_jobs_v3(text, integer, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_claim_jobs_v3(text, integer, uuid) to service_role;

-- Stores one outcome, then schedules a bounded retry when the failure is temporary.
create function public.theory_auto_finish_job(p_job_id uuid, p_operation_id uuid, p_outcome jsonb)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_result jsonb; v_job public.theory_auto_jobs%rowtype; v_reason text := p_outcome ->> 'reason'; v_pause timestamptz;
begin
  -- Stored first: releasing the attempt happens inside the completion below.
  if p_outcome ->> 'kind' = 'successful' then
    update public.theory_auto_jobs set
      detail = case when jsonb_typeof(p_outcome -> 'detail') = 'object' then p_outcome -> 'detail' end,
      flags = coalesce((select array_agg(distinct f) from jsonb_array_elements_text(
        case when jsonb_typeof(p_outcome -> 'flags') = 'array' then p_outcome -> 'flags' else '[]'::jsonb end) f where f ~ '^[a-z_]{1,40}$'), '{}')
    where id = p_job_id and operation_id = p_operation_id and status in ('leased', 'dispatched', 'unknown');
  end if;
  v_result := public.theory_auto_complete_job(p_job_id, p_operation_id, p_outcome);
  if v_result -> 'ok' is distinct from 'true'::jsonb then return v_result; end if;
  if jsonb_typeof(p_outcome -> 'usage') = 'object' then
    update public.theory_auto_operations set usage = p_outcome -> 'usage' where id = p_operation_id and usage is null;
  end if;
  if p_outcome ->> 'kind' = 'successful' then
    update public.theory_auto_settings set paused_until = null, pause_reason = null where paused_until is not null;
    return v_result;
  end if;
  if v_reason in ('provider_authentication', 'provider_insufficient_balance') then
    -- Every answer would fail the same way, so pause marking instead of spending each answer's retries.
    v_pause := clock_timestamp() + interval '10 minutes';
    update public.theory_auto_settings set paused_until = v_pause, pause_reason = v_reason;
    update public.theory_auto_jobs set dispatch_count = greatest(dispatch_count - 1, 0) where id = p_job_id;
  end if;
  update public.theory_auto_jobs set next_attempt_at = coalesce(v_pause, clock_timestamp() + case
      when dispatch_count <= 1 then interval '15 seconds' when dispatch_count = 2 then interval '1 minute' else interval '4 minutes' end)
  where id = p_job_id returning * into v_job;
  return v_result || jsonb_build_object('willRetry', public.theory_auto_job_can_retry(v_job));
end;
$$;
revoke all on function public.theory_auto_finish_job(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.theory_auto_finish_job(uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Queueing
-- ---------------------------------------------------------------------------

-- Best available reference. An answer staff have not approved is passed on as unconfirmed, never as authority.
create function public.theory_ai_reference(p_question_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_reference jsonb := public.theory_auto_resolve_reference(p_question_id); v_text text;
begin
  if v_reference -> 'ok' = 'true'::jsonb then return v_reference; end if;
  select string_agg(t.text, E'\n\n' order by sol.stable_key) into v_text
  from public.theory_suggested_solutions sol
  cross join lateral (select nullif(btrim(public.theory_auto_suggestion_plain_text(sol.working_content)), '') as text) t
  where sol.question_id = p_question_id and t.text is not null;
  if v_text is not null then
    return jsonb_build_object('ok', true, 'referenceAnswer', left(v_text, 20000), 'source', 'unconfirmed_answer');
  end if;
  return jsonb_build_object('ok', false, 'source', 'provisional');
end;
$$;
revoke all on function public.theory_ai_reference(uuid) from public, anon, authenticated;

create or replace function public.theory_auto_enqueue_attempt(p_attempt_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.exam_attempts%rowtype; v_row record; v_scheme jsonb; v_reason text; v_revision text;
  v_input public.theory_attempt_marking_inputs%rowtype; v_guide public.theory_auto_guides%rowtype; v_use_guide boolean;
  v_snapshot_revision text; v_live_revision text; v_reference jsonb; v_criteria jsonb; v_payload jsonb; v_rubric jsonb;
  v_operation uuid; v_job public.theory_auto_jobs%rowtype; v_zero jsonb; v_valid boolean; v_blank boolean; v_prior integer;
  v_count integer := 0; v_context jsonb;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or not public.theory_marking_attempt_eligible(v_attempt)
    or v_attempt.status not in ('submitted', 'auto_submitted')
    or exists (select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked') then
    return 0;
  end if;
  perform public.theory_freeze_attempt_allocations(p_attempt_id);
  select jsonb_strip_nulls(jsonb_build_object('subject', s.name, 'examination', v_attempt.paper_snapshot ->> 'examination',
    'year', v_attempt.paper_snapshot -> 'year')) into v_context from public.subjects s where s.id = v_attempt.subject_id;

  for v_row in
    select aq.id, aq.question_id, aq.question_snapshot, aq.maximum_marks, aa.theory_responses
    from public.attempt_questions aq left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission and aq.question_snapshot ->> 'questionType' = 'theory'
    order by aq.display_order
  loop
    -- One live job per answer, and never over a mark or comment a person entered.
    if exists (select 1 from public.theory_auto_jobs where attempt_question_id = v_row.id and status <> 'superseded')
      or exists (select 1 from public.theory_assessment_marks where attempt_question_id = v_row.id)
      or exists (select 1 from public.theory_assessment_questions where attempt_question_id = v_row.id and updated_by is not null) then
      continue;
    end if;
    v_reason := null; v_payload := null; v_guide := null; v_use_guide := false; v_reference := null; v_rubric := '[]'::jsonb;
    v_scheme := public.theory_effective_scheme(v_row.id);
    v_valid := public.theory_auto_responses_valid(v_row.theory_responses, v_row.question_snapshot);
    v_blank := v_valid and not exists (select 1 from jsonb_each(coalesce(v_row.theory_responses, '{}'::jsonb)) e
      where e.value ->> 'text' ~ '[^[:space:]]');
    select count(*) into v_prior from public.theory_auto_jobs where attempt_question_id = v_row.id;

    if not v_valid then v_reason := 'unsupported_answer';
    elsif coalesce(v_scheme ->> 'mode', '') not in ('whole', 'parts') then v_reason := 'allocation_mismatch';
    elsif v_blank then
      select jsonb_build_object('nodeMarks', jsonb_object_agg(t ->> 'key', 0), 'awardedTotal', 0,
        'maximumTotal', (v_scheme ->> 'maximum')::numeric) into v_zero from jsonb_array_elements(v_scheme -> 'targets') t;
      v_operation := gen_random_uuid();
      insert into public.theory_auto_jobs (operation_id, attempt_id, attempt_question_id, question_id, guide_revision, snapshot,
        status, result, awarded_total, maximum_total)
      values (v_operation, p_attempt_id, v_row.id, v_row.question_id, lpad(v_prior::text, 64, '0'),
        jsonb_build_object('workerVersion', 3, 'scheme', v_scheme, 'zeroReason', 'unanswered'), 'successful', v_zero, 0, (v_scheme ->> 'maximum')::numeric)
      returning * into v_job;
      insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status, completed_at, outcome)
      values (v_operation, v_job.id, v_row.id, v_job.guide_revision, 'successful', clock_timestamp(),
        jsonb_build_object('reason', 'unanswered', 'providerCalled', false));
      perform public.theory_auto_apply_success(v_job, v_zero);
      v_count := v_count + 1;
      continue;
    end if;

    if v_reason is null then
      v_snapshot_revision := public.theory_auto_content_revision(v_row.question_snapshot ->> 'questionText',
        nullif(v_row.question_snapshot ->> 'version', '')::integer, v_row.question_snapshot -> 'nodes');
      select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id))
        into v_live_revision from public.questions q where q.id = v_row.question_id;
      select * into v_input from public.theory_attempt_marking_inputs where attempt_question_id = v_row.id;
      if found then
        v_guide := jsonb_populate_record(null::public.theory_auto_guides, v_input.guide);
        if v_input.question_revision = v_snapshot_revision and v_input.reference -> 'ok' = 'true'::jsonb then v_reference := v_input.reference; end if;
      else
        select * into v_guide from public.theory_auto_guides g where g.question_id = v_row.question_id and g.enabled
          and g.approved_revision = g.content_revision and g.answer_kind = 'typed';
      end if;
      -- Live reference material is only safe for the version of the question the student answered.
      if v_reference is null and v_live_revision = v_snapshot_revision then v_reference := public.theory_ai_reference(v_row.question_id); end if;
      if v_live_revision = v_snapshot_revision then
        select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('partKey', part.stable_key, 'text', mp.point_text,
          'marks', mp.marks, 'approved', mp.approved_at is not null)) order by mp.display_order, mp.id), '[]'::jsonb) into v_rubric
        from public.theory_marking_points mp left join public.theory_question_parts part on part.id = mp.part_id
        where mp.question_id = v_row.question_id;
      end if;
      v_criteria := null;
      if v_guide.question_id is not null and v_guide.question_revision = v_snapshot_revision and v_guide.maximum = (v_scheme ->> 'maximum')::numeric then
        if v_guide.marking_mode = 'reference' and nullif(btrim(v_guide.reference_answer), '') is not null then
          v_use_guide := true;
          v_reference := jsonb_build_object('ok', true, 'referenceAnswer', v_guide.reference_answer, 'source', 'approved_suggestion');
        elsif v_guide.marking_mode is distinct from 'reference' and not exists (
          select 1 from (select t ->> 'key' as key, (t ->> 'maximum')::numeric as maximum from jsonb_array_elements(v_scheme -> 'targets') t) t
          full join (select coalesce(c ->> 'partKey', '') as key, sum((c ->> 'marks')::numeric) as marks
            from jsonb_array_elements(v_guide.criteria) c group by 1) c using (key)
          where t.maximum is distinct from c.marks) then
          v_use_guide := true;
          v_criteria := v_guide.criteria;
        end if;
      end if;
      if v_criteria is null then
        select jsonb_agg(jsonb_build_object('id', 'part-' || ord, 'partKey', t ->> 'key', 'marks', (t ->> 'maximum')::numeric,
          'text', 'Mark this part against the question and the supplied reference material.', 'alternatives', '[]'::jsonb) order by ord)
        into v_criteria from jsonb_array_elements(v_scheme -> 'targets') with ordinality e(t, ord);
      end if;
      v_payload := jsonb_build_object('maximum', (v_scheme ->> 'maximum')::numeric, 'criteria', v_criteria, 'markingMode', 'criteria',
        'referenceAnswer', v_reference ->> 'referenceAnswer', 'referenceSource', coalesce(v_reference ->> 'source', 'provisional'),
        'approvedGuide', v_use_guide, 'rubric', v_rubric,
        'effectivePartialCreditRules', case when v_use_guide then coalesce(nullif(btrim(v_guide.partial_credit_rules), ''), public.theory_auto_default_policy_text_for('theory_auto_default_policy_v2'))
          else public.theory_auto_default_policy_text_for('theory_auto_default_policy_v2') end,
        'units', case when v_use_guide then v_guide.units end, 'roundingRule', case when v_use_guide then v_guide.rounding_rule end,
        'allocationSource', v_scheme ->> 'source', 'policyId', 'theory_ai_policy_v3', 'policyVersion', 3, 'sequence', v_prior);
    end if;
    v_revision := encode(extensions.digest(convert_to(coalesce(v_payload::text, 'none:' || v_reason || v_prior), 'UTF8'), 'sha256'), 'hex');
    v_operation := gen_random_uuid();
    insert into public.theory_auto_jobs (operation_id, attempt_id, attempt_question_id, question_id, guide_revision, snapshot, status, review_reason)
    values (v_operation, p_attempt_id, v_row.id, v_row.question_id, v_revision,
      jsonb_build_object('workerVersion', 3, 'questionSnapshot', v_row.question_snapshot, 'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
        'scheme', v_scheme, 'guide', v_payload, 'context', v_context),
      case when v_reason is null then 'queued' else 'needs_review' end, v_reason)
    returning * into v_job;
    insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
    values (v_operation, v_job.id, v_row.id, v_revision, case when v_reason is null then 'reserved' else 'needs_review' end);
    v_count := v_count + 1;
  end loop;
  -- Nothing selected, or only blanks: the result is known without a provider call.
  perform public.theory_auto_try_release_attempt(p_attempt_id, null, null);
  return v_count;
end;
$$;
revoke all on function public.theory_auto_enqueue_attempt(uuid) from public, anon, authenticated;

create or replace function public.theory_auto_try_release_attempt(p_attempt_id uuid, p_approver uuid, p_assume_satisfied uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_row record; v_scheme jsonb; v_now timestamptz := clock_timestamp(); v_awarded numeric := 0; v_maximum numeric;
  v_attempt public.exam_attempts%rowtype;
begin
  select * into v_attempt from public.exam_attempts
    where id = p_attempt_id and status in ('submitted', 'auto_submitted') for update;
  if not found or not public.theory_marking_attempt_eligible(v_attempt)
    or exists (select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked')
    -- Once a person has entered marks, only an explicit release may publish them.
    or public.theory_attempt_has_teacher_draft(p_attempt_id)
    or public.theory_result_is_held(p_attempt_id) then
    return false;
  end if;
  perform public.theory_freeze_attempt_allocations(p_attempt_id);
  for v_row in
    select aq.id from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission and aq.question_snapshot ->> 'questionType' = 'theory'
  loop
    if v_row.id is distinct from p_assume_satisfied and not public.theory_auto_question_satisfied(v_row.id) then return false; end if;
    v_scheme := public.theory_effective_scheme(v_row.id);
    if coalesce(v_scheme ->> 'mode', '') not in ('whole', 'parts')
      or exists (select 1 from jsonb_array_elements(v_scheme -> 'targets') t
        left join public.theory_assessment_marks m on m.attempt_question_id = v_row.id and m.node_key = t ->> 'key'
        where m.marks_awarded is null or m.marks_awarded < 0 or m.marks_awarded > (t ->> 'maximum')::numeric)
      or exists (select 1 from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
        and not exists (select 1 from jsonb_array_elements(v_scheme -> 'targets') t where t ->> 'key' = m.node_key)) then
      return false;
    end if;
    v_awarded := v_awarded + (select sum(marks_awarded) from public.theory_assessment_marks where attempt_question_id = v_row.id);
  end loop;
  -- Required answers that were left out count as zero instead of blocking the result.
  v_maximum := public.theory_required_maximum(p_attempt_id);
  if v_maximum is null or v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then return false; end if;

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now) on conflict (attempt_id) do nothing;
  update public.theory_assessments set status = 'marked', awarded_total = v_awarded, maximum_total = v_maximum,
    percentage = round(100.0 * v_awarded / v_maximum, 2), assessed_by = null, released_automatically = true,
    assessed_at = v_now, revision = revision + 1, updated_at = v_now
  where attempt_id = p_attempt_id and status = 'in_progress';
  if not found then return false; end if;
  insert into public.theory_automatic_releases (attempt_id, awarded_total, maximum_total, released_at)
  values (p_attempt_id, v_awarded, v_maximum, v_now)
  on conflict (attempt_id) do update set awarded_total = excluded.awarded_total, maximum_total = excluded.maximum_total, released_at = excluded.released_at;
  perform public.ranking_sync_theory_scores(p_attempt_id);
  perform public.ranking_try_record(p_attempt_id);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Existing functions, unchanged except that they read the effective allocation,
-- treat a scheduled retry as still marking, and no longer read the paper switch.
-- Privileges are kept by create or replace.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.theory_assessment_issues(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_issues jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_target jsonb;
  v_mark numeric;
  v_selected integer := 0;
  v_missing boolean;
  v_over boolean;
  v_structure_issue text;
begin
  -- Incomplete selection no longer blocks marking or release. Structure maximum
  -- covers missing required slots as zero. Keep nothing_selected only when there
  -- is also no structure maximum to score against.
  v_structure_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_structure_issue is not null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', v_structure_issue));
  end if;

  for v_row in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_effective_scheme(v_row.id);
    if v_scheme ->> 'mode' = 'unconfigured' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'marks_not_configured', 'attemptQuestionId', v_row.id));
      continue;
    end if;
    if v_scheme ->> 'mode' = 'conflict' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'part_marks_conflict', 'attemptQuestionId', v_row.id));
    end if;
    v_missing := false;
    v_over := false;
    for v_target in select value from jsonb_array_elements(v_scheme -> 'targets') loop
      select m.marks_awarded into v_mark
      from public.theory_assessment_marks m
      where m.attempt_question_id = v_row.id and m.node_key = v_target ->> 'key';
      if not found then
        v_missing := true;
      elsif v_mark < 0 or v_mark > (v_target ->> 'maximum')::numeric then
        v_over := true;
      end if;
    end loop;
    if v_missing then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'not_reviewed', 'attemptQuestionId', v_row.id));
    end if;
    if v_over then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'above_maximum', 'attemptQuestionId', v_row.id));
    end if;
  end loop;

  if v_selected = 0 and public.theory_paper_structure_maximum(p_attempt_id) is null and v_structure_issue is null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'nothing_selected'));
  end if;
  return v_issues;
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_auto_question_satisfied(p_attempt_question_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_aq public.attempt_questions%rowtype;
  v_scheme jsonb;
  v_target record;
begin
  select * into v_aq from public.attempt_questions where id = p_attempt_question_id;
  if not found then
    return false;
  end if;
  if exists (
    select 1 from public.theory_auto_jobs job
    where job.attempt_question_id = p_attempt_question_id
      and job.status in ('successful', 'resolved_manual')
  ) then
    return true;
  end if;
  v_scheme := public.theory_effective_scheme(v_aq.id);
  if (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    return false;
  end if;
  if coalesce(jsonb_array_length(v_scheme -> 'targets'), 0) < 1 then
    return false;
  end if;
  for v_target in
    select target ->> 'key' as key
    from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
  loop
    if not exists (
      select 1 from public.theory_assessment_marks m
      where m.attempt_question_id = p_attempt_question_id
        and m.node_key = v_target.key
        and m.updated_by is not null
    ) then
      return false;
    end if;
  end loop;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_auto_resolve_manual_question(p_attempt_id uuid, p_attempt_question_id uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_aq public.attempt_questions%rowtype;
  v_scheme jsonb;
  v_target record;
  v_now timestamptz := clock_timestamp();
begin
  if p_actor is null then
    return;
  end if;
  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_aq.selected_for_submission then
    return;
  end if;
  v_scheme := public.theory_effective_scheme(v_aq.id);
  if (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    return;
  end if;
  for v_target in
    select target ->> 'key' as key
    from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
  loop
    if not exists (
      select 1 from public.theory_assessment_marks m
      where m.attempt_question_id = p_attempt_question_id
        and m.node_key = v_target.key
        and m.updated_by is not null
    ) then
      return;
    end if;
  end loop;

  update public.theory_auto_jobs
  set status = 'resolved_manual',
      manual_by = p_actor,
      manual_at = v_now,
      lease_owner = null,
      lease_until = null,
      review_reason = coalesce(nullif(review_reason, ''), 'manual_intervention'),
      updated_at = v_now
  where attempt_question_id = p_attempt_question_id
    and status not in ('successful', 'superseded', 'resolved_manual');
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_save_theory_assessment_question(p_attempt_id uuid, p_attempt_question_id uuid, p_marks jsonb, p_comment text, p_expected_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_scheme jsonb;
  v_desired jsonb := '{}'::jsonb;
  v_current jsonb;
  v_key text;
  v_value jsonb;
  v_mark numeric;
  v_max numeric;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_current_comment text;
  v_revision bigint;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_question.selected_for_submission
     or v_question.question_snapshot ->> 'questionType' = 'objective' then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_marks is not null and jsonb_typeof(p_marks) <> 'object' then
    raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
  end if;
  if v_comment is not null and char_length(v_comment) > 1000 then
    raise exception 'ASSESSMENT_COMMENT_TOO_LONG' using errcode = '22023';
  end if;

  v_scheme := public.theory_effective_scheme(v_question.id);
  for v_key, v_value in select key, value from jsonb_each(coalesce(p_marks, '{}'::jsonb)) loop
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    if v_scheme ->> 'mode' = 'unconfigured' then
      raise exception 'ASSESSMENT_MARKS_NOT_CONFIGURED' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    select (t ->> 'maximum')::numeric into v_max
    from jsonb_array_elements(v_scheme -> 'targets') t
    where t ->> 'key' = v_key;
    if not found then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_mark := (v_value #>> '{}')::numeric;
    if v_mark < 0 then
      raise exception 'ASSESSMENT_MARK_NEGATIVE' using errcode = '22023';
    end if;
    if v_mark > v_max then
      raise exception 'ASSESSMENT_MARK_ABOVE_MAXIMUM' using errcode = '22023';
    end if;
    if v_mark <> round(v_mark, 2) then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_desired := v_desired || jsonb_build_object(v_key, v_mark);
  end loop;

  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;
  if found and v_assessment.status = 'marked' then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  v_revision := coalesce(v_assessment.revision, 0);

  select coalesce(jsonb_object_agg(m.node_key, m.marks_awarded), '{}'::jsonb) into v_current
  from public.theory_assessment_marks m where m.attempt_question_id = v_question.id;
  select c.comment into v_current_comment
  from public.theory_assessment_questions c where c.attempt_question_id = v_question.id;

  if v_current = v_desired and v_current_comment is not distinct from v_comment then
    return jsonb_build_object('revision', v_revision, 'changed', false);
  end if;
  if p_expected_revision is distinct from v_revision then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  if v_assessment.attempt_id is null then
    insert into public.theory_assessments (attempt_id, status, revision, created_by, updated_by, created_at, updated_at)
    values (p_attempt_id, 'in_progress', 1, v_uid, v_uid, v_now, v_now);
    v_revision := 1;
  else
    update public.theory_assessments
    set revision = revision + 1, updated_by = v_uid, updated_at = v_now
    where attempt_id = p_attempt_id
    returning revision into v_revision;
  end if;

  delete from public.theory_assessment_marks
  where attempt_question_id = v_question.id and not (v_desired ? node_key);
  insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
  select v_question.id, d.key, (d.value #>> '{}')::numeric, v_uid, v_now
  from jsonb_each(v_desired) d
  on conflict (attempt_question_id, node_key) do update
  set marks_awarded = excluded.marks_awarded, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  where public.theory_assessment_marks.marks_awarded is distinct from excluded.marks_awarded
     or public.theory_assessment_marks.updated_by is distinct from excluded.updated_by;

  if v_comment is null then
    delete from public.theory_assessment_questions where attempt_question_id = v_question.id;
  else
    insert into public.theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
    values (v_question.id, p_attempt_id, v_comment, v_uid, v_now)
    on conflict (attempt_question_id) do update
    set comment = excluded.comment, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;

  perform public.theory_auto_resolve_manual_question(p_attempt_id, p_attempt_question_id, v_uid);
  return jsonb_build_object('revision', v_revision, 'changed', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_theory_learning_payload(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_answered integer := 0;
  v_unanswered integer := 0;
  v_selected integer := 0;
  v_target integer := 0;
  v_complete boolean;
  v_rule text;
  v_config jsonb;
  v_required_ids text[];
  v_marked public.theory_assessments%rowtype;
  v_is_marked boolean := false;
  v_result jsonb;
  v_question_result jsonb;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  if v_attempt.status in ('submitted', 'auto_submitted') then
    select * into v_marked from public.theory_assessments
    where attempt_id = p_attempt_id and status = 'marked';
    v_is_marked := found;
  end if;

  v_rule := coalesce(v_attempt.paper_snapshot ->> 'questionSelectionRule', 'answer_all');
  v_config := coalesce(v_attempt.paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb);
  select coalesce(array_agg(value), '{}'::text[])
    into v_required_ids
  from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
  if v_rule = 'answer_any' then
    v_target := coalesce(nullif(v_config ->> 'count', '')::integer, 0);
  elsif v_rule = 'required_plus_any' then
    v_target := coalesce(cardinality(v_required_ids), 0) + coalesce(nullif(v_config ->> 'additionalCount', '')::integer, 0);
  else
    select count(*)::integer into v_target from public.attempt_questions where attempt_id = p_attempt_id;
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_id, aq.selected_for_submission, aq.question_snapshot,
           aq.maximum_marks, aa.theory_responses, aa.answered_at, aa.flagged_at,
           (
             q.id is null
             or q.status is distinct from 'published'
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    select bool_and(nullif(trim(coalesce(v_row.theory_responses -> (node ->> 'key') ->> 'text', '')), '') is not null)
      into v_complete
    from jsonb_array_elements(coalesce(v_row.question_snapshot -> 'nodes', '[]'::jsonb)) node
    where coalesce((node ->> 'answerable')::boolean, false);
    if v_row.selected_for_submission then
      v_selected := v_selected + 1;
      if coalesce(v_complete, false) then v_answered := v_answered + 1; else v_unanswered := v_unanswered + 1; end if;
    end if;

    v_question_result := null;
    if v_is_marked and v_row.selected_for_submission then
      v_question_result := jsonb_build_object(
        'awarded', coalesce((
          select sum(m.marks_awarded) from public.theory_assessment_marks m
          where m.attempt_question_id = v_row.attempt_question_id
        ), 0),
        'maximum', public.theory_effective_scheme(v_row.attempt_question_id) -> 'maximum',
        'marks', coalesce((
          select jsonb_object_agg(m.node_key, m.marks_awarded) from public.theory_assessment_marks m
          where m.attempt_question_id = v_row.attempt_question_id
        ), '{}'::jsonb),
        'comment', (
          select c.comment from public.theory_assessment_questions c
          where c.attempt_question_id = v_row.attempt_question_id
        )
      );
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'selection', null,
      'selectionRevision', 0,
      'answeredAt', v_row.answered_at,
      'checkedAt', null,
      'included', v_row.selected_for_submission,
      'required', v_row.question_id::text = any(v_required_ids),
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', null,
      'assessment', v_question_result
    ));
  end loop;

  if v_attempt.status in ('submitted', 'auto_submitted') then
    v_result := case
      when v_is_marked then jsonb_build_object(
        'status', 'marked',
        'awarded', v_marked.awarded_total,
        'maximum', v_marked.maximum_total,
        'percentage', v_marked.percentage,
        'assessedAt', v_marked.assessed_at
      )
      else jsonb_build_object('status', 'awaiting')
    end;
  end if;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'subjectId', v_attempt.subject_id,
    'mode', v_attempt.mode,
    'learningMode', v_attempt.learning_mode,
    'status', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'expiresAt', v_attempt.expires_at,
    'serverNow', clock_timestamp(),
    'submittedAt', v_attempt.submitted_at,
    'practiceSetup', v_attempt.practice_setup,
    'paper', v_attempt.paper_snapshot,
    'objectiveScore', null,
    'maximumScore', null,
    'percentage', null,
    'questions', v_items,
    'counts', jsonb_build_object('answered', v_answered, 'unanswered', v_unanswered, 'selected', v_selected, 'selectionTarget', v_target),
    'review', null,
    'assessment', v_result
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_paper_structure_issue(p_attempt_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule text;
  v_config jsonb;
  v_sel jsonb;
  v_section jsonb;
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_pool_min numeric;
  v_pool_max numeric;
  v_pool_n integer;
  v_pick integer;
  v_ids text[];
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb),
    coalesce(paper_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
  into v_rule, v_config, v_sel
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return 'paper_structure_invalid';
  end if;

  if coalesce(v_sel ->> 'mode', '') = 'sections' then
    for v_section in select value from jsonb_array_elements(coalesce(v_sel -> 'sections', '[]'::jsonb))
    loop
      select coalesce(array_agg(value), '{}'::text[])
        into v_ids
      from jsonb_array_elements_text(coalesce(v_section -> 'questionIds', '[]'::jsonb)) as value;
      select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
        into v_pool_min, v_pool_max, v_pool_n
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
        and aq.question_id::text = any (v_ids)
        and public.theory_effective_maximum(aq.id) is not null;
      if v_pool_n = 0 then
        continue; -- section not present on this attempt (e.g. objective-only)
      end if;
      begin
        v_pick := nullif(v_section ->> 'pick', '')::integer;
      exception
        when invalid_text_representation then
          return 'paper_structure_invalid';
      end;
      if v_pick is null or v_pick < 1 then
        return 'paper_structure_invalid';
      end if;
      if v_pool_n < v_pick or v_pool_min is null then
        return 'paper_structure_invalid';
      end if;
      if v_pool_min is distinct from v_pool_max then
        return 'unequal_question_marks';
      end if;
    end loop;
    return null;
  end if;

  if v_rule in ('answer_all', '') then
    return null;
  end if;

  if v_rule = 'answer_any' then
    begin
      v_count := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return 'paper_structure_invalid';
    end;
    if v_count is null or v_count < 1 then
      return 'paper_structure_invalid';
    end if;
    select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and public.theory_effective_maximum(aq.id) is not null;
    if v_pool_n < v_count or v_pool_min is null then
      return 'paper_structure_invalid';
    end if;
    if v_pool_min is distinct from v_pool_max then
      return 'unequal_question_marks';
    end if;
    return null;
  end if;

  if v_rule = 'required_plus_any' then
    begin
      v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
    exception
      when invalid_text_representation then
        return 'paper_structure_invalid';
    end;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
    if v_additional is null or v_additional < 0 then
      return 'paper_structure_invalid';
    end if;
    if v_additional = 0 then
      return null;
    end if;
    select min(public.theory_effective_maximum(aq.id)), max(public.theory_effective_maximum(aq.id)), count(*)::integer
      into v_pool_min, v_pool_max, v_pool_n
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text <> all (v_required_ids)
      and public.theory_effective_maximum(aq.id) is not null;
    if v_pool_n < v_additional or v_pool_min is null then
      return 'paper_structure_invalid';
    end if;
    if v_pool_min is distinct from v_pool_max then
      return 'unequal_question_marks';
    end if;
    return null;
  end if;

  return 'paper_structure_invalid';
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_paper_structure_maximum(p_attempt_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule text;
  v_config jsonb;
  v_sel jsonb;
  v_section jsonb;
  v_count integer;
  v_additional integer;
  v_required_ids text[];
  v_required_sum numeric := 0;
  v_common numeric;
  v_sum numeric := 0;
  v_issue text;
  v_pick integer;
  v_ids text[];
begin
  v_issue := public.theory_paper_structure_issue(p_attempt_id);
  if v_issue is not null then
    return null;
  end if;

  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb),
    coalesce(paper_snapshot -> 'markingScheme' -> 'rules' -> 'selection', '{}'::jsonb)
  into v_rule, v_config, v_sel
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return null;
  end if;

  if coalesce(v_sel ->> 'mode', '') = 'sections' then
    for v_section in select value from jsonb_array_elements(coalesce(v_sel -> 'sections', '[]'::jsonb))
    loop
      select coalesce(array_agg(value), '{}'::text[])
        into v_ids
      from jsonb_array_elements_text(coalesce(v_section -> 'questionIds', '[]'::jsonb)) as value;
      select min(public.theory_effective_maximum(aq.id)), count(*)::integer
        into v_common, v_count
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
        and aq.question_id::text = any (v_ids)
        and public.theory_effective_maximum(aq.id) is not null;
      if coalesce(v_count, 0) = 0 then
        continue;
      end if;
      v_pick := least(coalesce(nullif(v_section ->> 'pick', '')::integer, 0), v_count);
      if v_pick < 1 or v_common is null then
        return null;
      end if;
      v_sum := v_sum + (v_pick * v_common);
    end loop;
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule in ('answer_all', '') then
    select coalesce(sum(public.theory_effective_maximum(aq.id)), 0) into v_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective';
    return case when v_sum > 0 then v_sum else null end;
  end if;

  if v_rule = 'answer_any' then
    v_count := (v_config ->> 'count')::integer;
    select min(public.theory_effective_maximum(aq.id)) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and public.theory_effective_maximum(aq.id) is not null;
    return v_count * v_common;
  end if;

  if v_rule = 'required_plus_any' then
    v_additional := (v_config ->> 'additionalCount')::integer;
    select coalesce(array_agg(value), '{}'::text[])
      into v_required_ids
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;

    select coalesce(sum(public.theory_effective_maximum(aq.id)), 0) into v_required_sum
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text = any (v_required_ids);

    if v_additional = 0 then
      return case when v_required_sum > 0 then v_required_sum else null end;
    end if;

    select min(public.theory_effective_maximum(aq.id)) into v_common
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective'
      and aq.question_id::text <> all (v_required_ids)
      and public.theory_effective_maximum(aq.id) is not null;
    return v_required_sum + (v_additional * v_common);
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_theory_assessment(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_selected integer := 0;
  v_structure numeric;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, false);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;
  v_structure := public.theory_paper_structure_maximum(p_attempt_id);

  for v_row in
    select aq.id, aq.display_order, aq.question_id, aq.question_snapshot, aq.maximum_marks,
           aa.theory_responses,
           (
             q.id is null
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id and (aq.question_snapshot ->> 'questionType') is distinct from 'objective' and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_effective_scheme(v_row.id);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'maximumMarks', v_row.maximum_marks,
      'scheme', v_scheme,
      'marks', coalesce((
        select jsonb_object_agg(m.node_key, m.marks_awarded)
        from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
      ), '{}'::jsonb),
      'comment', (select c.comment from public.theory_assessment_questions c where c.attempt_question_id = v_row.id),
      'contentChanged', v_row.content_changed,
      'ai', (select jsonb_build_object('status', j.status, 'reason', j.review_reason, 'flags', to_jsonb(j.flags), 'detail', j.detail,
          'willRetry', public.theory_auto_job_can_retry(j), 'calls', j.dispatch_count, 'awarded', j.awarded_total,
          'referenceSource', j.snapshot #>> '{guide,referenceSource}', 'approvedGuide', j.snapshot #> '{guide,approvedGuide}', 'unanswered', j.snapshot ->> 'zeroReason' = 'unanswered')
        from public.theory_auto_jobs j where j.attempt_question_id = v_row.id and j.status <> 'superseded' order by j.updated_at desc, j.id desc limit 1),
      'guide', coalesce((
        select jsonb_agg(jsonb_build_object(
          'pointText', mp.point_text,
          'marks', mp.marks,
          'partKey', part.stable_key,
          'partLabel', part.source_label
        ) order by mp.display_order, mp.id)
        from public.theory_marking_points mp
        left join public.theory_question_parts part on part.id = mp.part_id
        where mp.question_id = v_row.question_id
      ), '[]'::jsonb)
    ));
  end loop;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'attemptStatus', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'submittedAt', v_attempt.submitted_at,
    'timeUsedSeconds', v_attempt.time_used_seconds,
    'student', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = v_attempt.student_id),
    'subject', (select jsonb_build_object('id', s.id, 'name', s.name) from public.subjects s where s.id = v_attempt.subject_id),
    'paper', v_attempt.paper_snapshot,
    'selected', v_selected,
    'structureMaximum', v_structure,
    'resultCounts', case when v_attempt.practice_setup ->> 'questionType' = 'mixed'
      then public.mixed_theory_response_counts(p_attempt_id)
      else v_attempt.practice_setup -> 'resultCounts' end,
    'assessment', jsonb_build_object(
      'status', case when v_assessment.attempt_id is null then 'awaiting' when v_assessment.status = 'marked' then 'marked' else 'in_progress' end,
      'revision', coalesce(v_assessment.revision, 0),
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', coalesce(v_assessment.maximum_total, v_structure),
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at,
      'assessedByName', (select p.full_name from public.profiles p where p.id = v_assessment.assessed_by),
      'updatedAt', v_assessment.updated_at,
      'updatedByName', (select p.full_name from public.profiles p where p.id = v_assessment.updated_by)
    ),
    'state', public.theory_submission_state(p_attempt_id),
    'markedByAi', coalesce(v_assessment.released_automatically, false),
    'holdReason', (select h.reason from public.theory_result_holds h where h.attempt_id = p_attempt_id and h.closed_at is null),
    'issues', public.theory_assessment_issues(p_attempt_id),
    'questions', v_items
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_theory_mark_paper_progress(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_waiting integer := 0;
  v_marking integer := 0;
  v_completed integer := 0;
  v_attention integer := 0;
  v_selected integer := 0;
  v_phase text;
  v_questions jsonb := '[]'::jsonb;
  v_row record;
  v_job record;
  v_marks jsonb;
  v_comment text;
  v_cap integer;
  v_today integer;
  v_daily_cap boolean := false;
  v_structure numeric;
  v_issues jsonb := '[]'::jsonb;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;
  v_structure := public.theory_paper_structure_maximum(p_attempt_id);
  v_issues := public.theory_assessment_issues(p_attempt_id);

  for v_row in
    select aq.id, aq.display_order, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot ->> 'questionType' = 'theory'
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    select job.status, job.awarded_total, job.maximum_total, job.review_reason, public.theory_auto_job_can_retry(job) as can_retry
      into v_job
    from public.theory_auto_jobs job
    where job.attempt_question_id = v_row.id
      and job.status is distinct from 'superseded'
    order by job.updated_at desc
    limit 1;

    select coalesce(jsonb_object_agg(m.node_key, m.marks_awarded), '{}'::jsonb)
      into v_marks
    from public.theory_assessment_marks m
    where m.attempt_question_id = v_row.id;
    select c.comment into v_comment
    from public.theory_assessment_questions c
    where c.attempt_question_id = v_row.id;

    if v_job.status is null then
      v_attention := v_attention + 1;
    elsif v_job.status = 'queued' then
      v_waiting := v_waiting + 1;
    elsif v_job.status in ('leased', 'dispatched') or v_job.can_retry then
      v_marking := v_marking + 1;
    elsif v_job.status in ('successful', 'resolved_manual') then
      v_completed := v_completed + 1;
    else
      v_attention := v_attention + 1;
    end if;

    v_questions := v_questions || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.id,
      'displayOrder', v_row.display_order,
      'jobStatus', v_job.status,
      'reviewReason', v_job.review_reason,
      'awarded', coalesce(v_job.awarded_total, (
        select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
      )),
      'maximum', coalesce(v_job.maximum_total, public.theory_effective_maximum(v_row.id)),
      'marks', coalesce(v_marks, '{}'::jsonb),
      'comment', coalesce(v_comment, '')
    ));
  end loop;

  select daily_cap into v_cap from public.theory_auto_settings where id = true;
  -- Cap blocks starting queued work; keep the flag visible even while another answer is processing.
  if v_cap is not null and v_waiting > 0 then
    select count(*)::integer into v_today
    from public.theory_auto_operations
    where dispatched_at >= date_trunc('day', clock_timestamp());
    v_daily_cap := v_today >= v_cap;
  end if;

  -- Priority: marked > active marking > finishing > daily cap (queued-only) > waiting > attention.
  -- Active processing must not be hidden behind waiting or daily_cap.
  if v_assessment.status = 'marked' then
    v_phase := 'marked';
  elsif v_marking > 0 then
    v_phase := 'marking';
  elsif v_selected > 0 and v_completed = v_selected and v_attention = 0 then
    v_phase := 'finishing';
  elsif v_daily_cap and v_waiting > 0 then
    v_phase := 'daily_cap';
  elsif v_waiting > 0 then
    v_phase := 'waiting';
  elsif v_attention > 0 then
    v_phase := 'needs_attention';
  elsif v_completed > 0 then
    v_phase := 'finishing';
  else
    v_phase := 'needs_attention';
  end if;

  return jsonb_build_object(
    'attemptId', p_attempt_id,
    'phase', v_phase,
    'waiting', v_waiting,
    'marking', v_marking,
    'completed', v_completed,
    'needsAttention', v_attention,
    'selected', v_selected,
    'dailyCapReached', v_daily_cap,
    'awaitingFinalise', v_assessment.status is distinct from 'marked'
      and public.theory_attempt_has_teacher_draft(p_attempt_id),
    'structureMaximum', v_structure,
    'assessment', case when v_assessment.attempt_id is null then null else jsonb_build_object(
      'status', v_assessment.status,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at
    ) end,
    'questions', v_questions,
    'issues', v_issues
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_theory_auto_state(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_marked boolean := false;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_submitted integer := 0;
  v_completed integer := 0;
  v_queued integer := 0;
  v_marking integer := 0;
  v_review integer := 0;
  v_state text;
  v_phase text;
  v_awarded numeric;
  v_maximum numeric;
  v_feedback text;
  v_human boolean;
  v_teacher_draft boolean;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status not in ('submitted', 'auto_submitted') then return null; end if;
  if not public.theory_marking_attempt_eligible(v_attempt) then
    return null;
  end if;
  select status = 'marked' into v_marked from public.theory_assessments where attempt_id = p_attempt_id;
  -- A withheld result shows nothing, exactly like a teacher's unfinished draft.
  v_teacher_draft := public.theory_attempt_has_teacher_draft(p_attempt_id) or public.theory_result_is_held(p_attempt_id);

  for v_row in
    select aq.id as attempt_question_id, aq.question_snapshot, aq.maximum_marks, job.status, job.reference_source, job.can_retry
    from public.attempt_questions aq
    left join lateral (
      select j.status, j.snapshot #>> '{guide,referenceSource}' as reference_source,
        public.theory_auto_job_can_retry(j) as can_retry
      from public.theory_auto_jobs j
      where j.attempt_question_id = aq.id and j.status <> 'superseded'
      order by j.updated_at desc, j.id desc limit 1
    ) job on true
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot->>'questionType' = 'theory'
    order by aq.display_order
  loop
    v_submitted := v_submitted + 1;
    if v_row.status is null then
      continue;
    end if;
    select exists (
      select 1 from public.theory_assessment_marks m
      where m.attempt_question_id = v_row.attempt_question_id and m.updated_by is not null
    ) into v_human;
    v_awarded := null;
    v_maximum := null;
    v_feedback := null;
    if v_marked or (v_row.status = 'successful' and not v_teacher_draft) then
      v_state := 'released';
      v_maximum := (public.theory_effective_scheme(v_row.attempt_question_id) ->> 'maximum')::numeric;
      select coalesce(sum(m.marks_awarded), 0), max(c.comment)
        into v_awarded, v_feedback
      from public.theory_assessment_marks m
      left join public.theory_assessment_questions c on c.attempt_question_id = m.attempt_question_id
      where m.attempt_question_id = v_row.attempt_question_id;
    elsif v_row.status = 'queued' then
      v_state := 'queued';
    elsif (v_row.status in ('leased', 'dispatched') or v_row.can_retry) and not v_human then
      v_state := 'marking';
    else
      v_state := 'review';
    end if;
    if v_state = 'released' then v_completed := v_completed + 1;
    elsif v_state = 'queued' then v_queued := v_queued + 1;
    elsif v_state = 'marking' then v_marking := v_marking + 1;
    else v_review := v_review + 1;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'state', v_state,
      'awarded', case when v_state = 'released' then v_awarded else null end,
      'maximum', case when v_state = 'released' then v_maximum else null end,
      'provisional', v_state = 'released' and not v_human and coalesce(v_row.reference_source = 'provisional', false),
      'feedback', case when v_state = 'released' then v_feedback else null end
    ));
  end loop;

  if v_submitted = 0 or jsonb_array_length(v_items) = 0 then
    return null;
  end if;
  v_phase := case
    when v_marked then 'complete'
    when v_queued > 0 or v_marking > 0 then case when v_completed > 0 then 'partial' else 'marking' end
    when v_review > 0 then case when v_completed > 0 then 'partial' else 'review' end
    else 'review'
  end;
  return jsonb_build_object(
    'phase', v_phase,
    'completed', v_completed,
    'queued', v_queued,
    'marking', v_marking,
    'review', v_review,
    'submitted', v_submitted,
    'questions', v_items
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_auto_mark_dispatched(p_job_id uuid, p_operation_id uuid, p_worker text, p_provider text, p_model text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
  v_job public.theory_auto_jobs%rowtype;
  v_cap integer;
  v_today integer;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.operation_id is distinct from p_operation_id then
    return jsonb_build_object('ok', false, 'code', 'operation_mismatch', 'operationId', v_job.operation_id);
  end if;
  if v_job.dispatched_at is not null or v_job.status in ('dispatched', 'unknown', 'successful', 'confirmed_failure', 'needs_review', 'resolved_manual', 'superseded') then
    return jsonb_build_object('ok', false, 'code', 'already_dispatched', 'operationId', v_job.operation_id);
  end if;
  if v_job.status is distinct from 'leased'
     or v_job.lease_owner is distinct from p_worker
     or v_job.lease_until is null
     or v_job.lease_until <= v_now then
    return jsonb_build_object('ok', false, 'code', 'not_leased');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('theory-auto-dispatch', 0));
  v_now := clock_timestamp();
  if v_job.lease_until is null or v_job.lease_until <= v_now then
    return jsonb_build_object('ok', false, 'code', 'not_leased');
  end if;
  select daily_cap into v_cap from public.theory_auto_settings where id = true;
  if v_cap is not null then
    select count(*)::integer into v_today
    from public.theory_auto_operations
    where dispatched_at >= date_trunc('day', v_now);
    if v_today >= v_cap then
      update public.theory_auto_jobs
      set status = 'queued', lease_owner = null, lease_until = null, updated_at = v_now
      where id = p_job_id;
      return jsonb_build_object('ok', false, 'code', 'daily_cap');
    end if;
  end if;
  update public.theory_auto_operations
  set status = 'dispatched', provider = p_provider, model = p_model, dispatched_at = v_now
  where id = p_operation_id and job_id = p_job_id and dispatched_at is null;
  if not found then
    raise exception 'AUTO_MARK_NOT_DISPATCHED' using errcode = 'P0001';
  end if;
  update public.theory_auto_jobs
  set status = 'dispatched',
      dispatched_at = v_now,
      dispatch_count = dispatch_count + 1,
      provider = p_provider,
      model = p_model,
      lease_until = v_now + interval '3 minutes',
      updated_at = v_now
  where id = p_job_id;
  return jsonb_build_object('ok', true, 'operationId', v_job.operation_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_assessment_protect()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_attempt uuid;
begin
  if tg_table_name = 'theory_assessments' then
    if old.status = 'marked'
       and current_setting('eps.theory_recall', true) is distinct from old.attempt_id::text then
      raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if tg_table_name = 'theory_assessment_questions' then
    v_attempt := new.attempt_id;
  else
    select aq.attempt_id into v_attempt
    from public.attempt_questions aq
    where aq.id = new.attempt_question_id;
  end if;

  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = v_attempt and ta.status = 'marked'
  ) then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.theory_attach_job_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_context jsonb;
  v_passage text;
begin
  if new.status <> 'queued' then return new; end if;
  select ap.body, i.academic_context into v_passage, v_context
  from public.attempt_questions aq
  left join public.attempt_passages ap on ap.attempt_id=aq.attempt_id
    and ap.passage_id::text=aq.question_snapshot->>'passageId'
  left join public.theory_attempt_marking_inputs i on i.attempt_question_id=aq.id
  where aq.id=new.attempt_question_id and aq.attempt_id=new.attempt_id;
  new.snapshot := new.snapshot || jsonb_strip_nulls(jsonb_build_object(
    'academicContext', v_context,
    'passage', case when char_length(v_passage) <= 60000 then v_passage end,
    'passageTooLong', case when char_length(v_passage) > 60000 then true end
  ));
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.exam_paper_readiness(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paper public.exam_papers%rowtype;
  v_member_count integer;
  v_ineligible integer;
  v_order_ok boolean;
  v_referenced boolean;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
  v_attention jsonb := '[]'::jsonb;
  v_ai_theory boolean := false;
  v_pub jsonb;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;
  v_ai_theory := true;

  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;
  if v_paper.paper_type = 'theory' then
    if v_paper.expected_question_count is null then
      v_missing := array_append(v_missing, 'expected_question_count');
    end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null then
      v_missing := array_append(v_missing, 'question_selection_rule');
    else
      v_issues := v_issues || public.exam_paper_selection_issues(p_paper_id);
    end if;
  end if;

  select count(*)::integer into v_member_count
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_order_ok := public.exam_paper_display_order_ok(p_paper_id);

  if v_member_count = 0 then
    v_issues := array_append(v_issues, 'no_questions');
  elsif not v_order_ok then
    v_issues := array_append(v_issues, 'display_order_gaps');
  end if;
  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  elsif v_paper.paper_type is distinct from 'theory'
     and v_paper.expected_question_count is null
     and v_member_count > 0
     and not v_paper.questions_confirmed then
    v_issues := array_append(v_issues, 'confirm_questions');
  end if;

  -- Content blockers match exam_paper_publication_check.problems (not draft status).
  v_pub := public.exam_paper_publication_check(p_paper_id);
  select coalesce(jsonb_array_length(v_pub -> 'problems'), 0)::integer,
         coalesce(
           (
             select jsonb_agg(prob ->> 'questionId')
             from jsonb_array_elements(coalesce(v_pub -> 'problems', '[]'::jsonb)) prob
           ),
           '[]'::jsonb
         )
    into v_ineligible, v_attention;

  if v_ineligible > 0 then v_issues := array_append(v_issues, 'ineligible_questions'); end if;
  v_referenced := public.exam_paper_is_referenced(p_paper_id);

  return jsonb_build_object(
    'ready', cardinality(v_missing) = 0 and cardinality(array_remove(v_issues, 'confirm_questions')) = 0,
    'missingDetails', to_jsonb(v_missing),
    'issues', to_jsonb(v_issues),
    'memberCount', v_member_count,
    'ineligibleCount', v_ineligible,
    'expectedQuestionCount', v_paper.expected_question_count,
    'questionsConfirmed', v_paper.questions_confirmed,
    'referenced', v_referenced,
    'attentionQuestionIds', v_attention,
    'deleteBlocker', case
      when v_paper.status = 'published' then 'published'
      when v_referenced then 'referenced'
      when v_paper.status = 'archived' then 'archived'
      else null
    end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.exam_paper_content_publication_check(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paper public.exam_papers%rowtype;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
  v_member_count integer := 0;
  v_order_ok boolean;
  v_drafts jsonb := '[]'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_row record;
  v_reasons text[];
  v_ai_theory boolean := false;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;
  v_ai_theory := true;

  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;
  if v_paper.paper_type = 'theory' then
    if v_paper.expected_question_count is null then
      v_missing := array_append(v_missing, 'expected_question_count');
    end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null then
      v_missing := array_append(v_missing, 'question_selection_rule');
    else
      v_issues := v_issues || public.exam_paper_selection_issues(p_paper_id);
    end if;
  end if;

  select count(*)::integer into v_member_count
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_order_ok := public.exam_paper_display_order_ok(p_paper_id);

  if v_member_count = 0 then
    v_issues := array_append(v_issues, 'no_questions');
  elsif not v_order_ok then
    v_issues := array_append(v_issues, 'display_order_gaps');
  end if;
  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  elsif v_paper.paper_type is distinct from 'theory'
     and v_paper.expected_question_count is null
     and v_member_count > 0
     and not v_paper.questions_confirmed then
    v_issues := array_append(v_issues, 'confirm_questions');
  end if;

  for v_row in
    select epq.question_id,
           epq.display_order,
           epq.source_number,
           q.status,
           q.question_type,
           q.subject_id,
           q.explanation,
           q.model_answer,
           s.is_active as subject_active,
           t.is_active as topic_active,
           q.topic_id
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    join public.subjects s on s.id = q.subject_id
    left join public.topics t on t.id = q.topic_id
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    v_reasons := '{}';

    if v_row.subject_id <> v_paper.subject_id then
      v_reasons := array_append(v_reasons, 'subject_mismatch');
    end if;
    if not v_row.subject_active then
      v_reasons := array_append(v_reasons, 'inactive_subject');
    end if;
    if v_row.topic_id is not null and not coalesce(v_row.topic_active, false) then
      v_reasons := array_append(v_reasons, 'inactive_topic');
    end if;
    if (v_paper.paper_type = 'objective' and v_row.question_type <> 'objective')
       or (v_paper.paper_type = 'theory' and v_row.question_type <> 'theory')
       or v_paper.paper_type = 'practical' then
      v_reasons := array_append(v_reasons, 'question_type');
    end if;
    if v_row.status = 'archived' then
      v_reasons := array_append(v_reasons, 'archived_question');
    end if;

    if v_row.question_type = 'objective' then
      if (select count(*) from public.question_options o where o.question_id = v_row.question_id) < 2 then
        v_reasons := array_append(v_reasons, 'option_count');
      end if;
      if (select count(*) from public.question_options o where o.question_id = v_row.question_id and o.is_correct) <> 1 then
        v_reasons := array_append(v_reasons, 'correct_option');
      end if;
    elsif v_row.question_type = 'theory' then
      if not public.theory_question_is_deliverable(v_row.question_id) then
        v_reasons := array_append(v_reasons, 'unusable_prompt');
      end if;
      if public.theory_question_has_ambiguous_answer_shaped_parts(v_row.question_id) then
        v_reasons := array_append(v_reasons, 'ambiguous_prompt_structure');
      end if;
      if not v_ai_theory and v_paper.paper_type is distinct from 'theory' then
        if nullif(trim(v_row.model_answer), '') is null then
          v_reasons := array_append(v_reasons, 'missing_model_answer');
        end if;
        if not exists (select 1 from public.theory_marking_points m where m.question_id = v_row.question_id) then
          v_reasons := array_append(v_reasons, 'missing_marking_points');
        end if;
      end if;
    end if;

    if v_row.question_type is distinct from 'theory' and exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id and not i.answer_confirmed
    ) then
      v_reasons := array_append(v_reasons, 'answer_unconfirmed');
    end if;
    if exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id
        and public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings)
    ) then
      v_reasons := array_append(v_reasons, 'unresolved_warnings');
    end if;
    if exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id
        and i.review_state not in ('saved', 'excluded')
    ) then
      v_reasons := array_append(v_reasons, 'needs_review');
    end if;

    if cardinality(v_reasons) > 0 then
      v_problems := v_problems || jsonb_build_array(jsonb_build_object(
        'questionId', v_row.question_id,
        'displayOrder', v_row.display_order,
        'sourceNumber', v_row.source_number,
        'reasons', to_jsonb(v_reasons)
      ));
    elsif v_row.status = 'draft' then
      v_drafts := v_drafts || jsonb_build_array(v_row.question_id);
    end if;
  end loop;

  return jsonb_build_object(
    'paperId', p_paper_id,
    'status', v_paper.status,
    'memberCount', v_member_count,
    'expectedQuestionCount', v_paper.expected_question_count,
    'questionsConfirmed', v_paper.questions_confirmed,
    'aiTheoryMarking', v_ai_theory,
    'missingDetails', to_jsonb(v_missing),
    'paperIssues', to_jsonb(v_issues),
    'draftQuestionIds', v_drafts,
    'problems', v_problems,
    'publishable',
      cardinality(v_missing) = 0
      and cardinality(array_remove(v_issues, 'confirm_questions')) = 0
      and jsonb_array_length(v_problems) = 0
      and v_member_count > 0
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- Student results
-- ---------------------------------------------------------------------------

-- Released marking detail for the owner. Marking rubrics and unapproved answers are never returned.
create function public.student_theory_feedback(p_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_attempt public.exam_attempts%rowtype; v_assessment public.theory_assessments%rowtype;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked';
  if not found or public.theory_result_is_held(p_attempt_id) then return null; end if;
  return jsonb_build_object(
    'markedByAi', v_assessment.released_automatically,
    'practiceMarks', exists (select 1 from public.theory_attempt_allocations f join public.attempt_questions aq on aq.id = f.attempt_question_id
      where aq.attempt_id = p_attempt_id and aq.selected_for_submission and f.source <> 'document' and f.basis <> 'part_marks'),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'attemptQuestionId', aq.id,
        'allocation', jsonb_build_object('source', s.scheme ->> 'source', 'basis', s.scheme ->> 'basis'),
        'maximum', s.scheme -> 'maximum',
        'parts', (select jsonb_agg(jsonb_build_object('key', t ->> 'key', 'label', t ->> 'label', 'maximum', t -> 'maximum', 'awarded',
            (select m.marks_awarded from public.theory_assessment_marks m where m.attempt_question_id = aq.id and m.node_key = t ->> 'key')) order by ord)
          from jsonb_array_elements(s.scheme -> 'targets') with ordinality e(t, ord)),
        'detail', job.detail,
        'unanswered', job.snapshot ->> 'zeroReason' = 'unanswered',
        'modelAnswer', case
          when job.snapshot #>> '{guide,referenceSource}' in ('approved_suggestion', 'model_answer') then job.snapshot #>> '{guide,referenceAnswer}'
          when coalesce(job.snapshot #>> '{guide,referenceSource}', '') = '' and i.reference -> 'ok' = 'true'::jsonb then i.reference ->> 'referenceAnswer' end
      ) order by aq.display_order)
      from public.attempt_questions aq
      cross join lateral (select public.theory_effective_scheme(aq.id) as scheme) s
      left join public.theory_attempt_marking_inputs i on i.attempt_question_id = aq.id
      left join lateral (select j.detail, j.snapshot from public.theory_auto_jobs j
        where j.attempt_question_id = aq.id and j.status = 'successful' order by j.updated_at desc limit 1) job on true
      where aq.attempt_id = p_attempt_id and aq.selected_for_submission and aq.question_snapshot ->> 'questionType' = 'theory'
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.student_theory_feedback(uuid) from public, anon;
grant execute on function public.student_theory_feedback(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Administrator workflow
-- ---------------------------------------------------------------------------

create function public.theory_submission_state(p_attempt_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with selected as (
    select aq.id, job.status, job.review_reason, job.flags, job.can_retry
    from public.attempt_questions aq
    left join lateral (select j.status, j.review_reason, j.flags, public.theory_auto_job_can_retry(j) as can_retry
      from public.theory_auto_jobs j where j.attempt_question_id = aq.id and j.status <> 'superseded'
      order by j.updated_at desc, j.id desc limit 1) job on true
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission and aq.question_snapshot ->> 'questionType' = 'theory'
  ), counts as (
    select count(*)::integer as total,
      count(*) filter (where status in ('successful', 'resolved_manual'))::integer as completed,
      count(*) filter (where status in ('queued', 'leased', 'dispatched') or can_retry)::integer as active,
      count(*) filter (where status in ('unknown', 'confirmed_failure') and not can_retry)::integer as failed,
      count(*) filter (where status is null or (status = 'needs_review' and not can_retry))::integer as attention,
      (array_agg(review_reason) filter (where review_reason is not null and not coalesce(can_retry, false)
        and status in ('needs_review', 'unknown', 'confirmed_failure')))[1] as reason,
      coalesce(bool_or(cardinality(flags) > 0), false) as flagged
    from selected
  )
  select jsonb_build_object('total', total, 'completed', completed, 'active', active, 'failed', failed, 'attention', attention,
    'flagged', flagged, 'teacherDraft', d.draft, 'held', h.held,
    'reason', case when marked.yes then null when h.held then 'held' when d.draft then 'teacher_draft'
      when active > 0 then null else coalesce(reason, case when completed < total or total = 0 then 'not_marked' else 'not_released' end) end,
    'status', case when marked.yes then 'marked' when h.held or d.draft then 'needs_attention' when active > 0 then 'processing'
      when failed > 0 then 'failed' else 'needs_attention' end,
    'canMark', not marked.yes and not h.held and not d.draft and active = 0,
    'canRelease', not marked.yes and total > 0 and completed = total and active = 0)
  from counts
  cross join (select public.theory_attempt_has_teacher_draft(p_attempt_id) as draft) d
  cross join (select public.theory_result_is_held(p_attempt_id) as held) h
  cross join (select exists (select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked') as yes) marked;
$$;
revoke all on function public.theory_submission_state(uuid) from public, anon, authenticated;

create function public.admin_theory_ai_queue(p_subject_id uuid default null, p_paper_id uuid default null,
  p_status text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.theory_marker_actor(); v_status text := nullif(btrim(coalesce(p_status, '')), ''); v_out jsonb;
begin
  if v_status is not null and v_status not in ('processing', 'marked', 'needs_attention', 'failed')
    or p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023';
  end if;
  with attempts as materialized (
    select a.id, a.student_id, a.subject_id, coalesce(a.follow_on_paper_id, a.exam_paper_id) as paper_id, a.paper_snapshot, a.submitted_at,
      a.practice_setup ->> 'questionType' as kind, p.full_name, s.name as subject_name, ta.status as assessment_status,
      ta.awarded_total, ta.maximum_total, ta.percentage, ta.released_automatically
    from public.exam_attempts a
    join public.profiles p on p.id = a.student_id join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.learning_mode in ('past_paper', 'mock') and public.theory_marking_attempt_eligible(a)
  ), base as materialized (
    select t.*, case when t.assessment_status = 'marked' then jsonb_build_object('status', 'marked') else public.theory_submission_state(t.id) end as state
    from attempts t
  ), filtered as (
    select * from base where (p_subject_id is null or subject_id = p_subject_id) and (p_paper_id is null or paper_id = p_paper_id)
      and (v_status is null or state ->> 'status' = v_status)
  )
  select jsonb_build_object('total', (select count(*) from filtered), 'limit', p_limit, 'offset', p_offset,
    'counts', (select jsonb_build_object('processing', count(*) filter (where state ->> 'status' = 'processing'),
      'marked', count(*) filter (where state ->> 'status' = 'marked'), 'needsAttention', count(*) filter (where state ->> 'status' = 'needs_attention'),
      'failed', count(*) filter (where state ->> 'status' = 'failed')) from base),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', subject_id, 'name', subject_name) order by subject_name)
      from (select distinct subject_id, subject_name from base) x), '[]'::jsonb),
    'papers', coalesce((select jsonb_agg(jsonb_build_object('id', paper_id, 'subjectId', subject_id, 'title', title, 'year', year) order by year desc nulls last, title)
      from (select distinct on (paper_id) paper_id, subject_id, paper_snapshot ->> 'title' as title, nullif(paper_snapshot ->> 'year', '')::integer as year
        from base where paper_id is not null order by paper_id, submitted_at desc) x), '[]'::jsonb),
    'paused', (select case when paused_until > clock_timestamp() then pause_reason end from public.theory_auto_settings where id),
    'dailyCapReached', (select daily_cap is not null and (select count(*) from public.theory_auto_operations
      where dispatched_at >= date_trunc('day', clock_timestamp())) >= daily_cap from public.theory_auto_settings where id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('attemptId', id, 'studentName', full_name, 'subjectName', subject_name,
        'paperId', paper_id, 'paperTitle', paper_snapshot ->> 'title', 'paperYear', nullif(paper_snapshot ->> 'year', '')::integer,
        'kind', kind, 'submittedAt', submitted_at, 'state', case when assessment_status = 'marked' then public.theory_submission_state(id) else state end,
        'awardedTotal', awarded_total, 'maximumTotal', maximum_total, 'percentage', percentage, 'markedByAi', coalesce(released_automatically, false)) order by rank, submitted_at desc, id)
      from (select f.*, case state ->> 'status' when 'failed' then 0 when 'needs_attention' then 1 when 'processing' then 2 else 3 end as rank
        from filtered f order by rank, submitted_at desc, id limit p_limit offset p_offset) page), '[]'::jsonb)) into v_out;
  return v_out;
end;
$$;
revoke all on function public.admin_theory_ai_queue(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_theory_ai_queue(uuid, uuid, text, integer, integer) to authenticated;

-- Mark or retry one submission. Answers, snapshots, released results and earlier job history are kept.
create function public.admin_ai_mark_submission(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := public.theory_marker_actor(); v_attempt public.exam_attempts%rowtype; v_state jsonb; v_job public.theory_auto_jobs%rowtype;
  v_retried integer := 0; v_superseded integer := 0; v_queued integer;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  v_state := public.theory_submission_state(p_attempt_id);
  if v_state ->> 'status' = 'marked' then return jsonb_build_object('ok', false, 'code', 'already_marked'); end if;
  if (v_state ->> 'held')::boolean then return jsonb_build_object('ok', false, 'code', 'held'); end if;
  if (v_state ->> 'teacherDraft')::boolean then return jsonb_build_object('ok', false, 'code', 'teacher_draft'); end if;
  if (v_state ->> 'active')::integer > 0 then return jsonb_build_object('ok', true, 'code', 'already_processing', 'queued', 0); end if;
  for v_job in
    select * from public.theory_auto_jobs where attempt_id = p_attempt_id and status in ('needs_review', 'unknown', 'confirmed_failure')
    order by id for update
  loop
    if v_job.snapshot ->> 'workerVersion' = '3' and v_job.snapshot -> 'guide' is distinct from 'null'::jsonb then
      update public.theory_auto_jobs set retry_budget = least(dispatch_count + 4, 40) where id = v_job.id;
      perform public.theory_auto_reopen_job(v_job.id);
      v_retried := v_retried + 1;
    else
      -- Older jobs were frozen without a usable allocation. Keep them on record and queue a new one.
      update public.theory_auto_jobs set status = 'superseded', lease_owner = null, lease_until = null, updated_at = clock_timestamp() where id = v_job.id;
      v_superseded := v_superseded + 1;
    end if;
  end loop;
  v_queued := public.theory_auto_enqueue_attempt(p_attempt_id);
  update public.theory_auto_settings set paused_until = null, pause_reason = null where paused_until is not null;
  perform public.admin_write_audit(v_uid, 'ai_mark_theory_submission', 'exam_attempt', p_attempt_id,
    jsonb_build_object('queued', v_queued, 'retried', v_retried, 'superseded', v_superseded));
  return jsonb_build_object('ok', true, 'queued', v_queued + v_retried, 'state', public.theory_submission_state(p_attempt_id));
end;
$$;
revoke all on function public.admin_ai_mark_submission(uuid) from public, anon;
grant execute on function public.admin_ai_mark_submission(uuid) to authenticated;

create function public.admin_ai_mark_submissions(p_attempt_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.theory_marker_actor(); v_id uuid; v_out jsonb := '[]'::jsonb; v_one jsonb;
begin
  if coalesce(cardinality(p_attempt_ids), 0) not between 1 and 50 then raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023'; end if;
  for v_id in select distinct x from unnest(p_attempt_ids) x order by x loop
    begin
      v_one := public.admin_ai_mark_submission(v_id);
    exception when others then
      v_one := jsonb_build_object('ok', false, 'code', case when sqlstate = '55P03' then 'busy' else 'not_eligible' end);
    end;
    v_out := v_out || jsonb_build_array(v_one || jsonb_build_object('attemptId', v_id));
  end loop;
  return jsonb_build_object('results', v_out);
end;
$$;
revoke all on function public.admin_ai_mark_submissions(uuid[]) from public, anon;
grant execute on function public.admin_ai_mark_submissions(uuid[]) to authenticated;

-- Confirm and release a complete AI assessment. Incomplete or invalid marks are refused.
create function public.admin_release_ai_assessment(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := public.theory_marker_actor(); v_attempt public.exam_attempts%rowtype; v_state jsonb; v_hold public.theory_result_holds%rowtype;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  v_state := public.theory_submission_state(p_attempt_id);
  if v_state ->> 'status' = 'marked' then return jsonb_build_object('ok', false, 'code', 'already_marked'); end if;
  if (v_state ->> 'teacherDraft')::boolean then return jsonb_build_object('ok', false, 'code', 'teacher_draft'); end if;
  if not (v_state ->> 'canRelease')::boolean then return jsonb_build_object('ok', false, 'code', 'incomplete'); end if;
  update public.theory_result_holds set closed_by = v_uid, closed_at = clock_timestamp()
    where attempt_id = p_attempt_id and closed_at is null returning * into v_hold;
  if not public.theory_auto_try_release_attempt(p_attempt_id, v_uid, null) then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
  end if;
  if v_hold.ranking_hidden then
    update public.ranking_entries set hidden_by_withdrawal = false where attempt_id = p_attempt_id;
  end if;
  perform public.admin_write_audit(v_uid, 'release_ai_theory_assessment', 'exam_attempt', p_attempt_id, jsonb_build_object('wasHeld', v_hold.id is not null));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_release_ai_assessment(uuid) from public, anon;
grant execute on function public.admin_release_ai_assessment(uuid) to authenticated;

-- Withhold an AI result. The withdrawn totals and marks are kept with the hold. Results finalised by a person cannot be withdrawn here.
create function public.admin_withhold_ai_assessment(p_attempt_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := public.theory_marker_actor(); v_attempt public.exam_attempts%rowtype; v_assessment public.theory_assessments%rowtype; v_hidden boolean := false;
begin
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023'; end if;
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  if public.theory_result_is_held(p_attempt_id) then return jsonb_build_object('ok', false, 'code', 'held'); end if;
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;
  if v_assessment.status = 'marked' and not v_assessment.released_automatically then
    return jsonb_build_object('ok', false, 'code', 'finalised_by_teacher');
  end if;
  if v_assessment.status = 'marked' then
    update public.ranking_entries set hidden_by_withdrawal = true where attempt_id = p_attempt_id and not hidden_by_withdrawal;
    v_hidden := found;
    perform set_config('eps.theory_recall', p_attempt_id::text, true);
    update public.theory_assessments set status = 'in_progress', awarded_total = null, maximum_total = null, percentage = null,
      score_breakdown = null, assessed_at = null, released_automatically = false, revision = revision + 1, updated_at = clock_timestamp()
    where attempt_id = p_attempt_id;
    perform set_config('eps.theory_recall', '', true);
    if v_attempt.practice_setup ->> 'questionType' = 'theory' then
      update public.exam_attempts set objective_score = null, maximum_score = null, percentage = null where id = p_attempt_id;
    end if;
  end if;
  insert into public.theory_result_holds (attempt_id, reason, held_by, previous_result, ranking_hidden)
  values (p_attempt_id, btrim(p_reason), v_uid, jsonb_build_object('awarded', v_assessment.awarded_total, 'maximum', v_assessment.maximum_total,
    'percentage', v_assessment.percentage, 'assessedAt', v_assessment.assessed_at, 'marks', (select jsonb_agg(jsonb_build_object(
      'attemptQuestionId', m.attempt_question_id, 'key', m.node_key, 'marks', m.marks_awarded)) from public.theory_assessment_marks m
      join public.attempt_questions aq on aq.id = m.attempt_question_id where aq.attempt_id = p_attempt_id)), v_hidden);
  perform public.admin_write_audit(v_uid, 'withhold_ai_theory_assessment', 'exam_attempt', p_attempt_id,
    jsonb_build_object('wasReleased', v_assessment.status is not distinct from 'marked', 'percentage', v_assessment.percentage));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_withhold_ai_assessment(uuid, text) from public, anon;
grant execute on function public.admin_withhold_ai_assessment(uuid, text) to authenticated;

-- Mark a withheld submission again from the start. The previous marks stay in the hold record and the audit log.
create function public.admin_remark_withheld_submission(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := public.theory_marker_actor(); v_attempt public.exam_attempts%rowtype; v_queued integer;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  if not public.theory_result_is_held(p_attempt_id) then return jsonb_build_object('ok', false, 'code', 'not_held'); end if;
  if public.theory_attempt_has_teacher_draft(p_attempt_id) then return jsonb_build_object('ok', false, 'code', 'teacher_draft'); end if;
  if exists (select 1 from public.theory_auto_jobs where attempt_id = p_attempt_id and status in ('leased', 'dispatched')) then
    return jsonb_build_object('ok', false, 'code', 'already_processing');
  end if;
  update public.theory_auto_jobs set status = 'superseded', updated_at = clock_timestamp() where attempt_id = p_attempt_id and status <> 'superseded';
  delete from public.theory_assessment_marks m using public.attempt_questions aq
    where aq.id = m.attempt_question_id and aq.attempt_id = p_attempt_id and m.updated_by is null;
  delete from public.theory_assessment_questions where attempt_id = p_attempt_id and updated_by is null;
  -- The hold stays open, so the new marks wait for Confirm and release.
  v_queued := public.theory_auto_enqueue_attempt(p_attempt_id);
  perform public.admin_write_audit(v_uid, 'remark_withheld_theory_submission', 'exam_attempt', p_attempt_id, jsonb_build_object('queued', v_queued));
  return jsonb_build_object('ok', true, 'queued', v_queued);
end;
$$;
revoke all on function public.admin_remark_withheld_submission(uuid) from public, anon;
grant execute on function public.admin_remark_withheld_submission(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Mark allocation review
-- ---------------------------------------------------------------------------

create function public.theory_question_allocation_state(p_question_id uuid, p_paper_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q public.questions%rowtype; v_nodes jsonb; v_member public.exam_paper_questions%rowtype; v_scheme jsonb; v_revision text;
  v_active jsonb; v_proposed jsonb; v_estimate jsonb; v_count integer; v_common numeric; v_answerable integer;
begin
  select * into v_q from public.questions where id = p_question_id and question_type = 'theory';
  if not found then return null; end if;
  v_nodes := public.theory_delivery_nodes(p_question_id);
  select * into v_member from public.exam_paper_questions where question_id = p_question_id and paper_id = p_paper_id;
  v_scheme := public.theory_assessment_scheme(jsonb_build_object('nodes', v_nodes), v_member.marks);
  v_revision := public.theory_auto_content_revision(v_q.question_text, v_q.version, v_nodes);
  select count(*), mode() within group (order by epq.marks) into v_count, v_common from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id and q.question_type = 'theory' where epq.paper_id = p_paper_id;
  select count(*) into v_answerable from jsonb_array_elements(v_nodes) n where (n ->> 'answerable')::boolean;
  select jsonb_build_object('id', id, 'source', source, 'basis', basis, 'maximum', maximum, 'targets', targets, 'rationale', rationale)
    into v_active from public.theory_mark_allocations where question_id = p_question_id and content_revision = v_revision and status = 'active';
  select jsonb_build_object('id', id, 'source', source, 'basis', basis, 'maximum', maximum, 'targets', targets, 'rationale', rationale)
    into v_proposed from public.theory_mark_allocations where question_id = p_question_id and content_revision = v_revision and status = 'proposed';
  if v_active is null and (v_scheme ->> 'mode' in ('unconfigured', 'conflict') or (v_scheme ->> 'mode' = 'whole' and v_answerable > 1)) then
    v_estimate := public.theory_build_allocation(p_question_id, v_nodes, v_member.marks, v_common,
      public.theory_format_marks(p_paper_id, null, coalesce(v_member.source_number, v_member.display_order), v_count));
  end if;
  return jsonb_build_object('questionId', p_question_id, 'revision', v_revision, 'number', coalesce(v_member.source_number, v_member.display_order),
    'text', left(v_q.question_text, 600), 'recordedMode', v_scheme ->> 'mode', 'recordedMaximum', v_member.marks,
    'state', case when v_scheme ->> 'mode' = 'parts' or (v_scheme ->> 'mode' = 'whole' and v_answerable <= 1) then 'recorded'
      when v_active ->> 'source' in ('staff', 'document', 'ai_suggested') then 'approved'
      when v_scheme ->> 'mode' = 'conflict' then 'conflict' when v_scheme ->> 'mode' = 'whole' then 'total_only' else 'missing' end,
    'nodes', (select jsonb_agg(jsonb_build_object('key', n ->> 'key', 'label', n ->> 'label', 'prompt', left(n ->> 'prompt', 400), 'marks', n -> 'marks') order by ord)
      from jsonb_array_elements(v_nodes) with ordinality e(n, ord) where (n ->> 'answerable')::boolean),
    'active', v_active, 'proposed', v_proposed, 'estimate', v_estimate);
end;
$$;
revoke all on function public.theory_question_allocation_state(uuid, uuid) from public, anon, authenticated;

create function public.admin_theory_paper_allocations(p_paper_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.admin_has_permission('content.view') then raise exception 'EXAM_PAPER_FORBIDDEN' using errcode = '42501'; end if;
  return (select jsonb_build_object('paperId', p.id, 'subject', s.name, 'examination', p.examination, 'year', p.year, 'session', p.session, 'paperType', p.paper_type,
      'questions', coalesce((select jsonb_agg(public.theory_question_allocation_state(epq.question_id, p.id) order by epq.display_order)
        from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id and q.question_type = 'theory' where epq.paper_id = p.id), '[]'::jsonb))
    from public.exam_papers p join public.subjects s on s.id = p.subject_id where p.id = p_paper_id);
end;
$$;
revoke all on function public.admin_theory_paper_allocations(uuid) from public, anon;
grant execute on function public.admin_theory_paper_allocations(uuid) to authenticated;

-- Every paper with theory questions, and how many still rely on an estimate.
create function public.admin_theory_allocation_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.admin_has_permission('content.view') then raise exception 'EXAM_PAPER_FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.subject, x.year desc nulls last) from (
    select p.id as "paperId", s.name as subject, p.year, p.session, p.status, p.title, count(*)::integer as questions,
      count(*) filter (where st.state ->> 'state' in ('missing', 'conflict'))::integer as "needsMarks",
      count(*) filter (where st.state ->> 'state' = 'total_only')::integer as "totalOnly",
      count(*) filter (where st.state -> 'proposed' <> 'null'::jsonb)::integer as proposed,
      count(*) filter (where st.state ->> 'state' = 'approved')::integer as approved
    from public.exam_papers p join public.subjects s on s.id = p.subject_id
    join public.exam_paper_questions epq on epq.paper_id = p.id join public.questions q on q.id = epq.question_id and q.question_type = 'theory'
    cross join lateral (select public.theory_question_allocation_state(q.id, p.id) as state) st
    where p.status <> 'archived' group by p.id, s.name) x), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_theory_allocation_overview() from public, anon;
grant execute on function public.admin_theory_allocation_overview() to authenticated;

-- Saves suggestions for review. Nothing changes for students until they are approved.
create function public.admin_propose_theory_allocations(p_items jsonb)
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := auth.uid(); v_item jsonb; v_count integer := 0; v_nodes jsonb; v_q public.questions%rowtype;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then raise exception 'EXAM_PAPER_FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 60 then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_q from public.questions where id = (v_item ->> 'questionId')::uuid and question_type = 'theory';
    if not found then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
    v_nodes := public.theory_delivery_nodes(v_q.id);
    if public.theory_auto_content_revision(v_q.question_text, v_q.version, v_nodes) is distinct from v_item ->> 'revision' then
      raise exception 'ALLOCATION_STALE' using errcode = 'P0001';
    end if;
    if not public.theory_allocation_valid(v_nodes, (v_item ->> 'maximum')::numeric, v_item -> 'targets') then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
    update public.theory_mark_allocations set status = 'rejected', updated_at = clock_timestamp()
      where question_id = v_q.id and content_revision = v_item ->> 'revision' and status = 'proposed';
    insert into public.theory_mark_allocations (question_id, content_revision, source, basis, status, maximum, targets, rationale, created_by)
    values (v_q.id, v_item ->> 'revision', 'ai_suggested', 'ai', 'proposed', (v_item ->> 'maximum')::numeric, v_item -> 'targets', left(nullif(btrim(v_item ->> 'rationale'), ''), 1000), v_uid);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.admin_propose_theory_allocations(jsonb) from public, anon;
grant execute on function public.admin_propose_theory_allocations(jsonb) to authenticated;

-- Approves allocations for future submissions. p_from_document is a staff statement that the marks are printed in the source paper.
create function public.admin_approve_theory_allocations(p_items jsonb, p_from_document boolean default false)
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := auth.uid(); v_item jsonb; v_count integer := 0; v_nodes jsonb; v_q public.questions%rowtype; v_prop public.theory_mark_allocations%rowtype; v_same boolean; v_new uuid;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then raise exception 'EXAM_PAPER_FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 60 then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_q from public.questions where id = (v_item ->> 'questionId')::uuid and question_type = 'theory' for update;
    if not found then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
    v_nodes := public.theory_delivery_nodes(v_q.id);
    if public.theory_auto_content_revision(v_q.question_text, v_q.version, v_nodes) is distinct from v_item ->> 'revision' then
      raise exception 'ALLOCATION_STALE' using errcode = 'P0001';
    end if;
    if not public.theory_allocation_valid(v_nodes, (v_item ->> 'maximum')::numeric, v_item -> 'targets') then raise exception 'ALLOCATION_INVALID' using errcode = '22023'; end if;
    select * into v_prop from public.theory_mark_allocations where question_id = v_q.id and content_revision = v_item ->> 'revision' and status = 'proposed' for update;
    v_same := found and v_prop.maximum = (v_item ->> 'maximum')::numeric and v_prop.targets = v_item -> 'targets';
    update public.theory_mark_allocations set status = case status when 'active' then 'superseded' else 'rejected' end, updated_at = clock_timestamp()
      where question_id = v_q.id and content_revision = v_item ->> 'revision' and status in ('active', 'proposed');
    insert into public.theory_mark_allocations (question_id, content_revision, source, basis, status, maximum, targets, rationale, created_by, approved_by, approved_at)
    values (v_q.id, v_item ->> 'revision', case when p_from_document then 'document' when coalesce(v_same, false) then 'ai_suggested' else 'staff' end,
      case when p_from_document then 'printed' when coalesce(v_same, false) then 'ai' else 'staff' end, 'active', (v_item ->> 'maximum')::numeric, v_item -> 'targets',
      case when v_same then v_prop.rationale end, coalesce(v_prop.created_by, v_uid), v_uid, clock_timestamp()) returning id into v_new;
    perform public.admin_write_audit(v_uid, 'approve_theory_mark_allocation', 'question', v_q.id,
      jsonb_build_object('allocationId', v_new, 'maximum', v_item -> 'maximum', 'fromDocument', p_from_document));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.admin_approve_theory_allocations(jsonb, boolean) from public, anon;
grant execute on function public.admin_approve_theory_allocations(jsonb, boolean) to authenticated;

-- The paper-level switch no longer decides anything: every theory paper is AI marked.
alter table public.exam_papers alter column ai_theory_marking set default true;
comment on column public.exam_papers.ai_theory_marking is
  'Kept for older application versions. Every theory answer is AI marked and publication no longer reads this column.';
