-- Automatic theory marking. Migrations 053–067 are unchanged.
--
-- An approved guide can mark one submitted typed answer. The submission is saved
-- first. A job row is the queue. Nothing in this file calls a provider.
--
-- One job belongs to one attempt_question (one student's submitted answer) and one
-- frozen guide revision. It is not a cap on how many students may sit the shared
-- question. The older six-run cap counts theory_ai_marking_runs for one
-- attempt_question_id. This table does not use that cap.
--
-- Each provider attempt is its own operation row. Dispatch, completion and a
-- recovered result must name that operation. Authorising another attempt does not
-- delete the earlier operation, and a timeout does not return a dispatched
-- operation to the queue. The suggestion function replaced at the end of this
-- file no longer abandons a pending run because three minutes have passed.
--
-- This file does not charge a student tutor allowance and does not record an academic rank.

create table public.theory_auto_guides (
  question_id uuid primary key references public.questions (id) on delete cascade,
  enabled boolean not null default false,
  answer_kind text not null check (answer_kind in ('typed', 'diagram', 'handwriting', 'attachment')),
  maximum numeric(8, 2) not null check (maximum > 0),
  criteria jsonb not null check (jsonb_typeof(criteria) = 'array'),
  partial_credit_rules text not null check (char_length(btrim(partial_credit_rules)) between 1 and 2000),
  units text check (units is null or char_length(btrim(units)) between 1 and 80),
  rounding_rule text check (rounding_rule is null or char_length(btrim(rounding_rule)) between 1 and 200),
  question_version integer not null check (question_version >= 1),
  question_revision text not null check (question_revision ~ '^[a-f0-9]{64}$'),
  content_revision text not null check (content_revision ~ '^[a-f0-9]{64}$'),
  approved_revision text check (approved_revision is null or approved_revision ~ '^[a-f0-9]{64}$'),
  approved_by uuid references public.profiles (id) on delete restrict,
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  check (
    (enabled = false and approved_revision is null and approved_by is null and approved_at is null)
    or (enabled = true and answer_kind = 'typed' and approved_revision = content_revision and approved_by is not null and approved_at is not null)
  )
);

comment on table public.theory_auto_guides is
  'Per-question automatic marking setup. Enabled only with an approved typed guide whose revision still matches its content.';

create table public.theory_auto_jobs (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  attempt_question_id uuid not null references public.attempt_questions (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  guide_revision text not null check (guide_revision ~ '^[a-f0-9]{64}$' or guide_revision = 'none'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  status text not null check (status in (
    'queued', 'leased', 'dispatched', 'successful', 'confirmed_failure', 'unknown', 'needs_review', 'resolved_manual', 'superseded'
  )),
  review_reason text check (review_reason is null or review_reason ~ '^[a-z0-9_]{1,80}$'),
  dispatched_at timestamptz,
  lease_owner text check (lease_owner is null or char_length(lease_owner) between 1 and 80),
  lease_until timestamptz,
  provider text,
  model text,
  result jsonb check (result is null or jsonb_typeof(result) = 'object'),
  prior_outcomes jsonb not null default '[]'::jsonb check (jsonb_typeof(prior_outcomes) = 'array'),
  student_feedback text check (student_feedback is null or char_length(student_feedback) between 1 and 1000),
  awarded_total numeric(8, 2),
  maximum_total numeric(8, 2),
  manual_by uuid references public.profiles (id) on delete set null,
  manual_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (attempt_question_id, guide_revision),
  check (dispatched_at is null or status is distinct from 'queued'),
  check ((manual_at is null) = (status is distinct from 'resolved_manual')),
  check (status is distinct from 'successful' or (result is not null and awarded_total is not null and maximum_total is not null and awarded_total >= 0 and awarded_total <= maximum_total))
);

comment on table public.theory_auto_jobs is
  'One automatic marking operation for one submitted answer and one frozen guide revision. Dispatch is recorded before any provider call. An unknown dispatch is not queued again.';

create index theory_auto_jobs_queue_idx
  on public.theory_auto_jobs (created_at, id)
  where status = 'queued' and dispatched_at is null;
create index theory_auto_jobs_attempt_idx on public.theory_auto_jobs (attempt_id);

create table public.theory_auto_operations (
  id uuid primary key,
  job_id uuid not null references public.theory_auto_jobs (id) on delete cascade,
  attempt_question_id uuid not null references public.attempt_questions (id) on delete cascade,
  guide_revision text not null check (guide_revision ~ '^[a-f0-9]{64}$' or guide_revision = 'none'),
  status text not null check (status in ('reserved', 'dispatched', 'successful', 'confirmed_failure', 'unknown', 'needs_review')),
  provider text,
  model text,
  dispatched_at timestamptz,
  completed_at timestamptz,
  uncertainty jsonb check (uncertainty is null or jsonb_typeof(uncertainty) = 'object'),
  outcome jsonb check (outcome is null or jsonb_typeof(outcome) = 'object'),
  usage jsonb check (usage is null or jsonb_typeof(usage) = 'object'),
  late_result jsonb check (late_result is null or jsonb_typeof(late_result) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.theory_auto_operations is
  'Immutable provider attempt. Redispatch inserts a new row and leaves the earlier dispatch, usage and uncertainty in place.';

create index theory_auto_operations_dispatched_idx
  on public.theory_auto_operations (dispatched_at)
  where dispatched_at is not null;
create index theory_auto_operations_job_idx on public.theory_auto_operations (job_id, created_at);

create table public.theory_auto_settings (
  id boolean primary key default true check (id),
  daily_cap integer check (daily_cap is null or (daily_cap >= 0 and daily_cap <= 10000)),
  updated_at timestamptz not null default now()
);

insert into public.theory_auto_settings (id, daily_cap) values (true, null);

alter table public.theory_auto_guides enable row level security;
alter table public.theory_auto_jobs enable row level security;
alter table public.theory_auto_operations enable row level security;
alter table public.theory_auto_settings enable row level security;
revoke all on table public.theory_auto_guides from public, anon, authenticated, service_role;
revoke all on table public.theory_auto_jobs from public, anon, authenticated, service_role;
revoke all on table public.theory_auto_operations from public, anon, authenticated, service_role;
revoke all on table public.theory_auto_settings from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Guide validation
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_criteria_problems(p_maximum numeric, p_criteria jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_id text;
  v_part text;
  v_marks numeric;
  v_sum numeric := 0;
  v_ids text[] := '{}';
  v_problems text[] := '{}';
  v_alt jsonb;
begin
  if p_maximum is null or p_maximum <= 0 then
    v_problems := v_problems || 'maximum';
  end if;
  if jsonb_typeof(p_criteria) is distinct from 'array' or jsonb_array_length(p_criteria) < 1 then
    return v_problems || 'criteria_required';
  end if;
  for v_item in select value from jsonb_array_elements(p_criteria) loop
    v_id := v_item ->> 'id';
    v_part := coalesce(v_item ->> 'partKey', '');
    if v_id is null or v_id !~ '^[a-z0-9][a-z0-9_-]{0,40}$' then
      v_problems := v_problems || 'criterion_id';
    elsif v_id = any (v_ids) then
      v_problems := v_problems || 'duplicate_criterion';
    else
      v_ids := v_ids || v_id;
    end if;
    if v_part <> '' and v_part !~ '^[a-z0-9][a-z0-9/_-]{0,79}$' then
      v_problems := v_problems || 'part_key';
    end if;
    if coalesce(char_length(btrim(v_item ->> 'text')), 0) < 1 then
      v_problems := v_problems || 'criterion_text';
    end if;
    if jsonb_typeof(v_item -> 'marks') is distinct from 'number' then
      v_problems := v_problems || 'criterion_marks';
    else
      v_marks := (v_item ->> 'marks')::numeric;
      if v_marks is null or v_marks <= 0 or v_marks <> round(v_marks, 2) then
        v_problems := v_problems || 'criterion_marks';
      else
        v_sum := v_sum + v_marks;
      end if;
    end if;
    if v_item ? 'alternatives' then
      if jsonb_typeof(v_item -> 'alternatives') is distinct from 'array' then
        v_problems := v_problems || 'alternatives';
      else
        for v_alt in select value from jsonb_array_elements(v_item -> 'alternatives') loop
          if jsonb_typeof(v_alt) is distinct from 'string' or char_length(btrim(v_alt #>> '{}')) < 1 then
            v_problems := v_problems || 'alternatives';
          end if;
        end loop;
      end if;
    end if;
  end loop;
  if p_maximum is not null and v_sum is distinct from p_maximum then
    v_problems := v_problems || 'allocation_mismatch';
  end if;
  return v_problems;
end;
$$;

revoke all on function public.theory_auto_criteria_problems(numeric, jsonb) from public, anon, authenticated;

create or replace function public.theory_auto_content_revision(p_text text, p_version integer, p_nodes jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'nodes', coalesce(p_nodes, '[]'::jsonb),
    'questionText', coalesce(p_text, ''),
    'questionType', 'theory',
    'version', p_version
  )::text, 'UTF8')), 'hex');
$$;

revoke all on function public.theory_auto_content_revision(text, integer, jsonb) from public, anon, authenticated;

-- Rejects unknown criteria, bad numbers and totals that disagree with the frozen guide.
-- The returned totals are computed here. Supplied totals are accepted only when equal.
create or replace function public.theory_auto_checked_result(p_guide jsonb, p_result jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_criterion jsonb;
  v_id text;
  v_part text;
  v_awarded numeric;
  v_limit numeric;
  v_sum numeric := 0;
  v_maximum numeric;
  v_ids text[] := '{}';
  v_nodes jsonb := '{}'::jsonb;
  v_key text;
  v_node numeric;
  v_seen text[] := '{}';
  v_feedback text;
begin
  if jsonb_typeof(p_guide) is distinct from 'object' or jsonb_typeof(p_guide -> 'criteria') is distinct from 'array' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_result) is distinct from 'object' or jsonb_typeof(p_result -> 'criteria') is distinct from 'array' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  v_maximum := (p_guide ->> 'maximum')::numeric;
  if v_maximum is null or v_maximum <= 0 or v_maximum <> round(v_maximum, 2) then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  for v_item in select value from jsonb_array_elements(p_result -> 'criteria') loop
    v_id := v_item ->> 'id';
    select item into v_criterion
    from jsonb_array_elements(p_guide -> 'criteria') item
    where item ->> 'id' = v_id;
    if v_criterion is null or v_id = any (v_ids) or jsonb_typeof(v_item -> 'awarded') is distinct from 'number' then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    v_awarded := (v_item ->> 'awarded')::numeric;
    v_limit := (v_criterion ->> 'marks')::numeric;
    if v_awarded is null or v_awarded <> round(v_awarded, 2) or v_awarded < 0 or v_awarded > v_limit then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    v_ids := v_ids || v_id;
    v_part := coalesce(v_criterion ->> 'partKey', '');
    v_nodes := jsonb_set(v_nodes, array[v_part], to_jsonb(coalesce((v_nodes ->> v_part)::numeric, 0) + v_awarded), true);
    v_sum := v_sum + v_awarded;
  end loop;
  if (select count(*) from jsonb_array_elements(p_guide -> 'criteria')) is distinct from coalesce(array_length(v_ids, 1), 0) then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if p_result ? 'nodeMarks' then
    if jsonb_typeof(p_result -> 'nodeMarks') is distinct from 'object' then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    for v_key, v_item in select key, value from jsonb_each(p_result -> 'nodeMarks') loop
      if jsonb_typeof(v_item) is distinct from 'number' or not (v_nodes ? v_key) then
        raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
      end if;
      v_node := (v_item #>> '{}')::numeric;
      if v_node is distinct from (v_nodes ->> v_key)::numeric then
        raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
      end if;
      v_seen := v_seen || v_key;
    end loop;
    if coalesce(array_length(v_seen, 1), 0) is distinct from (select count(*) from jsonb_object_keys(v_nodes)) then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
  end if;
  if p_result ? 'awardedTotal' and (
    jsonb_typeof(p_result -> 'awardedTotal') is distinct from 'number'
    or (p_result ->> 'awardedTotal')::numeric is distinct from v_sum
  ) then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if p_result ? 'maximumTotal' and (
    jsonb_typeof(p_result -> 'maximumTotal') is distinct from 'number'
    or (p_result ->> 'maximumTotal')::numeric is distinct from v_maximum
  ) then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if v_sum < 0 or v_sum > v_maximum then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  v_feedback := nullif(p_result ->> 'feedback', '');
  if v_feedback is not null and char_length(v_feedback) > 1000 then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'criteria', (
      select coalesce(jsonb_agg(jsonb_build_object('id', item ->> 'id', 'awarded', (
        select (award ->> 'awarded')::numeric
        from jsonb_array_elements(p_result -> 'criteria') award
        where award ->> 'id' = item ->> 'id'
      )) order by ord), '[]'::jsonb)
      from jsonb_array_elements(p_guide -> 'criteria') with ordinality as e(item, ord)
    ),
    'nodeMarks', v_nodes,
    'awardedTotal', v_sum,
    'maximumTotal', v_maximum,
    'feedback', v_feedback
  );
end;
$$;

revoke all on function public.theory_auto_checked_result(jsonb, jsonb) from public, anon, authenticated, service_role;

create or replace function public.admin_approve_theory_auto_guide(
  p_question_id uuid,
  p_answer_kind text,
  p_maximum numeric,
  p_criteria jsonb,
  p_partial_credit_rules text,
  p_units text,
  p_rounding_rule text,
  p_expected_question_revision text,
  p_expected_guide_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_question public.questions%rowtype;
  v_nodes jsonb;
  v_scheme jsonb;
  v_problems text[];
  v_body jsonb;
  v_revision text;
  v_question_revision text;
  v_existing public.theory_auto_guides%rowtype;
  v_part record;
  v_part_sum numeric;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_answer_kind is distinct from 'typed' then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001';
  end if;
  select * into v_question from public.questions where id = p_question_id for update;
  if not found or v_question.question_type is distinct from 'theory' then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001';
  end if;
  if coalesce(char_length(btrim(p_partial_credit_rules)), 0) not between 1 and 2000 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'partial_credit_rules';
  end if;
  v_problems := public.theory_auto_criteria_problems(p_maximum, p_criteria);
  if coalesce(array_length(v_problems, 1), 0) > 0 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = array_to_string(v_problems, ',');
  end if;
  v_nodes := public.theory_delivery_nodes(p_question_id);
  v_scheme := public.theory_assessment_scheme(jsonb_build_object('nodes', v_nodes), p_maximum);
  if (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'allocation_mismatch';
  end if;
  if exists (
    select 1 from public.exam_paper_questions membership
    where membership.question_id = p_question_id
      and membership.marks is not null
      and membership.marks is distinct from (v_scheme ->> 'maximum')::numeric
  ) or (
    (v_scheme ->> 'mode') = 'whole'
    and not exists (
      select 1 from public.exam_paper_questions membership
      where membership.question_id = p_question_id and membership.marks = p_maximum
    )
  ) then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'allocation_mismatch';
  end if;
  for v_part in
    select target ->> 'key' as key, (target ->> 'maximum')::numeric as maximum
    from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
  loop
    select coalesce(sum((item ->> 'marks')::numeric), 0) into v_part_sum
    from jsonb_array_elements(p_criteria) item
    where coalesce(item ->> 'partKey', '') = v_part.key;
    if v_part_sum is distinct from v_part.maximum then
      raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'allocation_mismatch';
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_criteria) item
    where coalesce(item ->> 'partKey', '') not in (
      select target ->> 'key' from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
    )
  ) then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'allocation_mismatch';
  end if;
  v_question_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version, v_nodes);
  if p_expected_question_revision is distinct from v_question_revision then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'question';
  end if;
  select * into v_existing from public.theory_auto_guides where question_id = p_question_id for update;
  if v_existing.question_id is null then
    if p_expected_guide_revision is not null then
      raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'guide';
    end if;
  elsif p_expected_guide_revision is distinct from v_existing.content_revision then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'guide';
  end if;
  v_body := jsonb_strip_nulls(jsonb_build_object(
    'answerKind', 'typed',
    'maximum', p_maximum,
    'criteria', p_criteria,
    'partialCreditRules', btrim(p_partial_credit_rules),
    'units', nullif(btrim(coalesce(p_units, '')), ''),
    'roundingRule', nullif(btrim(coalesce(p_rounding_rule, '')), '')
  ));
  v_revision := encode(pg_catalog.sha256(pg_catalog.convert_to(v_body::text, 'UTF8')), 'hex');
  if v_existing.question_id is null then
  insert into public.theory_auto_guides (
    question_id, enabled, answer_kind, maximum, criteria, partial_credit_rules, units, rounding_rule,
    question_version, question_revision, content_revision, approved_revision, approved_by, approved_at, updated_at
  ) values (
    p_question_id, true, 'typed', p_maximum, p_criteria, btrim(p_partial_credit_rules),
    nullif(btrim(coalesce(p_units, '')), ''), nullif(btrim(coalesce(p_rounding_rule, '')), ''),
    v_question.version, v_question_revision, v_revision, v_revision, v_uid, v_now, v_now
  );
  else
  update public.theory_auto_guides
  set enabled = true,
      answer_kind = 'typed',
      maximum = p_maximum,
      criteria = p_criteria,
      partial_credit_rules = btrim(p_partial_credit_rules),
      units = nullif(btrim(coalesce(p_units, '')), ''),
      rounding_rule = nullif(btrim(coalesce(p_rounding_rule, '')), ''),
      question_version = v_question.version,
      question_revision = v_question_revision,
      content_revision = v_revision,
      approved_revision = v_revision,
      approved_by = v_uid,
      approved_at = v_now,
      updated_at = v_now
  where question_id = p_question_id
    and content_revision = p_expected_guide_revision;
  if not found then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'guide';
  end if;
  end if;
  perform public.admin_write_audit(v_uid, 'approve_theory_auto_guide', 'question', p_question_id, jsonb_build_object('revision', v_revision, 'questionRevision', v_question_revision, 'maximum', p_maximum));
  return jsonb_build_object('revision', v_revision, 'questionRevision', v_question_revision, 'maximum', p_maximum);
end;
$$;

revoke all on function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) from public, anon;
grant execute on function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) to authenticated;
alter function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Enqueue when a theory submission is saved. No provider call.
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_enqueue_attempt(p_attempt_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_row record;
  v_guide public.theory_auto_guides%rowtype;
  v_scheme jsonb;
  v_reason text;
  v_snapshot jsonb;
  v_revision text;
  v_live_revision text;
  v_snapshot_revision text;
  v_question public.questions%rowtype;
  v_operation uuid;
  v_job_id uuid;
  v_count integer := 0;
  v_part record;
  v_part_sum numeric;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    return 0;
  end if;
  if v_attempt.status not in ('submitted', 'auto_submitted') then
    return 0;
  end if;

  for v_row in
    select aq.id, aq.question_id, aq.question_snapshot, aq.maximum_marks, aa.theory_responses
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_reason := null;
    v_guide := null;
    select * into v_guide from public.theory_auto_guides g
    where g.question_id = v_row.question_id and g.enabled = true and g.approved_revision = g.content_revision and g.answer_kind = 'typed';
    select * into v_question from public.questions where id = v_row.question_id;
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    v_live_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version, public.theory_delivery_nodes(v_row.question_id));
    v_snapshot_revision := public.theory_auto_content_revision(
      v_row.question_snapshot ->> 'questionText',
      nullif(v_row.question_snapshot ->> 'version', '')::integer,
      v_row.question_snapshot -> 'nodes'
    );
    if v_guide.question_id is null then
      v_reason := 'missing_or_unapproved_guide';
      v_revision := 'none';
    elsif v_guide.question_revision is distinct from v_live_revision
       or v_guide.question_revision is distinct from v_snapshot_revision then
      v_reason := 'question_changed';
      v_revision := v_guide.content_revision;
    elsif (v_scheme ->> 'mode') in ('unconfigured', 'conflict') or (v_scheme ->> 'maximum')::numeric is distinct from v_guide.maximum then
      v_reason := 'allocation_mismatch';
      v_revision := v_guide.content_revision;
    elsif exists (
      select 1 from jsonb_each(coalesce(v_row.theory_responses, '{}'::jsonb)) entry
      where jsonb_typeof(entry.value) = 'object'
        and (entry.value ? 'attachment' or entry.value ? 'diagram' or entry.value ? 'handwriting')
    ) then
      v_reason := 'unsupported_answer';
      v_revision := v_guide.content_revision;
    else
      for v_part in
        select target ->> 'key' as key, (target ->> 'maximum')::numeric as maximum
        from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
      loop
        select coalesce(sum((item ->> 'marks')::numeric), 0) into v_part_sum
        from jsonb_array_elements(v_guide.criteria) item
        where coalesce(item ->> 'partKey', '') = v_part.key;
        if v_part_sum is distinct from v_part.maximum then
          v_reason := 'allocation_mismatch';
        end if;
      end loop;
      if exists (
        select 1 from jsonb_array_elements(v_guide.criteria) item
        where coalesce(item ->> 'partKey', '') not in (
          select target ->> 'key' from jsonb_array_elements(coalesce(v_scheme -> 'targets', '[]'::jsonb)) target
        )
      ) then
        v_reason := 'allocation_mismatch';
      end if;
      v_revision := v_guide.content_revision;
    end if;

    v_snapshot := jsonb_build_object(
      'questionSnapshot', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'scheme', v_scheme,
      'guide', case when v_guide.question_id is null then null else jsonb_build_object(
        'revision', v_guide.content_revision,
        'maximum', v_guide.maximum,
        'criteria', v_guide.criteria,
        'partialCreditRules', v_guide.partial_credit_rules,
        'units', v_guide.units,
        'roundingRule', v_guide.rounding_rule,
        'approvedBy', v_guide.approved_by
      ) end
    );
    v_operation := gen_random_uuid();
    v_job_id := null;
    insert into public.theory_auto_jobs (
      operation_id, attempt_id, attempt_question_id, question_id, guide_revision, snapshot, status, review_reason
    ) values (
      v_operation, p_attempt_id, v_row.id, v_row.question_id, v_revision, v_snapshot,
      case when v_reason is null then 'queued' else 'needs_review' end,
      v_reason
    )
    on conflict (attempt_question_id, guide_revision) do nothing
    returning id into v_job_id;
    if v_job_id is not null then
      insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
      values (
        v_operation, v_job_id, v_row.id, v_revision,
        case when v_reason is null then 'reserved' else 'needs_review' end
      );
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.theory_auto_enqueue_attempt(uuid) from public, anon, authenticated;

create or replace function public.theory_auto_enqueue_on_submit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('submitted', 'auto_submitted')
     and old.status is distinct from new.status
     and coalesce(new.practice_setup ->> 'questionType', '') = 'theory' then
    perform public.theory_auto_enqueue_attempt(new.id);
  end if;
  return new;
end;
$$;

revoke all on function public.theory_auto_enqueue_on_submit() from public, anon, authenticated;

create trigger theory_auto_enqueue_on_submit
  after update of status on public.exam_attempts
  for each row execute function public.theory_auto_enqueue_on_submit();

-- ---------------------------------------------------------------------------
-- Worker lease, dispatch, completion. Service role only.
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_recover_leases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with expired as (
    select id, dispatched_at
    from public.theory_auto_jobs
    where status in ('leased', 'dispatched')
      and lease_until is not null
      and lease_until < clock_timestamp()
    order by id
    for update
  ),
  updated as (
    update public.theory_auto_jobs job
    set status = case when job.dispatched_at is null then 'queued' else 'unknown' end,
        review_reason = case when job.dispatched_at is null then job.review_reason else coalesce(job.review_reason, 'lease_expired_after_dispatch') end,
        lease_owner = null,
        lease_until = null,
        updated_at = clock_timestamp()
    from expired
    where job.id = expired.id
    returning job.id, job.operation_id, expired.dispatched_at
  ),
  marked as (
    update public.theory_auto_operations op
    set status = 'unknown',
        completed_at = clock_timestamp(),
        uncertainty = coalesce(op.uncertainty, jsonb_build_object('reason', 'lease_expired_after_dispatch', 'at', clock_timestamp()))
    from updated
    where op.id = updated.operation_id
      and updated.dispatched_at is not null
    returning op.id
  )
  select count(*)::integer into v_count from updated;
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.theory_auto_recover_leases() from public, anon, authenticated;
grant execute on function public.theory_auto_recover_leases() to service_role;
alter function public.theory_auto_recover_leases() set lock_timeout = '5s';

create or replace function public.theory_auto_claim_jobs(p_worker text, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 40);
  v_rows jsonb;
begin
  if p_worker is null or char_length(btrim(p_worker)) not between 1 and 80 then
    raise exception 'AUTO_MARK_WORKER' using errcode = 'P0001';
  end if;
  perform public.theory_auto_recover_leases();
  with picked as (
    select id
    from public.theory_auto_jobs
    where status = 'queued' and dispatched_at is null
    order by created_at, id
    for update skip locked
    limit v_limit
  ),
  claimed as (
    update public.theory_auto_jobs job
    set status = 'leased',
        lease_owner = btrim(p_worker),
        lease_until = clock_timestamp() + interval '2 minutes',
        updated_at = clock_timestamp()
    from picked
    where job.id = picked.id
    returning job.id, job.operation_id, job.attempt_id, job.attempt_question_id, job.snapshot
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'operationId', operation_id,
    'attemptId', attempt_id,
    'attemptQuestionId', attempt_question_id,
    'snapshot', snapshot
  )), '[]'::jsonb) into v_rows from claimed;
  return v_rows;
end;
$$;

revoke all on function public.theory_auto_claim_jobs(text, integer) from public, anon, authenticated;
grant execute on function public.theory_auto_claim_jobs(text, integer) to service_role;
alter function public.theory_auto_claim_jobs(text, integer) set lock_timeout = '5s';

create or replace function public.theory_auto_set_runtime(p_daily_cap integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_daily_cap is not null and (p_daily_cap < 0 or p_daily_cap > 10000) then
    raise exception 'AUTO_MARK_CAP_INVALID' using errcode = 'P0001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('theory-auto-dispatch', 0));
  update public.theory_auto_settings
  set daily_cap = p_daily_cap, updated_at = clock_timestamp()
  where id = true;
end;
$$;

revoke all on function public.theory_auto_set_runtime(integer) from public, anon, authenticated;
grant execute on function public.theory_auto_set_runtime(integer) to service_role;
alter function public.theory_auto_set_runtime(integer) set lock_timeout = '5s';

create or replace function public.theory_auto_release_lease(p_job_id uuid, p_operation_id uuid, p_worker text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.theory_auto_jobs%rowtype;
begin
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.operation_id is distinct from p_operation_id then
    return jsonb_build_object('ok', false, 'code', 'operation_mismatch');
  end if;
  if v_job.dispatched_at is not null or v_job.status is distinct from 'leased' or v_job.lease_owner is distinct from p_worker then
    return jsonb_build_object('ok', false, 'code', 'not_leased');
  end if;
  update public.theory_auto_jobs
  set status = 'queued', lease_owner = null, lease_until = null, updated_at = clock_timestamp()
  where id = p_job_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.theory_auto_release_lease(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.theory_auto_release_lease(uuid, uuid, text) to service_role;
alter function public.theory_auto_release_lease(uuid, uuid, text) set lock_timeout = '5s';

create or replace function public.theory_auto_mark_dispatched(
  p_job_id uuid,
  p_operation_id uuid,
  p_worker text,
  p_provider text,
  p_model text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
      provider = p_provider,
      model = p_model,
      lease_until = v_now + interval '2 minutes',
      updated_at = v_now
  where id = p_job_id;
  return jsonb_build_object('ok', true, 'operationId', v_job.operation_id);
end;
$$;

revoke all on function public.theory_auto_mark_dispatched(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.theory_auto_mark_dispatched(uuid, uuid, text, text, text) to service_role;
alter function public.theory_auto_mark_dispatched(uuid, uuid, text, text, text) set lock_timeout = '5s';

create or replace function public.theory_auto_apply_success(p_job public.theory_auto_jobs, p_result jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mark record;
  v_approver uuid;
  v_now timestamptz := clock_timestamp();
  v_awarded numeric := 0;
  v_maximum numeric := 0;
  v_ready boolean;
  v_percentage numeric;
begin
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_job.attempt_id and ta.status = 'marked'
  ) then
    raise exception 'AUTO_RESULT_CONFLICT' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.theory_assessment_marks m
    where m.attempt_question_id = p_job.attempt_question_id and m.updated_by is not null
  ) then
    raise exception 'AUTO_RESULT_CONFLICT' using errcode = 'P0001';
  end if;

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_job.attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  for v_mark in
    select key, value::numeric as awarded
    from jsonb_each_text(coalesce(p_result -> 'nodeMarks', '{}'::jsonb))
  loop
    insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
    values (p_job.attempt_question_id, v_mark.key, v_mark.awarded, null, v_now)
    on conflict (attempt_question_id, node_key) do update
    set marks_awarded = excluded.marks_awarded, updated_at = excluded.updated_at
    where theory_assessment_marks.updated_by is null;
  end loop;

  if p_result ->> 'feedback' is not null then
    insert into public.theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
    values (p_job.attempt_question_id, p_job.attempt_id, p_result ->> 'feedback', null, v_now)
    on conflict (attempt_question_id) do update
    set comment = excluded.comment, updated_at = excluded.updated_at
    where theory_assessment_questions.updated_by is null;
  end if;

  select not exists (
    select 1
    from public.attempt_questions aq
    left join public.theory_auto_jobs job
      on job.attempt_question_id = aq.id
     and job.status in ('successful', 'resolved_manual')
    where aq.attempt_id = p_job.attempt_id
      and aq.selected_for_submission
      and job.id is null
      and aq.id is distinct from p_job.attempt_question_id
  ) into v_ready;

  if not v_ready then
    return;
  end if;

  for v_mark in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_job.attempt_id and aq.selected_for_submission
  loop
    v_maximum := v_maximum + (public.theory_assessment_scheme(v_mark.question_snapshot, v_mark.maximum_marks) ->> 'maximum')::numeric;
    v_awarded := v_awarded + coalesce((
      select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_mark.id
    ), 0);
  end loop;
  if v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    return;
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);
  v_approver := nullif(p_job.snapshot #>> '{guide,approvedBy}', '')::uuid;
  if v_approver is null then
    return;
  end if;
  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_approver,
      assessed_at = v_now,
      revision = revision + 1,
      updated_at = v_now
  where attempt_id = p_job.attempt_id and status = 'in_progress';
  perform public.admin_write_audit(
    v_approver,
    'auto_release_theory_assessment',
    'exam_attempt',
    p_job.attempt_id,
    jsonb_build_object('awardedTotal', v_awarded, 'maximumTotal', v_maximum, 'percentage', v_percentage, 'origin', 'automatic')
  );
end;
$$;

revoke all on function public.theory_auto_apply_success(public.theory_auto_jobs, jsonb) from public, anon, authenticated, service_role;

create or replace function public.theory_auto_complete_job(p_job_id uuid, p_operation_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt_id uuid;
  v_job public.theory_auto_jobs%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_kind text := p_outcome ->> 'kind';
  v_reason text := nullif(p_outcome ->> 'reason', '');
  v_result jsonb;
  v_human boolean;
  v_now timestamptz := clock_timestamp();
begin
  select attempt_id into v_attempt_id from public.theory_auto_jobs where id = p_job_id;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Same order as manual marking: attempt, assessment, then the job.
  perform public.theory_assessment_attempt(v_attempt_id, true);
  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (v_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;
  select * into v_assessment from public.theory_assessments where attempt_id = v_attempt_id for update;
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if v_job.operation_id is distinct from p_operation_id then
    update public.theory_auto_operations
    set late_result = p_outcome
    where id = p_operation_id and job_id = p_job_id;
    return jsonb_build_object('ok', false, 'code', 'operation_mismatch');
  end if;

  if v_job.status = 'successful' and v_kind is distinct from 'successful' then
    return jsonb_build_object('ok', false, 'code', 'already_successful');
  end if;

  select exists (
    select 1 from public.theory_assessment_marks m
    where m.attempt_question_id = v_job.attempt_question_id and m.updated_by is not null
  ) into v_human;
  if v_human or v_job.status = 'resolved_manual' then
    if v_job.status not in ('successful', 'superseded') then
      update public.theory_auto_operations
      set status = 'needs_review',
          completed_at = v_now,
          outcome = p_outcome
      where id = p_operation_id;
      update public.theory_auto_jobs
      set status = 'needs_review',
          review_reason = 'manual_intervention',
          lease_owner = null,
          lease_until = null,
          updated_at = v_now
      where id = p_job_id;
    end if;
    return jsonb_build_object('ok', true, 'status', 'needs_review', 'code', 'manual_decision');
  end if;

  if v_kind = 'successful' then
    v_result := public.theory_auto_checked_result(v_job.snapshot -> 'guide', p_outcome -> 'result');
    if v_job.status = 'successful' and v_job.result = v_result then
      return jsonb_build_object('ok', true, 'idempotent', true);
    end if;
    if v_job.status = 'successful' or v_assessment.status = 'marked' then
      raise exception 'AUTO_RESULT_CONFLICT' using errcode = 'P0001';
    end if;
  end if;

  if v_job.status in ('resolved_manual', 'superseded') or v_assessment.status = 'marked' then
    return jsonb_build_object('ok', false, 'code', 'manual_decision');
  end if;
  if v_job.status in ('confirmed_failure', 'needs_review') then
    if v_kind in ('confirmed_failure', 'needs_review')
       and v_job.status = v_kind
       and v_job.review_reason is not distinct from v_reason then
      return jsonb_build_object('ok', true, 'idempotent', true);
    end if;
    raise exception 'AUTO_RESULT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_kind = 'unknown' then
    if v_job.dispatched_at is null then
      raise exception 'AUTO_MARK_NOT_DISPATCHED' using errcode = 'P0001';
    end if;
    update public.theory_auto_operations
    set status = 'unknown',
        completed_at = v_now,
        uncertainty = coalesce(uncertainty, jsonb_build_object('reason', coalesce(v_reason, 'provider_timeout'), 'at', v_now))
    where id = p_operation_id;
    update public.theory_auto_jobs
    set status = 'unknown', review_reason = coalesce(v_reason, 'provider_timeout'), lease_owner = null, lease_until = null, updated_at = v_now
    where id = p_job_id;
    return jsonb_build_object('ok', true, 'status', 'unknown');
  end if;
  if v_job.status = 'unknown' and v_kind is distinct from 'successful' then
    raise exception 'AUTO_RESULT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_kind = 'confirmed_failure' or v_kind = 'needs_review' then
    update public.theory_auto_operations
    set status = case when v_kind = 'confirmed_failure' then 'confirmed_failure' else 'needs_review' end,
        completed_at = v_now,
        outcome = jsonb_build_object('reason', coalesce(v_reason, 'invalid_output'))
    where id = p_operation_id;
    update public.theory_auto_jobs
    set status = case when v_kind = 'confirmed_failure' then 'confirmed_failure' else 'needs_review' end,
        review_reason = coalesce(v_reason, 'invalid_output'),
        lease_owner = null,
        lease_until = null,
        updated_at = v_now
    where id = p_job_id;
    return jsonb_build_object('ok', true, 'status', case when v_kind = 'confirmed_failure' then 'confirmed_failure' else 'needs_review' end);
  end if;
  if v_kind is distinct from 'successful' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if v_job.dispatched_at is null and coalesce(p_outcome ->> 'providerCalled', 'true') = 'true' then
    raise exception 'AUTO_MARK_NOT_DISPATCHED' using errcode = 'P0001';
  end if;
  if v_job.status not in ('dispatched', 'unknown', 'leased') then
    raise exception 'AUTO_MARK_NOT_DISPATCHED' using errcode = 'P0001';
  end if;
  perform public.theory_auto_apply_success(v_job, v_result);
  update public.theory_auto_operations
  set status = 'successful',
      completed_at = v_now,
      outcome = v_result,
      usage = case when jsonb_typeof(p_outcome -> 'usage') = 'object' then p_outcome -> 'usage' else usage end
  where id = p_operation_id;
  update public.theory_auto_jobs
  set status = 'successful',
      result = v_result,
      student_feedback = nullif(v_result ->> 'feedback', ''),
      awarded_total = (v_result ->> 'awardedTotal')::numeric,
      maximum_total = (v_result ->> 'maximumTotal')::numeric,
      review_reason = null,
      lease_owner = null,
      lease_until = null,
      updated_at = v_now
  where id = p_job_id;
  return jsonb_build_object('ok', true, 'status', 'successful');
end;
$$;

revoke all on function public.theory_auto_complete_job(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.theory_auto_complete_job(uuid, uuid, jsonb) to service_role;
alter function public.theory_auto_complete_job(uuid, uuid, jsonb) set lock_timeout = '5s';

-- A partial draft does not release the question. Explicit finalisation does.

create or replace function public.theory_auto_close_on_finalise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'marked' and old.status is distinct from 'marked' then
    update public.theory_auto_jobs
    set status = 'superseded', lease_owner = null, lease_until = null, updated_at = clock_timestamp()
    where attempt_id = new.attempt_id
      and status in ('queued', 'leased', 'dispatched', 'unknown', 'needs_review', 'confirmed_failure');
  end if;
  return new;
end;
$$;

revoke all on function public.theory_auto_close_on_finalise() from public, anon, authenticated;

create trigger theory_auto_close_on_finalise
  after update of status on public.theory_assessments
  for each row execute function public.theory_auto_close_on_finalise();

create or replace function public.admin_authorise_theory_auto_redispatch(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_job public.theory_auto_jobs%rowtype;
  v_next uuid := gen_random_uuid();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.status not in ('unknown', 'confirmed_failure') then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001';
  end if;
  insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
  values (v_next, v_job.id, v_job.attempt_question_id, v_job.guide_revision, 'reserved');
  update public.theory_auto_jobs
  set prior_outcomes = prior_outcomes || jsonb_build_array(jsonb_build_object(
        'operationId', operation_id, 'status', status, 'reason', review_reason, 'at', clock_timestamp()
      )),
      operation_id = v_next,
      status = 'queued',
      dispatched_at = null,
      provider = null,
      model = null,
      result = null,
      review_reason = null,
      lease_owner = null,
      lease_until = null,
      updated_at = clock_timestamp()
  where id = p_job_id;
  perform public.admin_write_audit(v_uid, 'authorise_theory_auto_redispatch', 'theory_auto_job', p_job_id, jsonb_build_object('previousOperationId', v_job.operation_id, 'operationId', v_next));
  return jsonb_build_object('operationId', v_next);
end;
$$;

revoke all on function public.admin_authorise_theory_auto_redispatch(uuid) from public, anon;
grant execute on function public.admin_authorise_theory_auto_redispatch(uuid) to authenticated;
alter function public.admin_authorise_theory_auto_redispatch(uuid) set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Student and admin reads. No guide, prompt, or provider payload.
-- ---------------------------------------------------------------------------

create or replace function public.student_theory_auto_state(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_marked boolean := false;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_submitted integer := 0;
  v_completed integer := 0;
  v_marking integer := 0;
  v_review integer := 0;
  v_state text;
  v_phase text;
  v_awarded numeric;
  v_maximum numeric;
  v_feedback text;
  v_human boolean;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    return null;
  end if;
  select status = 'marked' into v_marked from public.theory_assessments where attempt_id = p_attempt_id;

  for v_row in
    select aq.id as attempt_question_id, aq.question_snapshot, aq.maximum_marks, job.status
    from public.attempt_questions aq
    left join public.theory_auto_jobs job on job.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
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
    if v_marked or (v_row.status = 'successful' and not v_human) then
      v_state := 'released';
      v_maximum := (public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks) ->> 'maximum')::numeric;
      select coalesce(sum(m.marks_awarded), 0), max(c.comment)
        into v_awarded, v_feedback
      from public.theory_assessment_marks m
      left join public.theory_assessment_questions c on c.attempt_question_id = m.attempt_question_id
      where m.attempt_question_id = v_row.attempt_question_id;
    elsif v_row.status = 'queued' then
      v_state := 'queued';
    elsif v_row.status in ('leased', 'dispatched') and not v_human then
      v_state := 'marking';
    else
      v_state := 'review';
    end if;
    if v_state = 'released' then v_completed := v_completed + 1;
    elsif v_state in ('marking', 'queued') then v_marking := v_marking + 1;
    else v_review := v_review + 1;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'state', v_state,
      'awarded', case when v_state = 'released' then v_awarded else null end,
      'maximum', case when v_state = 'released' then v_maximum else null end,
      'feedback', case when v_state = 'released' then v_feedback else null end
    ));
  end loop;

  if v_submitted = 0 or jsonb_array_length(v_items) = 0 then
    return null;
  end if;
  v_phase := case
    when v_marked or (v_completed = v_submitted and v_marking = 0 and v_review = 0) then 'complete'
    when v_completed > 0 then 'partial'
    when v_marking > 0 then 'marking'
    else 'review'
  end;
  return jsonb_build_object(
    'phase', v_phase,
    'completed', v_completed,
    'submitted', v_submitted,
    'questions', v_items
  );
end;
$$;

revoke all on function public.student_theory_auto_state(uuid) from public, anon;
grant execute on function public.student_theory_auto_state(uuid) to authenticated;

create or replace function public.admin_theory_auto_exceptions(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'jobId', listed.id,
      'attemptId', listed.attempt_id,
      'attemptQuestionId', listed.attempt_question_id,
      'status', listed.status,
      'reason', listed.review_reason,
      'submittedAt', listed.submitted_at
    ))
    from (
      select job.id, job.attempt_id, job.attempt_question_id, job.status, job.review_reason, attempt.submitted_at
      from public.theory_auto_jobs job
      join public.exam_attempts attempt on attempt.id = job.attempt_id
      where job.status in ('needs_review', 'unknown', 'confirmed_failure')
      order by attempt.submitted_at desc, job.created_at desc
      limit v_limit
    ) listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_theory_auto_exceptions(integer) from public, anon;
grant execute on function public.admin_theory_auto_exceptions(integer) to authenticated;

-- A pending suggestion stays pending. Three minutes is not permission to send it again.
create or replace function public.admin_begin_theory_ai_run(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_provider text,
  p_model text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_status text;
  v_revision bigint;
  v_state jsonb;
  v_responses jsonb;
  v_input jsonb;
  v_run_id uuid;
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_question.selected_for_submission then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_provider is null or p_provider !~ '^[a-z0-9_-]{1,40}$' or p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,80}$' then
    raise exception 'AI_RUN_INVALID' using errcode = '22023';
  end if;
  select ta.status, ta.revision into v_status, v_revision
  from public.theory_assessments ta where ta.attempt_id = p_attempt_id;
  if v_status = 'marked' then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.theory_ai_marking_runs
    where attempt_question_id = p_attempt_question_id and status = 'pending'
  ) then
    raise exception 'AI_RUN_IN_PROGRESS' using errcode = 'P0001';
  end if;
  select count(*)::integer into v_count
  from public.theory_ai_marking_runs where attempt_question_id = p_attempt_question_id;
  if v_count >= 6 then
    raise exception 'AI_RUN_LIMIT' using errcode = 'P0001';
  end if;
  v_state := public.theory_ai_question_state(p_attempt_question_id);
  select coalesce(aa.theory_responses, '{}'::jsonb) into v_responses
  from public.attempt_answers aa where aa.attempt_question_id = p_attempt_question_id;
  v_input := jsonb_build_object(
    'questionText', coalesce(v_question.question_snapshot ->> 'questionText', ''),
    'questionMarks', v_question.question_snapshot -> 'marks',
    'nodes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', coalesce(n ->> 'key', ''),
        'parentKey', n -> 'parentKey',
        'label', n -> 'label',
        'prompt', n -> 'prompt',
        'marks', n -> 'marks',
        'answerable', coalesce((n ->> 'answerable')::boolean, false),
        'depth', n -> 'depth',
        'displayOrder', n -> 'displayOrder'
      ) order by ord)
      from jsonb_array_elements(coalesce(v_question.question_snapshot -> 'nodes', '[]'::jsonb)) with ordinality as e(n, ord)
    ), '[]'::jsonb),
    'responses', coalesce((
      select jsonb_object_agg(r.key, coalesce(r.value ->> 'text', ''))
      from jsonb_each(coalesce(v_responses, '{}'::jsonb)) r
    ), '{}'::jsonb),
    'authority', v_state -> 'authority'
  );
  insert into public.theory_ai_marking_runs (
    attempt_id, attempt_question_id, requested_by, status, provider, model,
    question_version, assessment_revision, marks_at_request, authority, authority_hash,
    input_hash, authority_after_submission, created_at
  ) values (
    p_attempt_id, p_attempt_question_id, v_uid, 'pending', p_provider, p_model,
    nullif(v_question.question_snapshot ->> 'version', '')::integer, coalesce(v_revision, 0),
    v_state -> 'marks', v_state -> 'authority', v_state ->> 'authorityHash',
    public.theory_ai_hash(v_input), coalesce((v_state ->> 'authorityAfterSubmission')::boolean, false), v_now
  )
  returning id into v_run_id;
  return jsonb_build_object(
    'runId', v_run_id,
    'input', v_input,
    'contentChanged', coalesce((v_state ->> 'contentChanged')::boolean, false),
    'authorityAfterSubmission', coalesce((v_state ->> 'authorityAfterSubmission')::boolean, false),
    'assessmentRevision', coalesce(v_revision, 0),
    'runCount', v_count + 1
  );
end;
$$;

create or replace function public.admin_authorise_theory_suggestion_retry(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_run public.theory_ai_marking_runs%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_run from public.theory_ai_marking_runs where id = p_run_id for update;
  if not found then
    raise exception 'AI_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_run.status is distinct from 'pending' then
    raise exception 'AI_RUN_NOT_PENDING' using errcode = 'P0001';
  end if;
  update public.theory_ai_marking_runs
  set status = 'failed', error_code = 'authorised_retry', completed_at = v_now
  where id = p_run_id;
  perform public.admin_write_audit(
    v_uid, 'authorise_theory_suggestion_retry', 'theory_ai_marking_run', p_run_id,
    jsonb_build_object('attemptQuestionId', v_run.attempt_question_id)
  );
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_authorise_theory_suggestion_retry(uuid) from public, anon;
grant execute on function public.admin_authorise_theory_suggestion_retry(uuid) to authenticated;

-- The guide shown to an admin. Approval still has to send these revisions back.

create or replace function public.admin_read_theory_auto_guide(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_question public.questions%rowtype;
  v_nodes jsonb;
  v_marks numeric[];
  v_maximum numeric;
  v_scheme jsonb;
  v_guide public.theory_auto_guides%rowtype;
  v_revision text;
  v_status text;
  v_reason text;
begin
  if auth.uid() is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_question from public.questions where id = p_question_id;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_nodes := public.theory_delivery_nodes(p_question_id);
  v_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version, v_nodes);
  select coalesce(array_agg(distinct membership.marks), '{}'::numeric[])
    into v_marks
  from public.exam_paper_questions membership
  where membership.question_id = p_question_id and membership.marks is not null;
  v_maximum := case when coalesce(array_length(v_marks, 1), 0) = 1 then v_marks[1] else null end;
  v_scheme := public.theory_assessment_scheme(jsonb_build_object('nodes', v_nodes), v_maximum);
  select * into v_guide from public.theory_auto_guides where question_id = p_question_id;
  v_reason := null;
  if v_question.question_type is distinct from 'theory' then
    v_status := 'unsupported';
    v_reason := 'question_type';
  elsif coalesce(array_length(v_marks, 1), 0) > 1 then
    v_status := 'unsupported';
    v_reason := 'papers_differ';
  elsif (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    v_status := 'unsupported';
    v_reason := 'marks';
  elsif v_guide.question_id is null then
    v_status := 'missing';
  elsif v_guide.enabled and v_guide.question_revision = v_revision then
    v_status := 'configured';
  elsif v_guide.enabled then
    v_status := 'renew';
    v_reason := 'question_changed';
  else
    v_status := 'renew';
    v_reason := 'disabled';
  end if;
  return jsonb_build_object(
    'questionId', v_question.id,
    'questionText', v_question.question_text,
    'questionType', v_question.question_type,
    'status', v_status,
    'reason', v_reason,
    'questionRevision', v_revision,
    'maximum', v_scheme -> 'maximum',
    'allocations', coalesce(v_scheme -> 'targets', '[]'::jsonb),
    'importedPoints', coalesce((
      select jsonb_agg(jsonb_build_object(
        'text', point.point_text,
        'marks', point.marks,
        'partKey', coalesce(part.stable_key, '')
      ) order by point.display_order, point.id)
      from public.theory_marking_points point
      left join public.theory_question_parts part on part.id = point.part_id
      where point.question_id = p_question_id
    ), '[]'::jsonb),
    'guide', case when v_guide.question_id is null then null else jsonb_build_object(
      'enabled', v_guide.enabled,
      'criteria', v_guide.criteria,
      'partialCreditRules', v_guide.partial_credit_rules,
      'units', v_guide.units,
      'roundingRule', v_guide.rounding_rule,
      'questionRevision', v_guide.question_revision,
      'contentRevision', v_guide.content_revision,
      'maximum', v_guide.maximum
    ) end
  );
end;
$$;

revoke all on function public.admin_read_theory_auto_guide(uuid) from public, anon;
grant execute on function public.admin_read_theory_auto_guide(uuid) to authenticated;

create or replace function public.admin_read_theory_auto_guides(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb := '[]'::jsonb;
  v_row record;
begin
  if auth.uid() is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  perform public.theory_assessment_attempt(p_attempt_id, false);
  for v_row in
    select aq.id, aq.question_id
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_items := v_items || jsonb_build_array(
      public.admin_read_theory_auto_guide(v_row.question_id) || jsonb_build_object('attemptQuestionId', v_row.id)
    );
  end loop;
  return v_items;
end;
$$;

revoke all on function public.admin_read_theory_auto_guides(uuid) from public, anon;
grant execute on function public.admin_read_theory_auto_guides(uuid) to authenticated;

-- Stops automatic marking for later submissions. Existing jobs and their frozen guides stay.

create or replace function public.admin_disable_theory_auto_guide(p_question_id uuid, p_expected_guide_revision text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.theory_auto_guides%rowtype;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_existing from public.theory_auto_guides where question_id = p_question_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_expected_guide_revision is distinct from v_existing.content_revision then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'guide';
  end if;
  update public.theory_auto_guides
  set enabled = false,
      approved_revision = null,
      approved_by = null,
      approved_at = null,
      updated_at = clock_timestamp()
  where question_id = p_question_id
    and content_revision = p_expected_guide_revision;
  if not found then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'guide';
  end if;
  perform public.admin_write_audit(v_uid, 'disable_theory_auto_guide', 'question', p_question_id, jsonb_build_object('revision', v_existing.content_revision));
  return jsonb_build_object('ok', true, 'revision', v_existing.content_revision);
end;
$$;

revoke all on function public.admin_disable_theory_auto_guide(uuid, text) from public, anon;
grant execute on function public.admin_disable_theory_auto_guide(uuid, text) to authenticated;
alter function public.admin_disable_theory_auto_guide(uuid, text) set lock_timeout = '5s';
  