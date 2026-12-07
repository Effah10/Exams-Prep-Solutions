-- Migration 071: theory auto scoring policy v2 + truthful student counts +
-- audited needs_review redispatch with v1 preservation, manual-mark protection,
-- and mixed auto/manual release readiness.
-- Migrations 053–070 stay immutable. No provider calls.

-- ---------------------------------------------------------------------------
-- Policy v2 text (v1 function remains the v1 canonical string)
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_default_policy_text_for(p_policy_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case coalesce(nullif(btrim(p_policy_id), ''), 'theory_auto_default_policy_v1')
    when 'theory_auto_default_policy_v2' then $policy$
Award marks for demonstrated understanding against the reference answer and the question maximum, using any part allocations described in the reference. Accept correct ideas in the student's own words, short valid answers, common abbreviations, and mathematical notation; do not score by wording similarity or answer length. Credit completeness, reasoning, and response to the command word. For multipart answers, credit each correct part and leave wrong or blank parts at zero; do not withhold credit from a correct part because another part failed. Do not award marks for contradictions of the reference, irrelevant material, repeated points, or clearly meaningless text. If the answer is blank, award zero. Clearly incorrect, irrelevant, or meaningless responses must receive awardedTotal 0 with short respectful feedback — not human review. Reserve needs_review only when two fair marks are genuinely plausible from the evidence. Never invent a mark for missing guides, missing answers, timeouts, or invalid model output.
$policy$
    else public.theory_auto_default_policy_text()
  end;
$$;

revoke all on function public.theory_auto_default_policy_text_for(text) from public, anon, authenticated;
comment on function public.theory_auto_default_policy_text_for(text) is
  'Resolves default policy prose by policy id. v1 text stays in theory_auto_default_policy_text(); v2 is additive.';

drop function if exists public.theory_auto_effective_partial_credit_rules(text, text);

create or replace function public.theory_auto_effective_partial_credit_rules(p_custom text, p_policy_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_custom is null or btrim(p_custom) = '' then public.theory_auto_default_policy_text_for(p_policy_id)
    else btrim(p_custom)
  end;
$$;

revoke all on function public.theory_auto_effective_partial_credit_rules(text, text) from public, anon, authenticated;

create or replace function public.theory_auto_effective_partial_credit_rules(p_custom text)
returns text
language sql
immutable
set search_path = ''
as $$
  select public.theory_auto_effective_partial_credit_rules(p_custom, 'theory_auto_default_policy_v1'::text);
$$;

revoke all on function public.theory_auto_effective_partial_credit_rules(text) from public, anon, authenticated;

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
    'effectivePartialCreditRules', public.theory_auto_effective_partial_credit_rules(
      p_guide.partial_credit_rules,
      coalesce(p_guide.policy_id, 'theory_auto_default_policy_v1')
    ),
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
-- New enables freeze policy v2; existing guides keep their frozen policy on re-enable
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
  v_nodes jsonb;
  v_marks numeric[];
  v_maximum numeric;
  v_policy_id text;
  v_policy_version integer;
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

  select * into v_existing from public.theory_auto_guides where question_id = p_question_id for update;
  if v_existing.question_id is not null and coalesce(v_existing.policy_id, '') <> '' then
    v_policy_id := v_existing.policy_id;
    v_policy_version := coalesce(v_existing.policy_version, 1);
  else
    v_policy_id := 'theory_auto_default_policy_v2';
    v_policy_version := 2;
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
    'policyId', v_policy_id,
    'policyVersion', v_policy_version
  ));
  v_revision := encode(pg_catalog.sha256(pg_catalog.convert_to(v_body::text, 'UTF8')), 'hex');

  if v_existing.question_id is null then
    insert into public.theory_auto_guides (
      question_id, enabled, answer_kind, maximum, criteria, partial_credit_rules, units, rounding_rule,
      marking_mode, reference_answer, policy_id, policy_version,
      question_version, question_revision, content_revision, approved_revision, approved_by, approved_at, updated_at
    ) values (
      p_question_id, true, 'typed', (v_scheme ->> 'maximum')::numeric, v_criteria, v_custom, v_units, v_rounding,
      v_mode, v_reference, v_policy_id, v_policy_version,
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
        policy_id = v_policy_id,
        policy_version = v_policy_version,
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
      'policyId', v_policy_id,
      'policyVersion', v_policy_version
    )
  );
  return jsonb_build_object(
    'revision', v_revision,
    'questionRevision', v_question_revision,
    'markingMode', v_mode,
    'maximum', (v_scheme ->> 'maximum')::numeric,
    'policyId', v_policy_id,
    'policyVersion', v_policy_version
  );
end;
$$;

revoke all on function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) from public, anon;
grant execute on function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) to authenticated;
alter function public.admin_enable_theory_auto_from_bank(uuid, text, text, text, text) set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Mixed auto/manual release helpers
-- ---------------------------------------------------------------------------

create or replace function public.theory_auto_question_satisfied(p_attempt_question_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  v_scheme := public.theory_assessment_scheme(v_aq.question_snapshot, v_aq.maximum_marks);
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
$$;

revoke all on function public.theory_auto_question_satisfied(uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_question_satisfied(uuid) to service_role;

drop function if exists public.theory_auto_try_release_attempt(uuid, uuid);
drop function if exists public.theory_auto_try_release_attempt(uuid, uuid, uuid);

create or replace function public.theory_auto_try_release_attempt(
  p_attempt_id uuid,
  p_approver uuid,
  p_assume_satisfied uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mark record;
  v_now timestamptz := clock_timestamp();
  v_awarded numeric := 0;
  v_maximum numeric := 0;
  v_percentage numeric;
  v_ready boolean;
  v_approver uuid := p_approver;
begin
  if v_approver is null then
    select g.approved_by into v_approver
    from public.attempt_questions aq
    join public.theory_auto_guides g on g.question_id = aq.question_id
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and g.approved_by is not null
    order by aq.display_order
    limit 1;
  end if;
  if v_approver is null then
    select nullif(job.snapshot #>> '{guide,approvedBy}', '')::uuid into v_approver
    from public.theory_auto_jobs job
    where job.attempt_id = p_attempt_id
      and nullif(job.snapshot #>> '{guide,approvedBy}', '') is not null
    order by job.created_at
    limit 1;
  end if;
  if v_approver is null then
    return false;
  end if;
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_attempt_id and ta.status = 'marked'
  ) then
    return false;
  end if;

  -- Compulsory/optional selection must be complete before any automatic release.
  if not public.student_theory_selection_ready(p_attempt_id) then
    return false;
  end if;

  -- p_assume_satisfied covers the job currently being completed (status not yet successful).
  select not exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and aq.id is distinct from p_assume_satisfied
      and not public.theory_auto_question_satisfied(aq.id)
  ) into v_ready;
  if not v_ready then
    return false;
  end if;

  for v_mark in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
  loop
    v_maximum := v_maximum + (public.theory_assessment_scheme(v_mark.question_snapshot, v_mark.maximum_marks) ->> 'maximum')::numeric;
    v_awarded := v_awarded + coalesce((
      select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_mark.id
    ), 0);
  end loop;
  if v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    return false;
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_approver,
      assessed_at = v_now,
      revision = revision + 1,
      updated_at = v_now
  where attempt_id = p_attempt_id and status = 'in_progress';
  if not found then
    return false;
  end if;
  perform public.admin_write_audit(
    v_approver,
    'auto_release_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'origin', 'automatic'
    )
  );
  return true;
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) to service_role;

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

  -- Current job is about to become successful; treat it as satisfied for readiness.
  if exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_job.attempt_id
      and aq.selected_for_submission
      and aq.id is distinct from p_job.attempt_question_id
      and not public.theory_auto_question_satisfied(aq.id)
  ) then
    return;
  end if;

  v_approver := nullif(p_job.snapshot #>> '{guide,approvedBy}', '')::uuid;
  if v_approver is null then
    select g.approved_by into v_approver
    from public.theory_auto_guides g
    where g.question_id = p_job.question_id and g.approved_by is not null;
  end if;
  if v_approver is null then
    select g.approved_by into v_approver
    from public.theory_auto_jobs job
    join public.theory_auto_guides g on g.question_id = job.question_id
    where job.attempt_id = p_job.attempt_id and g.approved_by is not null
    order by job.created_at
    limit 1;
  end if;
  perform public.theory_auto_try_release_attempt(p_job.attempt_id, v_approver, p_job.attempt_question_id);
end;
$$;

revoke all on function public.theory_auto_apply_success(public.theory_auto_jobs, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) to service_role;

create or replace function public.theory_auto_try_release_attempt(p_attempt_id uuid, p_approver uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.theory_auto_try_release_attempt(p_attempt_id, p_approver, null);
end;
$$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid) to service_role;

-- When a teacher finishes marks for a question, close the auto job and try release.
create or replace function public.theory_auto_resolve_manual_question(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aq public.attempt_questions%rowtype;
  v_scheme jsonb;
  v_target record;
  v_now timestamptz := clock_timestamp();
  v_approver uuid;
begin
  if p_actor is null then
    return;
  end if;
  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_aq.selected_for_submission then
    return;
  end if;
  v_scheme := public.theory_assessment_scheme(v_aq.question_snapshot, v_aq.maximum_marks);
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

  select coalesce(
    nullif((
      select job.snapshot #>> '{guide,approvedBy}'
      from public.theory_auto_jobs job
      where job.attempt_id = p_attempt_id
      order by job.created_at
      limit 1
    ), '')::uuid,
    p_actor
  ) into v_approver;
  perform public.theory_auto_try_release_attempt(p_attempt_id, v_approver, null);
end;
$$;

-- Internal helper only. Teachers reach it through admin_save_theory_assessment_question.
revoke all on function public.theory_auto_resolve_manual_question(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_resolve_manual_question(uuid, uuid, uuid) to service_role;

-- Patch admin_save_theory_assessment_question: after a changed save, resolve manual + try release.
-- Keep the existing body; append the resolve call before the return when changed=true.
create or replace function public.admin_save_theory_assessment_question(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_marks jsonb,
  p_comment text,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if not found or not v_question.selected_for_submission then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_marks is not null and jsonb_typeof(p_marks) <> 'object' then
    raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
  end if;
  if v_comment is not null and char_length(v_comment) > 1000 then
    raise exception 'ASSESSMENT_COMMENT_TOO_LONG' using errcode = '22023';
  end if;

  v_scheme := public.theory_assessment_scheme(v_question.question_snapshot, v_question.maximum_marks);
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
$$;

revoke all on function public.admin_save_theory_assessment_question(uuid, uuid, jsonb, text, bigint) from public, anon;
grant execute on function public.admin_save_theory_assessment_question(uuid, uuid, jsonb, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Audited redispatch: needs_review allowed; refuse manual marks; keep/opt-in policy
-- ---------------------------------------------------------------------------

drop function if exists public.admin_authorise_theory_auto_redispatch(uuid);
drop function if exists public.admin_authorise_theory_auto_redispatch(uuid, text);

create or replace function public.admin_authorise_theory_auto_redispatch(
  p_job_id uuid,
  p_apply_policy_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_job public.theory_auto_jobs%rowtype;
  v_next uuid := gen_random_uuid();
  v_human boolean;
  v_marked boolean;
  v_prev_policy text;
  v_apply text := nullif(btrim(coalesce(p_apply_policy_id, '')), '');
  v_snapshot jsonb;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_job from public.theory_auto_jobs where id = p_job_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.status not in ('unknown', 'confirmed_failure', 'needs_review') then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001';
  end if;
  if v_job.review_reason = 'manual_intervention' or v_job.status = 'resolved_manual' then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001', detail = 'manual_decision';
  end if;
  select exists (
    select 1 from public.theory_assessment_marks m
    where m.attempt_question_id = v_job.attempt_question_id and m.updated_by is not null
  ) into v_human;
  if v_human then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001', detail = 'manual_marks';
  end if;
  select exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = v_job.attempt_id and ta.status = 'marked'
  ) into v_marked;
  if v_marked then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001', detail = 'assessment_marked';
  end if;
  if v_apply is not null and v_apply not in ('theory_auto_default_policy_v1', 'theory_auto_default_policy_v2') then
    raise exception 'AUTO_MARK_REDISPATCH_REFUSED' using errcode = 'P0001', detail = 'policy_id';
  end if;

  v_prev_policy := coalesce(v_job.snapshot #>> '{guide,policyId}', 'theory_auto_default_policy_v1');
  v_snapshot := v_job.snapshot;
  if v_apply is not null then
    -- Explicit opt-in only: refresh frozen policy fields in the job snapshot. Historical ops stay.
    v_snapshot := jsonb_set(v_snapshot, '{guide,policyId}', to_jsonb(v_apply), true);
    v_snapshot := jsonb_set(
      v_snapshot,
      '{guide,policyVersion}',
      to_jsonb(case when v_apply = 'theory_auto_default_policy_v2' then 2 else 1 end),
      true
    );
    v_snapshot := jsonb_set(
      v_snapshot,
      '{guide,effectivePartialCreditRules}',
      to_jsonb(public.theory_auto_default_policy_text_for(v_apply)),
      true
    );
  end if;

  insert into public.theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
  values (v_next, v_job.id, v_job.attempt_question_id, v_job.guide_revision, 'reserved');
  update public.theory_auto_jobs
  set prior_outcomes = prior_outcomes || jsonb_build_array(jsonb_build_object(
        'operationId', operation_id, 'status', status, 'reason', review_reason, 'at', v_now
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
      snapshot = v_snapshot,
      updated_at = v_now
  where id = p_job_id;
  perform public.admin_write_audit(
    v_uid,
    'authorise_theory_auto_redispatch',
    'theory_auto_job',
    p_job_id,
    jsonb_build_object(
      'previousOperationId', v_job.operation_id,
      'operationId', v_next,
      'previousStatus', v_job.status,
      'previousReason', v_job.review_reason,
      'previousPolicyId', v_prev_policy,
      'appliedPolicyId', coalesce(v_apply, v_prev_policy),
      'policyUpgraded', v_apply is not null and v_apply is distinct from v_prev_policy
    )
  );
  return jsonb_build_object(
    'operationId', v_next,
    'policyId', coalesce(v_apply, v_prev_policy),
    'policyUpgraded', v_apply is not null and v_apply is distinct from v_prev_policy
  );
end;
$$;

revoke all on function public.admin_authorise_theory_auto_redispatch(uuid, text) from public, anon;
grant execute on function public.admin_authorise_theory_auto_redispatch(uuid, text) to authenticated;
alter function public.admin_authorise_theory_auto_redispatch(uuid, text) set lock_timeout = '5s';

-- Compatibility wrapper: single-arg form keeps the frozen snapshot policy.
create or replace function public.admin_authorise_theory_auto_redispatch(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.admin_authorise_theory_auto_redispatch(p_job_id, null);
end;
$$;

revoke all on function public.admin_authorise_theory_auto_redispatch(uuid) from public, anon;
grant execute on function public.admin_authorise_theory_auto_redispatch(uuid) to authenticated;
alter function public.admin_authorise_theory_auto_redispatch(uuid) set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Student auto-state: separate queued / marking / completed / review counts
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
  v_queued integer := 0;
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
    elsif v_state = 'queued' then v_queued := v_queued + 1;
    elsif v_state = 'marking' then v_marking := v_marking + 1;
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
    when v_marked or (v_completed = v_submitted and v_queued = 0 and v_marking = 0 and v_review = 0) then 'complete'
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
$$;

revoke all on function public.student_theory_auto_state(uuid) from public, anon;
grant execute on function public.student_theory_auto_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Explicit audited upgrade of an existing guide to policy v2 (future jobs only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_upgrade_theory_auto_policy_to_v2(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_guide public.theory_auto_guides%rowtype;
  v_prev_id text;
  v_prev_version integer;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_guide from public.theory_auto_guides where question_id = p_question_id for update;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_prev_id := coalesce(v_guide.policy_id, 'theory_auto_default_policy_v1');
  v_prev_version := coalesce(v_guide.policy_version, 1);
  if v_prev_id = 'theory_auto_default_policy_v2' and v_prev_version >= 2 then
    return jsonb_build_object(
      'ok', true,
      'skipped', true,
      'policyId', v_prev_id,
      'policyVersion', v_prev_version,
      'previousPolicyId', v_prev_id,
      'previousPolicyVersion', v_prev_version
    );
  end if;

  update public.theory_auto_guides
  set policy_id = 'theory_auto_default_policy_v2',
      policy_version = 2,
      updated_at = v_now
  where question_id = p_question_id;

  -- Historical job snapshots and assessment marks are intentionally untouched.
  perform public.admin_write_audit(
    v_uid,
    'upgrade_theory_auto_policy',
    'question',
    p_question_id,
    jsonb_build_object(
      'previousPolicyId', v_prev_id,
      'previousPolicyVersion', v_prev_version,
      'policyId', 'theory_auto_default_policy_v2',
      'policyVersion', 2,
      'scope', 'future_submissions'
    )
  );
  return jsonb_build_object(
    'ok', true,
    'skipped', false,
    'policyId', 'theory_auto_default_policy_v2',
    'policyVersion', 2,
    'previousPolicyId', v_prev_id,
    'previousPolicyVersion', v_prev_version
  );
end;
$$;

revoke all on function public.admin_upgrade_theory_auto_policy_to_v2(uuid) from public, anon;
grant execute on function public.admin_upgrade_theory_auto_policy_to_v2(uuid) to authenticated;
alter function public.admin_upgrade_theory_auto_policy_to_v2(uuid) set lock_timeout = '5s';
