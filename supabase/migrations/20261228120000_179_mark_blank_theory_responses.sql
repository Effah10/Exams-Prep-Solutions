-- Validate stored typed responses once, before blank detection or guide selection.
create function public.theory_auto_responses_valid(p_responses jsonb, p_snapshot jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select jsonb_typeof(coalesce(p_responses, '{}'::jsonb)) = 'object'
    and not exists (
      select 1
      from jsonb_each(case when jsonb_typeof(p_responses) = 'object'
        then p_responses else '{}'::jsonb end) entry
      where jsonb_typeof(entry.value) <> 'object'
        or jsonb_typeof(entry.value->'text') is distinct from 'string'
        or char_length(entry.value->>'text') > 20000
        or (entry.value - 'text' - 'revision' - 'savedAt') <> '{}'::jsonb
        or (entry.value ? 'revision' and jsonb_typeof(entry.value->'revision') <> 'number')
        or (entry.value ? 'savedAt' and jsonb_typeof(entry.value->'savedAt') <> 'string')
        or not exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(p_snapshot->'nodes') = 'array'
            then p_snapshot->'nodes' else '[]'::jsonb end) node
          where node->>'key' = entry.key and node->'answerable' = 'true'::jsonb
        )
    );
$$;
revoke all on function public.theory_auto_responses_valid(jsonb, jsonb) from public, anon, authenticated;

create function public.theory_auto_freeze_reference(p_question_id uuid, p_model text)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  v_reference jsonb;
  v_count integer;
  v_approved integer;
  v_invalid integer;
  v_size integer;
begin
  select count(*), count(*) filter (where approval_status = 'approved'),
    count(*) filter (where approval_status = 'approved' and
      coalesce(char_length(t.text), 0) not between 1 and 20000),
    sum(char_length(t.text)) filter (where approval_status = 'approved')
  into v_count, v_approved, v_invalid, v_size
  from public.theory_suggested_solutions sol
  cross join lateral (select btrim(public.theory_auto_suggestion_plain_text(sol.working_content)) as text) t
  where sol.question_id = p_question_id;

  if v_invalid > 0 or v_size + greatest(v_approved - 1, 0) * 2 > 20000 then
    return jsonb_build_object('ok', false, 'issue', 'invalid_reference');
  end if;
  if exists (
    select 1 from public.theory_suggested_solutions sol
    where sol.question_id = p_question_id and sol.approval_status = 'approved' and sol.part_id is not null
    group by sol.part_id having count(distinct sol.working_content) > 1
  ) then
    return jsonb_build_object('ok', false, 'issue', 'conflicting_reference');
  end if;

  v_reference := public.theory_auto_resolve_reference(p_question_id);
  if v_reference->'ok' = 'true'::jsonb then return v_reference; end if;
  if v_count = 0 and nullif(btrim(p_model), '') is null then
    return jsonb_build_object('ok', false, 'issue', 'reference_absent');
  end if;
  return jsonb_build_object('ok', false, 'issue',
    case when v_reference->>'issue' = 'answer_not_approved' then 'answer_not_approved' else 'invalid_reference' end);
end;
$$;
revoke all on function public.theory_auto_freeze_reference(uuid, text) from public, anon, authenticated;

-- Private marking material must never be embedded in the student-visible snapshot.
create table public.theory_attempt_marking_inputs (
  attempt_question_id uuid primary key references public.attempt_questions(id) on delete cascade,
  question_revision text not null,
  scheme jsonb not null,
  guide jsonb,
  has_explicit_guide boolean not null,
  reference jsonb not null
);
alter table public.theory_attempt_marking_inputs enable row level security;
revoke all on public.theory_attempt_marking_inputs from public, anon, authenticated;

create function public.freeze_theory_attempt_marking_input()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_question public.questions%rowtype;
  v_guide public.theory_auto_guides%rowtype;
  v_revision text;
  v_snapshot_revision text;
begin
  select * into v_question from public.questions where id = new.question_id;
  if not found or v_question.question_type <> 'theory' then return new; end if;
  v_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version,
    public.theory_delivery_nodes(new.question_id));
  v_snapshot_revision := public.theory_auto_content_revision(new.question_snapshot->>'questionText',
    nullif(new.question_snapshot->>'version', '')::integer, new.question_snapshot->'nodes');
  select * into v_guide from public.theory_auto_guides where question_id = new.question_id;
  insert into public.theory_attempt_marking_inputs (
    attempt_question_id, question_revision, scheme, guide, has_explicit_guide, reference
  ) values (
    new.id, v_revision, public.theory_assessment_scheme(new.question_snapshot, new.maximum_marks),
    case when v_guide.enabled and v_guide.approved_revision = v_guide.content_revision
      and v_guide.answer_kind = 'typed' then to_jsonb(v_guide) end,
    v_guide.question_id is not null,
    case when v_revision = v_snapshot_revision then public.theory_auto_freeze_reference(new.question_id, v_question.model_answer)
      else jsonb_build_object('ok', false, 'issue', 'question_changed') end
  );
  return new;
end;
$$;
revoke all on function public.freeze_theory_attempt_marking_input() from public, anon, authenticated;
create trigger freeze_theory_attempt_marking_input
after insert on public.attempt_questions for each row
execute function public.freeze_theory_attempt_marking_input();

-- Mark selected blank theory responses at submission without dispatching a provider.
-- Keep the existing assessment release and moderation requirements.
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
  v_blank boolean;
  v_response_valid boolean;
  v_allocation_valid boolean;
  v_zero jsonb;
  v_job public.theory_auto_jobs%rowtype;
  v_reference jsonb;
  v_default_guide jsonb;
  v_default_criteria jsonb;
  v_input public.theory_attempt_marking_inputs%rowtype;
  v_part record;
  v_part_sum numeric;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or not public.theory_marking_attempt_eligible(v_attempt) then
    return 0;
  end if;
  if v_attempt.status not in ('submitted', 'auto_submitted')
      or exists (select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked') then
    return 0;
  end if;

  for v_row in
    select aq.id, aq.question_id, aq.question_snapshot, aq.maximum_marks, aa.theory_responses
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot->>'questionType' = 'theory'
    order by aq.display_order
  loop
    v_reason := null;
    v_default_guide := null;
    v_guide := null;
    select * into v_input from public.theory_attempt_marking_inputs where attempt_question_id = v_row.id;
    if found then
      v_guide := jsonb_populate_record(null::public.theory_auto_guides, v_input.guide);
      v_scheme := v_input.scheme;
      v_live_revision := v_input.question_revision;
    else
      select * into v_guide from public.theory_auto_guides g
      where g.question_id = v_row.question_id and g.enabled = true and g.approved_revision = g.content_revision and g.answer_kind = 'typed';
      select * into v_question from public.questions where id = v_row.question_id;
      v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
      v_live_revision := public.theory_auto_content_revision(v_question.question_text, v_question.version, public.theory_delivery_nodes(v_row.question_id));
    end if;
    -- Only a known typed response shape may be treated as blank. Unknown media
    -- or malformed responses must continue through the existing review path.
    select coalesce(v_scheme->>'mode' in ('whole', 'parts'), false)
      and count(*) > 0
      and count(distinct target->>'key') = count(*)
      and bool_and((target->>'maximum')::numeric > 0)
      and sum((target->>'maximum')::numeric) = (v_scheme->>'maximum')::numeric
    into v_allocation_valid
    from jsonb_array_elements(coalesce(v_scheme->'targets', '[]'::jsonb)) target;
    v_response_valid := public.theory_auto_responses_valid(v_row.theory_responses, v_row.question_snapshot);
    v_blank := false;
    if v_response_valid then
      v_blank := not exists (
        select 1 from jsonb_each(coalesce(v_row.theory_responses, '{}'::jsonb)) entry
        where entry.value->>'text' ~ '[^[:space:]]'
      );
    end if;
    if v_blank and v_allocation_valid
        and not exists (select 1 from public.theory_auto_jobs where attempt_question_id = v_row.id and status <> 'superseded')
        and not exists (select 1 from public.theory_assessment_marks where attempt_question_id = v_row.id)
        and not exists (select 1 from public.theory_assessment_questions where attempt_question_id = v_row.id) then
      select jsonb_build_object(
        'nodeMarks', jsonb_object_agg(target->>'key', 0),
        'awardedTotal', 0, 'maximumTotal', (v_scheme->>'maximum')::numeric
      ) into v_zero from jsonb_array_elements(v_scheme->'targets') target;
      v_operation := gen_random_uuid();
      insert into public.theory_auto_jobs (
        operation_id, attempt_id, attempt_question_id, question_id, guide_revision,
        snapshot, status, result, awarded_total, maximum_total
      ) values (
        v_operation, p_attempt_id, v_row.id, v_row.question_id, repeat('0', 64),
        jsonb_build_object('scheme', v_scheme, 'zeroReason', 'unanswered'),
        'successful', v_zero, 0, (v_scheme->>'maximum')::numeric
      )
      on conflict (attempt_question_id, guide_revision) do nothing
      returning * into v_job;
      if found then
        insert into public.theory_auto_operations (
          id, job_id, attempt_question_id, guide_revision, status, completed_at, outcome
        ) values (v_operation, v_job.id, v_row.id, v_job.guide_revision, 'successful', clock_timestamp(),
          jsonb_build_object('reason', 'unanswered', 'providerCalled', false));
        perform public.theory_auto_apply_success(v_job, v_zero);
        v_count := v_count + 1;
      end if;
      continue;
    end if;
    if v_blank and exists (select 1 from public.theory_auto_jobs where attempt_question_id = v_row.id) then
      continue;
    end if;
    v_snapshot_revision := public.theory_auto_content_revision(
      v_row.question_snapshot ->> 'questionText',
      nullif(v_row.question_snapshot ->> 'version', '')::integer,
      v_row.question_snapshot -> 'nodes'
    );
    if not v_response_valid then
      v_reason := 'unsupported_answer';
      v_revision := coalesce(v_guide.content_revision, 'none');
    elsif not v_allocation_valid then
      v_reason := 'allocation_mismatch';
      v_revision := coalesce(v_guide.content_revision, 'none');
    elsif v_guide.question_id is null
        and v_input.attempt_question_id is not null and not v_input.has_explicit_guide
        and v_live_revision is not null and v_snapshot_revision = v_live_revision
        and v_scheme->>'mode' in ('whole', 'parts')
        and (v_scheme->>'maximum')::numeric > 0
    then
      v_reference := v_input.reference;
      if v_reference->'ok' = 'true'::jsonb or v_reference->>'issue' = 'reference_absent' then
        -- The allocation is frozen per answerable node. The provider can assess
        -- correctness within it but cannot create new scoring targets.
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', 'part-' || ordinality,
          'partKey', target->>'key',
          'text', 'Assess this part using the frozen question and available marking reference.',
          'marks', (target->>'maximum')::numeric,
          'alternatives', '[]'::jsonb
        ) order by ordinality), '[]'::jsonb)
        into v_default_criteria
        from jsonb_array_elements(v_scheme->'targets') with ordinality as nodes(target, ordinality);
        v_default_guide := jsonb_build_object(
          'maximum', (v_scheme->>'maximum')::numeric,
          'criteria', v_default_criteria,
          'markingMode', 'criteria',
          'referenceAnswer', v_reference->>'referenceAnswer',
          'referenceSource', coalesce(v_reference->>'source', 'provisional'),
          'effectivePartialCreditRules', public.theory_auto_default_policy_text_for('theory_auto_default_policy_v2'),
          'policyId', 'theory_auto_default_policy_v2',
          'policyVersion', 2
        );
        if cardinality(public.theory_auto_criteria_problems((v_scheme->>'maximum')::numeric, v_default_criteria)) > 0 then
          v_default_guide := null;
          v_reason := 'allocation_mismatch';
          v_revision := 'none';
        else
          v_revision := encode(extensions.digest(convert_to(v_default_guide::text, 'UTF8'), 'sha256'), 'hex');
          v_default_guide := v_default_guide || jsonb_build_object('revision', v_revision);
        end if;
      else
        v_reason := coalesce(v_reference->>'issue', 'invalid_reference');
        v_revision := 'none';
      end if;
    elsif v_guide.question_id is null then
      v_reason := 'missing_or_unapproved_guide';
      v_revision := 'none';
    elsif v_guide.question_revision is distinct from v_live_revision
       or v_guide.question_revision is distinct from v_snapshot_revision then
      v_reason := 'question_changed';
      v_revision := v_guide.content_revision;
    elsif (v_scheme ->> 'mode') in ('unconfigured', 'conflict') or (v_scheme ->> 'maximum')::numeric is distinct from v_guide.maximum then
      v_reason := 'allocation_mismatch';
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
      'workerVersion', 2,
      'questionSnapshot', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'scheme', v_scheme,
      'guide', coalesce(v_default_guide,
        case when v_guide.question_id is null then null else public.theory_auto_guide_snapshot(v_guide) end)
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

-- Preserve existing human attribution. New automatic releases use a system ledger.
alter table public.theory_assessments add column released_automatically boolean not null default false;

alter table public.theory_assessments drop constraint theory_assessments_check;
alter table public.theory_assessments add constraint theory_assessments_release_state_check check (
  (status = 'in_progress' and awarded_total is null and maximum_total is null and percentage is null
    and assessed_by is null and assessed_at is null and not released_automatically)
  or (status = 'marked' and awarded_total is not null and maximum_total is not null and percentage is not null
    and assessed_at is not null and (released_automatically = (assessed_by is null)))
);

create table public.theory_automatic_releases (
  attempt_id uuid primary key references public.theory_assessments(attempt_id) on delete cascade,
  awarded_total numeric(8, 2) not null,
  maximum_total numeric(8, 2) not null,
  released_at timestamptz not null,
  check (maximum_total > 0 and awarded_total between 0 and maximum_total)
);
alter table public.theory_automatic_releases enable row level security;
revoke all on public.theory_automatic_releases from public, anon, authenticated;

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
  v_scheme jsonb;
  v_human uuid;
begin
  -- Serialize release with the existing submission and moderation paths.
  perform 1 from public.exam_attempts
  where id = p_attempt_id and status in ('submitted', 'auto_submitted') for update;
  if not found then return false; end if;
  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = p_attempt_id and ta.status = 'marked'
  ) then
    return false;
  end if;

  -- Compulsory/optional selection must be complete before any automatic release.
  if exists (
    select 1 from public.exam_attempts a where a.id = p_attempt_id and (
      (a.practice_setup->>'questionType' = 'theory' and not public.student_theory_selection_ready(a.id))
      or (a.paper_snapshot->>'mixedTheorySelectionVersion' = '1' and exists (
        select 1
        from jsonb_array_elements(public.mixed_theory_selection_sections(a.paper_snapshot)) s(section)
        where (s.section->>'pick')::integer is distinct from (
          select count(*)::integer from public.attempt_questions aq
          where aq.attempt_id = a.id and aq.selected_for_submission
            and aq.question_snapshot->>'questionType' = 'theory'
            and (s.section->'questionIds') ? aq.question_id::text
        )
      ))
    )
  ) then
    return false;
  end if;

  -- p_assume_satisfied covers the job currently being completed (status not yet successful).
  select not exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and aq.question_snapshot->>'questionType' = 'theory'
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
      and aq.question_snapshot->>'questionType' = 'theory'
  loop
    v_scheme := public.theory_assessment_scheme(v_mark.question_snapshot, v_mark.maximum_marks);
    if coalesce(v_scheme->>'mode', 'unconfigured') in ('unconfigured', 'conflict')
        or coalesce((v_scheme->>'maximum')::numeric, 0) <= 0
        or jsonb_array_length(coalesce(v_scheme->'targets', '[]'::jsonb)) = 0
        or exists (
          select 1 from jsonb_array_elements(v_scheme->'targets') target
          left join public.theory_assessment_marks m
            on m.attempt_question_id = v_mark.id and m.node_key = target->>'key'
          where m.marks_awarded is null or m.marks_awarded < 0
            or m.marks_awarded > (target->>'maximum')::numeric
        )
        or exists (
          select 1 from public.theory_assessment_marks m
          where m.attempt_question_id = v_mark.id
            and not exists (select 1 from jsonb_array_elements(v_scheme->'targets') target where target->>'key' = m.node_key)
        ) then
      return false;
    end if;
    v_maximum := v_maximum + (v_scheme->>'maximum')::numeric;
    v_awarded := v_awarded + coalesce((
      select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_mark.id
    ), 0);
  end loop;
  if v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    return false;
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);
  -- Approved-guide ownership alone does not constitute human marking.
  select m.updated_by into v_human
  from public.theory_assessment_marks m
  join public.attempt_questions aq on aq.id = m.attempt_question_id
  where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot->>'questionType' = 'theory' and m.updated_by is not null
  order by coalesce(m.updated_by = p_approver, false) desc, m.updated_at desc, m.updated_by
  limit 1;

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_human,
      released_automatically = v_human is null,
      assessed_at = v_now,
      revision = revision + 1,
      updated_at = v_now
  where attempt_id = p_attempt_id and status = 'in_progress';
  if not found then
    return false;
  end if;
  insert into public.theory_automatic_releases (attempt_id, awarded_total, maximum_total, released_at)
  values (p_attempt_id, v_awarded, v_maximum, v_now);
  perform public.ranking_sync_theory_scores(p_attempt_id);
  perform public.ranking_try_record(p_attempt_id);
  return true;
end;
$$;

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
  if v_attempt.status not in ('submitted', 'auto_submitted') then return null; end if;
  if not public.theory_marking_attempt_eligible(v_attempt) then
    return null;
  end if;
  select status = 'marked' into v_marked from public.theory_assessments where attempt_id = p_attempt_id;

  for v_row in
    select aq.id as attempt_question_id, aq.question_snapshot, aq.maximum_marks, job.status, job.reference_source
    from public.attempt_questions aq
    left join lateral (
      select j.status, j.snapshot #>> '{guide,referenceSource}' as reference_source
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
$$;

revoke all on function public.student_theory_auto_state(uuid) from public, anon;
grant execute on function public.student_theory_auto_state(uuid) to authenticated;

-- Explicit recovery only for entirely blank, unmarked attempts with no
-- dispatched provider calls. Preserve prior job records for audit.
create function public.admin_recover_blank_theory_assessment(p_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  perform 1 from public.exam_attempts where id = p_attempt_id
    and status in ('submitted', 'auto_submitted')
    and practice_setup->>'questionType' = 'theory' for update;
  if not found or exists (
    select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked'
  ) or exists (
    select 1 from public.theory_assessment_marks m join public.attempt_questions aq on aq.id = m.attempt_question_id
    where aq.attempt_id = p_attempt_id
  ) or exists (
    select 1 from public.theory_assessment_questions where attempt_id = p_attempt_id
  ) then
    raise exception 'AUTO_RECOVERY_INELIGIBLE' using errcode = 'P0001';
  end if;
  perform 1 from public.theory_auto_jobs where attempt_id = p_attempt_id order by id for update;
  if exists (
    select 1 from public.theory_auto_jobs where attempt_id = p_attempt_id
      and (status <> 'needs_review' or dispatched_at is not null)
  ) or exists (
    select 1 from public.attempt_questions aq
    join public.attempt_answers a on a.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
      and aq.question_snapshot->>'questionType' = 'theory'
      and (
        not public.theory_auto_responses_valid(a.theory_responses, aq.question_snapshot)
        or exists (
          select 1 from jsonb_each(case when jsonb_typeof(a.theory_responses) = 'object'
            then a.theory_responses else '{}'::jsonb end) entry
          where entry.value->>'text' ~ '[^[:space:]]'
        )
      )
  ) then
    raise exception 'AUTO_RECOVERY_INELIGIBLE' using errcode = 'P0001';
  end if;
  update public.theory_auto_jobs set status = 'superseded', updated_at = now() where attempt_id = p_attempt_id;
  perform public.theory_auto_enqueue_attempt(p_attempt_id);
  if not exists (
    select 1 from public.theory_assessments where attempt_id = p_attempt_id and status = 'marked'
      and released_automatically and awarded_total = 0
  ) then
    raise exception 'AUTO_RECOVERY_INELIGIBLE' using errcode = 'P0001';
  end if;
  perform public.admin_write_audit(v_actor, 'recover_blank_theory_assessment', 'exam_attempt',
    p_attempt_id, jsonb_build_object('origin', 'deterministic_blank'));
  return true;
end;
$$;
revoke all on function public.admin_recover_blank_theory_assessment(uuid) from public, anon;
grant execute on function public.admin_recover_blank_theory_assessment(uuid) to authenticated;

create or replace function public.theory_auto_apply_success(p_job public.theory_auto_jobs, p_result jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mark record;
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

  -- Centralize readiness and attribution in the assessment release function.
  perform public.theory_auto_try_release_attempt(p_job.attempt_id, null, p_job.attempt_question_id);
end;
$$;

-- Section B may close in a separate update after the status transition.
create or replace function public.theory_auto_enqueue_on_submit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.theory_marking_attempt_eligible(new)
     and not public.theory_marking_attempt_eligible(old) then
    perform public.theory_auto_enqueue_attempt(new.id);
  end if;
  return new;
end;
$$;

drop trigger theory_auto_enqueue_on_submit on public.exam_attempts;
create trigger theory_auto_enqueue_on_submit
after update of status, active_section, section_b_closed_at on public.exam_attempts
for each row execute function public.theory_auto_enqueue_on_submit();

-- Legacy application instances keep claiming legacy jobs only.
create or replace function public.theory_auto_claim_jobs_for_version(p_worker text, p_limit integer, p_version integer)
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
      and coalesce(snapshot->'workerVersion', '1'::jsonb) in ('1'::jsonb, to_jsonb(p_version))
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

revoke all on function public.theory_auto_claim_jobs_for_version(text, integer, integer) from public, anon, authenticated;
alter function public.theory_auto_claim_jobs_for_version(text, integer, integer) set lock_timeout = '5s';

create or replace function public.theory_auto_claim_jobs(p_worker text, p_limit integer)
returns jsonb language sql security definer set search_path = ''
as $$ select public.theory_auto_claim_jobs_for_version(p_worker, p_limit, 1); $$;

create function public.theory_auto_claim_jobs_v2(p_worker text, p_limit integer)
returns jsonb language sql security definer set search_path = ''
as $$ select public.theory_auto_claim_jobs_for_version(p_worker, p_limit, 2); $$;
revoke all on function public.theory_auto_claim_jobs_v2(text, integer) from public, anon, authenticated;
grant execute on function public.theory_auto_claim_jobs_v2(text, integer) to service_role;
