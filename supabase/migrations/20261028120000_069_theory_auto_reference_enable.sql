-- 069: Reference-answer automatic marking + enable-from-bank + bulk enqueue.
-- Migrations 053–068 stay immutable. No provider calls in this file.
-- Default policy id: theory_auto_default_policy_v1 (version 1). App constant must match.

-- ---------------------------------------------------------------------------
-- Schema: reference mode + versioned default policy
-- ---------------------------------------------------------------------------

alter table public.theory_auto_guides
  add column if not exists marking_mode text not null default 'criteria',
  add column if not exists reference_answer text,
  add column if not exists policy_id text not null default 'theory_auto_default_policy_v1',
  add column if not exists policy_version integer not null default 1;

alter table public.theory_auto_guides
  drop constraint if exists theory_auto_guides_marking_mode_check,
  drop constraint if exists theory_auto_guides_reference_answer_check,
  drop constraint if exists theory_auto_guides_policy_version_check,
  drop constraint if exists theory_auto_guides_partial_credit_rules_check,
  drop constraint if exists theory_auto_guides_mode_consistency;

alter table public.theory_auto_guides
  alter column partial_credit_rules drop not null;

alter table public.theory_auto_guides
  add constraint theory_auto_guides_marking_mode_check
    check (marking_mode in ('criteria', 'reference')),
  add constraint theory_auto_guides_reference_answer_check
    check (reference_answer is null or char_length(btrim(reference_answer)) between 1 and 20000),
  add constraint theory_auto_guides_policy_version_check
    check (policy_version >= 1),
  add constraint theory_auto_guides_partial_credit_rules_check
    check (
      partial_credit_rules is null
      or char_length(btrim(partial_credit_rules)) between 1 and 2000
    ),
  add constraint theory_auto_guides_mode_consistency
    check (
      (
        marking_mode = 'criteria'
        and jsonb_typeof(criteria) = 'array'
        and jsonb_array_length(criteria) >= 1
      )
      or (
        marking_mode = 'reference'
        and criteria = '[]'::jsonb
        and reference_answer is not null
        and char_length(btrim(reference_answer)) between 1 and 20000
      )
    );

comment on column public.theory_auto_guides.marking_mode is
  'criteria: typed mark points. reference: whole-question mark against frozen prose; no invented criteria.';
comment on column public.theory_auto_guides.reference_answer is
  'Frozen reference prose used in reference mode (approved suggestion text or model answer).';
comment on column public.theory_auto_guides.policy_id is
  'Versioned default policy id frozen into jobs when custom partial_credit_rules is absent. theory_auto_default_policy_v1.';
comment on column public.theory_auto_guides.policy_version is
  'Integer version of policy_id. Default 1 for theory_auto_default_policy_v1.';
comment on column public.theory_auto_guides.partial_credit_rules is
  'Optional custom partial-credit text. Null/empty means use the versioned default policy text at enqueue time.';

-- ---------------------------------------------------------------------------
-- Default policy text (must match THEORY_AUTO_DEFAULT_POLICY_V1 in app)
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_default_policy_text()
returns text
language sql
immutable
set search_path = ''
as $$
  select $policy$Award marks for demonstrated understanding against the reference answer and the question maximum. Accept correct ideas in the student's own words; do not score by wording similarity. Credit completeness, reasoning, and response to the command word. Do not award marks for contradictions of the reference, irrelevant material, or repeated points. If the answer is blank, award zero. If the mark cannot be decided fairly from the evidence, mark the item for human review instead of guessing.$policy$;
$$;

revoke all on function public.theory_auto_default_policy_text() from public, anon, authenticated;
comment on function public.theory_auto_default_policy_text() is
  'Canonical text for theory_auto_default_policy_v1. Keep in sync with the app constant.';

create or replace function public.theory_auto_effective_partial_credit_rules(p_custom text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_custom is null or btrim(p_custom) = '' then public.theory_auto_default_policy_text()
    else btrim(p_custom)
  end;
$$;

revoke all on function public.theory_auto_effective_partial_credit_rules(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Extract plain text from a suggested-solution working_content tree
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_suggestion_plain_text(p_tree jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts text[] := '{}';
  v_block jsonb;
  v_child jsonb;
  v_text text;
begin
  if jsonb_typeof(p_tree) is distinct from 'object' then
    return null;
  end if;
  if jsonb_typeof(p_tree -> 'suggestion' -> 'blocks') = 'array' then
    for v_block in select value from jsonb_array_elements(p_tree -> 'suggestion' -> 'blocks') loop
      v_text := nullif(btrim(v_block ->> 'text'), '');
      if v_text is not null then
        v_parts := v_parts || v_text;
      end if;
    end loop;
  end if;
  if jsonb_typeof(p_tree -> 'parts') = 'array' then
    for v_child in select value from jsonb_array_elements(p_tree -> 'parts') loop
      v_text := public.theory_auto_suggestion_plain_text(v_child);
      if v_text is not null and btrim(v_text) <> '' then
        v_parts := v_parts || v_text;
      end if;
    end loop;
  end if;
  if coalesce(array_length(v_parts, 1), 0) = 0 then
    return null;
  end if;
  return array_to_string(v_parts, E'\n\n');
end;
$$;

revoke all on function public.theory_auto_suggestion_plain_text(jsonb) from public, anon, authenticated;

-- Resolve reference answer for a question. Returns jsonb:
-- { ok, referenceAnswer?, issue?, source? }
create or replace function public.theory_auto_resolve_reference(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_approved_count integer := 0;
  v_unapproved_count integer := 0;
  v_texts text[] := '{}';
  v_row record;
  v_text text;
  v_model text;
begin
  for v_row in
    select approval_status, working_content
    from public.theory_suggested_solutions
    where question_id = p_question_id
    order by stable_key
  loop
    if v_row.approval_status = 'approved' then
      v_approved_count := v_approved_count + 1;
      v_text := public.theory_auto_suggestion_plain_text(v_row.working_content);
      if v_text is not null and char_length(btrim(v_text)) between 1 and 20000 then
        v_texts := v_texts || btrim(v_text);
      end if;
    else
      v_unapproved_count := v_unapproved_count + 1;
    end if;
  end loop;

  if v_approved_count > 0 then
    if coalesce(array_length(v_texts, 1), 0) < 1 then
      return jsonb_build_object('ok', false, 'issue', 'missing_reference_answer');
    end if;
    v_text := array_to_string(v_texts, E'\n\n');
    if char_length(v_text) > 20000 then
      v_text := left(v_text, 20000);
    end if;
    return jsonb_build_object('ok', true, 'referenceAnswer', v_text, 'source', 'approved_suggestion');
  end if;

  select nullif(btrim(model_answer), '') into v_model
  from public.questions where id = p_question_id;

  if v_model is not null and char_length(v_model) between 1 and 20000 then
    return jsonb_build_object('ok', true, 'referenceAnswer', v_model, 'source', 'model_answer');
  end if;

  if v_unapproved_count > 0 then
    return jsonb_build_object('ok', false, 'issue', 'answer_not_approved');
  end if;
  return jsonb_build_object('ok', false, 'issue', 'missing_reference_answer');
end;
$$;

revoke all on function public.theory_auto_resolve_reference(uuid) from public, anon, authenticated;

-- Build criteria jsonb from marking points when they form a complete typed allocation.
-- Returns { ok, criteria?, issue? }.
create or replace function public.theory_auto_points_as_criteria(p_question_id uuid, p_scheme jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_criteria jsonb := '[]'::jsonb;
  v_point record;
  v_index integer := 0;
  v_id text;
  v_part text;
  v_sum numeric;
  v_target record;
  v_problems text[];
  v_maximum numeric;
  v_mode text;
begin
  v_mode := p_scheme ->> 'mode';
  v_maximum := (p_scheme ->> 'maximum')::numeric;
  if v_mode in ('unconfigured', 'conflict') or v_maximum is null then
    return jsonb_build_object('ok', false, 'issue', 'marks');
  end if;

  for v_point in
    select point.point_text, point.marks, coalesce(part.stable_key, '') as part_key
    from public.theory_marking_points point
    left join public.theory_question_parts part on part.id = point.part_id
    where point.question_id = p_question_id
    order by point.display_order, point.id
  loop
    v_index := v_index + 1;
    if coalesce(char_length(btrim(v_point.point_text)), 0) < 1
       or v_point.marks is null or v_point.marks <= 0 then
      continue;
    end if;
    v_id := 'point-' || v_index::text;
    v_criteria := v_criteria || jsonb_build_array(jsonb_build_object(
      'id', v_id,
      'partKey', v_point.part_key,
      'text', btrim(v_point.point_text),
      'marks', v_point.marks,
      'alternatives', '[]'::jsonb
    ));
  end loop;

  if jsonb_array_length(v_criteria) < 1 then
    if v_mode = 'whole' then
      return jsonb_build_object('ok', true, 'mode', 'reference', 'criteria', '[]'::jsonb);
    end if;
    return jsonb_build_object('ok', false, 'issue', 'structured_points_required');
  end if;

  v_problems := public.theory_auto_criteria_problems(v_maximum, v_criteria);
  if coalesce(array_length(v_problems, 1), 0) > 0 then
    if v_mode = 'whole' then
      return jsonb_build_object('ok', true, 'mode', 'reference', 'criteria', '[]'::jsonb);
    end if;
    return jsonb_build_object('ok', false, 'issue', 'structured_points_required');
  end if;

  for v_target in
    select target ->> 'key' as key, (target ->> 'maximum')::numeric as maximum
    from jsonb_array_elements(coalesce(p_scheme -> 'targets', '[]'::jsonb)) target
  loop
    select coalesce(sum((item ->> 'marks')::numeric), 0) into v_sum
    from jsonb_array_elements(v_criteria) item
    where coalesce(item ->> 'partKey', '') = v_target.key;
    if v_sum is distinct from v_target.maximum then
      if v_mode = 'whole' then
        return jsonb_build_object('ok', true, 'mode', 'reference', 'criteria', '[]'::jsonb);
      end if;
      return jsonb_build_object('ok', false, 'issue', 'structured_points_required');
    end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(v_criteria) item
    where coalesce(item ->> 'partKey', '') not in (
      select target ->> 'key' from jsonb_array_elements(coalesce(p_scheme -> 'targets', '[]'::jsonb)) target
    )
  ) then
    if v_mode = 'whole' then
      return jsonb_build_object('ok', true, 'mode', 'reference', 'criteria', '[]'::jsonb);
    end if;
    return jsonb_build_object('ok', false, 'issue', 'structured_points_required');
  end if;

  return jsonb_build_object('ok', true, 'mode', 'criteria', 'criteria', v_criteria);
end;
$$;

revoke all on function public.theory_auto_points_as_criteria(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Result validation: criteria path unchanged; reference path added
-- ---------------------------------------------------------------------------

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
  v_mode text;
begin
  if jsonb_typeof(p_guide) is distinct from 'object' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_result) is distinct from 'object' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;

  v_mode := coalesce(p_guide ->> 'markingMode', 'criteria');
  v_maximum := (p_guide ->> 'maximum')::numeric;
  if v_maximum is null or v_maximum <= 0 or v_maximum <> round(v_maximum, 2) then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;

  if v_mode = 'reference' then
    if jsonb_typeof(p_guide -> 'criteria') is distinct from 'array'
       or jsonb_array_length(p_guide -> 'criteria') is distinct from 0 then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    -- Reject invented criterion awards in reference mode.
    if p_result ? 'criteria' then
      if jsonb_typeof(p_result -> 'criteria') is distinct from 'array'
         or jsonb_array_length(p_result -> 'criteria') is distinct from 0 then
        raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
      end if;
    end if;
    if jsonb_typeof(p_result -> 'awardedTotal') is distinct from 'number'
       or jsonb_typeof(p_result -> 'maximumTotal') is distinct from 'number' then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    v_awarded := (p_result ->> 'awardedTotal')::numeric;
    if v_awarded is null or v_awarded <> round(v_awarded, 2)
       or v_awarded < 0 or v_awarded > v_maximum then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    if (p_result ->> 'maximumTotal')::numeric is distinct from v_maximum then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    if p_result ? 'nodeMarks' then
      if jsonb_typeof(p_result -> 'nodeMarks') is distinct from 'object' then
        raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
      end if;
      for v_key, v_item in select key, value from jsonb_each(p_result -> 'nodeMarks') loop
        if v_key is distinct from '' or jsonb_typeof(v_item) is distinct from 'number' then
          raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
        end if;
        if (v_item #>> '{}')::numeric is distinct from v_awarded then
          raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
        end if;
      end loop;
      if (select count(*) from jsonb_object_keys(p_result -> 'nodeMarks')) is distinct from 1 then
        raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
      end if;
    end if;
    v_feedback := nullif(coalesce(p_result ->> 'feedback', p_result ->> 'summary'), '');
    if v_feedback is not null and char_length(v_feedback) > 1000 then
      raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
    end if;
    return jsonb_build_object(
      'criteria', '[]'::jsonb,
      'nodeMarks', jsonb_build_object('', v_awarded),
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'feedback', v_feedback
    );
  end if;

  if jsonb_typeof(p_guide -> 'criteria') is distinct from 'array' then
    raise exception 'AUTO_RESULT_INVALID' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_result -> 'criteria') is distinct from 'array' then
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

-- ---------------------------------------------------------------------------
-- Guide snapshot builder (shared by enqueue paths)
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_guide_snapshot(p_guide public.theory_auto_guides)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'revision', p_guide.content_revision,
    'maximum', p_guide.maximum,
    'criteria', p_guide.criteria,
    'partialCreditRules', p_guide.partial_credit_rules,
    'effectivePartialCreditRules', public.theory_auto_effective_partial_credit_rules(p_guide.partial_credit_rules),
    'units', p_guide.units,
    'roundingRule', p_guide.rounding_rule,
    'approvedBy', p_guide.approved_by,
    'markingMode', p_guide.marking_mode,
    'referenceAnswer', p_guide.reference_answer,
    'policyId', p_guide.policy_id,
    'policyVersion', p_guide.policy_version
  ));
$$;

revoke all on function public.theory_auto_guide_snapshot(public.theory_auto_guides) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enqueue: extend snapshot; skip criteria part checks in reference mode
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
    elsif v_guide.marking_mode = 'reference' then
      if v_guide.reference_answer is null or char_length(btrim(v_guide.reference_answer)) < 1 then
        v_reason := 'missing_reference_answer';
      end if;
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
      'guide', case when v_guide.question_id is null then null else public.theory_auto_guide_snapshot(v_guide) end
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

-- ---------------------------------------------------------------------------
-- Setup preview (no secrets)
-- ---------------------------------------------------------------------------

create or replace function public.admin_theory_auto_setup_preview(p_question_id uuid)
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
  v_ref jsonb;
  v_points jsonb;
  v_issues text[] := '{}';
  v_mode text;
  v_status text;
  v_preview text;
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

  if v_question.question_type is distinct from 'theory' then
    v_issues := v_issues || 'question_type';
  end if;
  if coalesce(array_length(v_marks, 1), 0) > 1 then
    v_issues := v_issues || 'papers_differ';
  elsif coalesce(array_length(v_marks, 1), 0) < 1 or (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    v_issues := v_issues || 'marks';
  end if;

  v_ref := public.theory_auto_resolve_reference(p_question_id);
  if (v_ref ->> 'ok')::boolean is not true then
    v_issues := v_issues || (v_ref ->> 'issue');
  end if;

  v_points := case
    when (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then jsonb_build_object('ok', false, 'issue', 'marks')
    else public.theory_auto_points_as_criteria(p_question_id, v_scheme)
  end;
  if (v_points ->> 'ok')::boolean is not true then
    v_issues := v_issues || coalesce(v_points ->> 'issue', 'structured_points_required');
  end if;

  v_mode := case when (v_points ->> 'ok')::boolean then v_points ->> 'mode' else null end;
  v_preview := case
    when (v_ref ->> 'ok')::boolean then left(v_ref ->> 'referenceAnswer', 280)
    else null
  end;

  if v_guide.question_id is not null and v_guide.enabled and v_guide.question_revision = v_revision then
    v_status := 'configured';
  elsif coalesce(array_length(v_issues, 1), 0) > 0 then
    v_status := 'setup_required';
  elsif v_guide.question_id is not null then
    v_status := 'renew';
  else
    v_status := 'ready';
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'questionId', p_question_id,
    'status', v_status,
    'markingMode', coalesce(v_guide.marking_mode, v_mode),
    'proposedMode', v_mode,
    'maximum', v_scheme -> 'maximum',
    'referencePreview', v_preview,
    'referenceSource', v_ref -> 'source',
    'setupIssues', to_jsonb(v_issues),
    'questionRevision', v_revision,
    'guideEnabled', coalesce(v_guide.enabled, false),
    'guideRevision', v_guide.content_revision,
    'policyId', 'theory_auto_default_policy_v1',
    'policyVersion', 1
  ));
end;
$$;

revoke all on function public.admin_theory_auto_setup_preview(uuid) from public, anon;
grant execute on function public.admin_theory_auto_setup_preview(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Enable from bank (one question)
-- ---------------------------------------------------------------------------

create or replace function public.admin_enable_theory_auto_from_bank(
  p_question_id uuid,
  p_expected_question_revision text,
  p_custom_partial_credit_rules text default null,
  p_units text default null,
  p_rounding_rule text default null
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
  v_marks numeric[];
  v_maximum numeric;
  v_scheme jsonb;
  v_ref jsonb;
  v_points jsonb;
  v_mode text;
  v_criteria jsonb;
  v_reference text;
  v_custom text;
  v_units text;
  v_rounding text;
  v_body jsonb;
  v_revision text;
  v_question_revision text;
  v_existing public.theory_auto_guides%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_question from public.questions where id = p_question_id for update;
  if not found or v_question.question_type is distinct from 'theory' then
    raise exception 'AUTO_MARK_UNSUPPORTED' using errcode = 'P0001';
  end if;

  v_nodes := public.theory_delivery_nodes(p_question_id);
  v_question_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version, v_nodes);
  if p_expected_question_revision is distinct from v_question_revision then
    raise exception 'AUTO_MARK_STALE' using errcode = 'P0001', detail = 'question';
  end if;

  select coalesce(array_agg(distinct membership.marks), '{}'::numeric[])
    into v_marks
  from public.exam_paper_questions membership
  where membership.question_id = p_question_id and membership.marks is not null;
  if coalesce(array_length(v_marks, 1), 0) <> 1 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = case
      when coalesce(array_length(v_marks, 1), 0) > 1 then 'papers_differ' else 'marks' end;
  end if;
  v_maximum := v_marks[1];
  v_scheme := public.theory_assessment_scheme(jsonb_build_object('nodes', v_nodes), v_maximum);
  if (v_scheme ->> 'mode') in ('unconfigured', 'conflict') then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'marks';
  end if;

  v_ref := public.theory_auto_resolve_reference(p_question_id);
  if (v_ref ->> 'ok')::boolean is not true then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = coalesce(v_ref ->> 'issue', 'missing_reference_answer');
  end if;
  v_reference := v_ref ->> 'referenceAnswer';

  v_points := public.theory_auto_points_as_criteria(p_question_id, v_scheme);
  if (v_points ->> 'ok')::boolean is not true then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = coalesce(v_points ->> 'issue', 'structured_points_required');
  end if;
  v_mode := v_points ->> 'mode';
  v_criteria := coalesce(v_points -> 'criteria', '[]'::jsonb);

  v_custom := nullif(btrim(coalesce(p_custom_partial_credit_rules, '')), '');
  if v_custom is not null and char_length(v_custom) > 2000 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'partial_credit_rules';
  end if;
  v_units := nullif(btrim(coalesce(p_units, '')), '');
  v_rounding := nullif(btrim(coalesce(p_rounding_rule, '')), '');
  if v_units is not null and char_length(v_units) > 80 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'units';
  end if;
  if v_rounding is not null and char_length(v_rounding) > 200 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'rounding_rule';
  end if;

  if v_mode = 'reference' then
    v_criteria := '[]'::jsonb;
  end if;

  v_body := jsonb_strip_nulls(jsonb_build_object(
    'answerKind', 'typed',
    'maximum', (v_scheme ->> 'maximum')::numeric,
    'criteria', v_criteria,
    'partialCreditRules', v_custom,
    'units', v_units,
    'roundingRule', v_rounding,
    'markingMode', v_mode,
    'referenceAnswer', v_reference,
    'policyId', 'theory_auto_default_policy_v1',
    'policyVersion', 1
  ));
  v_revision := encode(pg_catalog.sha256(pg_catalog.convert_to(v_body::text, 'UTF8')), 'hex');

  select * into v_existing from public.theory_auto_guides where question_id = p_question_id for update;
  if v_existing.question_id is null then
    insert into public.theory_auto_guides (
      question_id, enabled, answer_kind, maximum, criteria, partial_credit_rules, units, rounding_rule,
      marking_mode, reference_answer, policy_id, policy_version,
      question_version, question_revision, content_revision, approved_revision, approved_by, approved_at, updated_at
    ) values (
      p_question_id, true, 'typed', (v_scheme ->> 'maximum')::numeric, v_criteria, v_custom, v_units, v_rounding,
      v_mode, v_reference, 'theory_auto_default_policy_v1', 1,
      v_question.version, v_question_revision, v_revision, v_revision, v_uid, v_now, v_now
    );
  else
    update public.theory_auto_guides
    set enabled = true,
        answer_kind = 'typed',
        maximum = (v_scheme ->> 'maximum')::numeric,
        criteria = v_criteria,
        partial_credit_rules = v_custom,
        units = v_units,
        rounding_rule = v_rounding,
        marking_mode = v_mode,
        reference_answer = v_reference,
        policy_id = 'theory_auto_default_policy_v1',
        policy_version = 1,
        question_version = v_question.version,
        question_revision = v_question_revision,
        content_revision = v_revision,
        approved_revision = v_revision,
        approved_by = v_uid,
        approved_at = v_now,
        updated_at = v_now
    where question_id = p_question_id;
  end if;

  perform public.admin_write_audit(
    v_uid,
    'enable_theory_auto_guide',
    'question',
    p_question_id,
    jsonb_build_object(
      'revision', v_revision,
      'questionRevision', v_question_revision,
      'markingMode', v_mode,
      'maximum', (v_scheme ->> 'maximum')::numeric,
      'referenceSource', v_ref -> 'source',
      'policyId', 'theory_auto_default_policy_v1',
      'policyVersion', 1
    )
  );
  return jsonb_build_object(
    'revision', v_revision,
    'questionRevision', v_question_revision,
    'markingMode', v_mode,
    'maximum', (v_scheme ->> 'maximum')::numeric
  );
end;
$$;

revoke all on function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) from public, anon;
grant execute on function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) to authenticated;
alter function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) set lock_timeout = '5s';

create or replace function public.admin_enable_theory_auto_from_bank_bulk(
  p_question_ids uuid[],
  p_custom_partial_credit_rules text default null,
  p_units text default null,
  p_rounding_rule text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_preview jsonb;
  v_enabled jsonb;
  v_revision text;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_question_ids is null or coalesce(array_length(p_question_ids, 1), 0) < 1
     or coalesce(array_length(p_question_ids, 1), 0) > 100 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'question_ids';
  end if;

  foreach v_id in array p_question_ids loop
    begin
      v_preview := public.admin_theory_auto_setup_preview(v_id);
      if (v_preview ->> 'status') = 'configured' then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'questionId', v_id, 'ok', true, 'skipped', true, 'reason', 'already_configured'
        ));
        continue;
      end if;
      if jsonb_array_length(coalesce(v_preview -> 'setupIssues', '[]'::jsonb)) > 0 then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'questionId', v_id, 'ok', false, 'skipped', true, 'reason', v_preview -> 'setupIssues' ->> 0
        ));
        continue;
      end if;
      v_revision := v_preview ->> 'questionRevision';
      v_enabled := public.admin_enable_theory_auto_from_bank(
        v_id, v_revision, p_custom_partial_credit_rules, p_units, p_rounding_rule
      );
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'questionId', v_id, 'ok', true, 'skipped', false,
        'revision', v_enabled -> 'revision',
        'markingMode', v_enabled -> 'markingMode'
      ));
    exception when others then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'questionId', v_id, 'ok', false, 'skipped', true,
        'reason', coalesce(nullif(SQLERRM, ''), 'enable_failed')
      ));
    end;
  end loop;
  return jsonb_build_object('results', v_results);
end;
$$;

revoke all on function public.admin_enable_theory_auto_from_bank_bulk(uuid[], text, text, text) from public, anon;
grant execute on function public.admin_enable_theory_auto_from_bank_bulk(uuid[], text, text, text) to authenticated;
alter function public.admin_enable_theory_auto_from_bank_bulk(uuid[], text, text, text) set lock_timeout = '15s';

-- ---------------------------------------------------------------------------
-- Bulk enqueue for existing unmarked submissions (no provider call)
-- ---------------------------------------------------------------------------

create or replace function public.admin_enqueue_theory_auto_bulk(p_attempt_question_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_aq_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_aq public.attempt_questions%rowtype;
  v_attempt public.exam_attempts%rowtype;
  v_guide public.theory_auto_guides%rowtype;
  v_answer public.attempt_answers%rowtype;
  v_scheme jsonb;
  v_snapshot jsonb;
  v_operation uuid;
  v_job_id uuid;
  v_existing public.theory_auto_jobs%rowtype;
  v_human boolean;
  v_marked boolean;
  v_after_submit boolean;
  v_reason text;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_attempt_question_ids is null or coalesce(array_length(p_attempt_question_ids, 1), 0) < 1
     or coalesce(array_length(p_attempt_question_ids, 1), 0) > 200 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'attempt_question_ids';
  end if;

  foreach v_aq_id in array p_attempt_question_ids loop
    v_reason := null;
    select * into v_aq from public.attempt_questions where id = v_aq_id;
    if not found then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'not_found'
      ));
      continue;
    end if;
    select * into v_attempt from public.exam_attempts where id = v_aq.attempt_id;
    if not found or v_attempt.status not in ('submitted', 'auto_submitted')
       or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'not_submitted'
      ));
      continue;
    end if;
    if not v_aq.selected_for_submission then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'not_selected'
      ));
      continue;
    end if;

    select exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = v_aq.attempt_id and ta.status = 'marked'
    ) into v_marked;
    if v_marked then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'already_marked'
      ));
      continue;
    end if;

    select exists (
      select 1 from public.theory_assessment_marks m
      where m.attempt_question_id = v_aq_id and m.updated_by is not null
    ) into v_human;
    if v_human then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'manual_draft'
      ));
      continue;
    end if;

    select * into v_guide from public.theory_auto_guides g
    where g.question_id = v_aq.question_id
      and g.enabled = true
      and g.approved_revision = g.content_revision
      and g.answer_kind = 'typed';
    if v_guide.question_id is null then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'missing_or_unapproved_guide'
      ));
      continue;
    end if;

    select * into v_existing
    from public.theory_auto_jobs
    where attempt_question_id = v_aq_id and guide_revision = v_guide.content_revision;
    if found then
      if v_existing.status in ('successful', 'leased', 'dispatched', 'unknown', 'queued') then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'attemptQuestionId', v_aq_id, 'ok', true, 'skipped', true,
          'reason', case
            when v_existing.status = 'queued' then 'already_queued'
            when v_existing.status = 'successful' then 'already_successful'
            else v_existing.status
          end,
          'jobId', v_existing.id
        ));
        continue;
      end if;
      -- needs_review / confirmed_failure / resolved_manual / superseded for this revision: do not re-open via bulk
      if v_existing.status in ('needs_review', 'confirmed_failure', 'resolved_manual', 'superseded') then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', v_existing.status, 'jobId', v_existing.id
        ));
        continue;
      end if;
    end if;

    select * into v_answer from public.attempt_answers where attempt_question_id = v_aq_id;
    v_scheme := public.theory_assessment_scheme(v_aq.question_snapshot, v_aq.maximum_marks);
    if (v_scheme ->> 'mode') in ('unconfigured', 'conflict')
       or (v_scheme ->> 'maximum')::numeric is distinct from v_guide.maximum then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'allocation_mismatch'
      ));
      continue;
    end if;
    if exists (
      select 1 from jsonb_each(coalesce(v_answer.theory_responses, '{}'::jsonb)) entry
      where jsonb_typeof(entry.value) = 'object'
        and (entry.value ? 'attachment' or entry.value ? 'diagram' or entry.value ? 'handwriting')
    ) then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', false, 'skipped', true, 'reason', 'unsupported_answer'
      ));
      continue;
    end if;

    v_after_submit := v_attempt.submitted_at is not null
      and v_guide.approved_at is not null
      and v_attempt.submitted_at < v_guide.approved_at;

    v_snapshot := jsonb_build_object(
      'questionSnapshot', v_aq.question_snapshot,
      'responses', coalesce(v_answer.theory_responses, '{}'::jsonb),
      'scheme', v_scheme,
      'guide', public.theory_auto_guide_snapshot(v_guide),
      'bulkEnqueue', true,
      'referenceApprovedAfterSubmission', v_after_submit
    );
    v_operation := gen_random_uuid();
    v_job_id := null;
    insert into public.theory_auto_jobs (
      operation_id, attempt_id, attempt_question_id, question_id, guide_revision, snapshot, status, review_reason
    ) values (
      v_operation, v_aq.attempt_id, v_aq.id, v_aq.question_id, v_guide.content_revision, v_snapshot, 'queued', null
    )
    on conflict (attempt_question_id, guide_revision) do nothing
    returning id into v_job_id;

    if v_job_id is null then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_aq_id, 'ok', true, 'skipped', true, 'reason', 'already_queued'
      ));
      continue;
    end if;

    insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
    values (v_operation, v_job_id, v_aq.id, v_guide.content_revision, 'reserved');

    perform public.admin_write_audit(
      v_uid,
      'enqueue_theory_auto_bulk',
      'attempt_question',
      v_aq_id,
      jsonb_build_object(
        'jobId', v_job_id,
        'guideRevision', v_guide.content_revision,
        'referenceApprovedAfterSubmission', v_after_submit
      )
    );

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_aq_id, 'ok', true, 'skipped', false, 'jobId', v_job_id,
      'referenceApprovedAfterSubmission', v_after_submit
    ));
  end loop;

  return jsonb_build_object('results', v_results);
end;
$$;

revoke all on function public.admin_enqueue_theory_auto_bulk(uuid[]) from public, anon;
grant execute on function public.admin_enqueue_theory_auto_bulk(uuid[]) to authenticated;
alter function public.admin_enqueue_theory_auto_bulk(uuid[]) set lock_timeout = '15s';

-- ---------------------------------------------------------------------------
-- Update approve path for new columns + optional default policy
-- ---------------------------------------------------------------------------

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
  v_custom text;
  v_ref jsonb;
  v_reference text;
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
  v_custom := nullif(btrim(coalesce(p_partial_credit_rules, '')), '');
  if v_custom is not null and char_length(v_custom) > 2000 then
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

  v_ref := public.theory_auto_resolve_reference(p_question_id);
  v_reference := case when (v_ref ->> 'ok')::boolean then v_ref ->> 'referenceAnswer' else null end;

  v_body := jsonb_strip_nulls(jsonb_build_object(
    'answerKind', 'typed',
    'maximum', p_maximum,
    'criteria', p_criteria,
    'partialCreditRules', v_custom,
    'units', nullif(btrim(coalesce(p_units, '')), ''),
    'roundingRule', nullif(btrim(coalesce(p_rounding_rule, '')), ''),
    'markingMode', 'criteria',
    'referenceAnswer', v_reference,
    'policyId', 'theory_auto_default_policy_v1',
    'policyVersion', 1
  ));
  v_revision := encode(pg_catalog.sha256(pg_catalog.convert_to(v_body::text, 'UTF8')), 'hex');
  if v_existing.question_id is null then
  insert into public.theory_auto_guides (
    question_id, enabled, answer_kind, maximum, criteria, partial_credit_rules, units, rounding_rule,
    marking_mode, reference_answer, policy_id, policy_version,
    question_version, question_revision, content_revision, approved_revision, approved_by, approved_at, updated_at
  ) values (
    p_question_id, true, 'typed', p_maximum, p_criteria, v_custom,
    nullif(btrim(coalesce(p_units, '')), ''), nullif(btrim(coalesce(p_rounding_rule, '')), ''),
    'criteria', v_reference, 'theory_auto_default_policy_v1', 1,
    v_question.version, v_question_revision, v_revision, v_revision, v_uid, v_now, v_now
  );
  else
  update public.theory_auto_guides
  set enabled = true,
      answer_kind = 'typed',
      maximum = p_maximum,
      criteria = p_criteria,
      partial_credit_rules = v_custom,
      units = nullif(btrim(coalesce(p_units, '')), ''),
      rounding_rule = nullif(btrim(coalesce(p_rounding_rule, '')), ''),
      marking_mode = 'criteria',
      reference_answer = v_reference,
      policy_id = 'theory_auto_default_policy_v1',
      policy_version = 1,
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
  perform public.admin_write_audit(v_uid, 'approve_theory_auto_guide', 'question', p_question_id, jsonb_build_object('revision', v_revision, 'questionRevision', v_question_revision, 'maximum', p_maximum, 'markingMode', 'criteria'));
  return jsonb_build_object('revision', v_revision, 'questionRevision', v_question_revision, 'maximum', p_maximum);
end;
$$;

revoke all on function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) from public, anon;
grant execute on function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) to authenticated;
alter function public.admin_approve_theory_auto_guide(uuid, text, numeric, jsonb, text, text, text, text, text) set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Read guide: include new fields
-- ---------------------------------------------------------------------------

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
  v_preview jsonb;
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
  begin
    v_preview := public.admin_theory_auto_setup_preview(p_question_id);
  exception when others then
    v_preview := null;
  end;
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
    'setupPreview', v_preview,
    'guide', case when v_guide.question_id is null then null else jsonb_build_object(
      'enabled', v_guide.enabled,
      'criteria', v_guide.criteria,
      'partialCreditRules', v_guide.partial_credit_rules,
      'units', v_guide.units,
      'roundingRule', v_guide.rounding_rule,
      'questionRevision', v_guide.question_revision,
      'contentRevision', v_guide.content_revision,
      'maximum', v_guide.maximum,
      'markingMode', v_guide.marking_mode,
      'referenceAnswer', v_guide.reference_answer,
      'policyId', v_guide.policy_id,
      'policyVersion', v_guide.policy_version
    ) end
  );
end;
$$;

revoke all on function public.admin_read_theory_auto_guide(uuid) from public, anon;
grant execute on function public.admin_read_theory_auto_guide(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Bulk enqueue by attempt (expands to selected unmarked questions)
-- ---------------------------------------------------------------------------

create or replace function public.admin_enqueue_theory_auto_bulk_attempts(p_attempt_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_attempt_ids is null or coalesce(array_length(p_attempt_ids, 1), 0) < 1
     or coalesce(array_length(p_attempt_ids, 1), 0) > 100 then
    raise exception 'AUTO_MARK_GUIDE_INVALID' using errcode = 'P0001', detail = 'attempt_ids';
  end if;
  select coalesce(array_agg(aq.id), '{}'::uuid[])
    into v_ids
  from public.attempt_questions aq
  join public.exam_attempts ea on ea.id = aq.attempt_id
  where aq.attempt_id = any (p_attempt_ids)
    and aq.selected_for_submission
    and ea.status in ('submitted', 'auto_submitted')
    and coalesce(ea.practice_setup ->> 'questionType', '') = 'theory';
  if coalesce(array_length(v_ids, 1), 0) < 1 then
    return jsonb_build_object('results', '[]'::jsonb);
  end if;
  return public.admin_enqueue_theory_auto_bulk(v_ids);
end;
$$;

revoke all on function public.admin_enqueue_theory_auto_bulk_attempts(uuid[]) from public, anon;
grant execute on function public.admin_enqueue_theory_auto_bulk_attempts(uuid[]) to authenticated;
alter function public.admin_enqueue_theory_auto_bulk_attempts(uuid[]) set lock_timeout = '15s';
