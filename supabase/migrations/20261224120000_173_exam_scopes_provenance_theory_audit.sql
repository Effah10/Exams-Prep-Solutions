-- Examination provenance, section-only starts for mixed papers and a theory structure audit.
--
-- Additive only:
--   * exam_papers.source_classification (nullable; existing rows keep their behaviour)
--   * automatic Full exam pairing needs a confirmed session and matching provenance
--   * mixed papers can be started as Objective only or Theory only practice
--   * section-only attempts and practice-classified papers never enter official rankings
--   * a read-only report of theory structure problems for staff review

-- ---------------------------------------------------------------------------
-- 1. Provenance
-- ---------------------------------------------------------------------------
--   'official_past_paper'   reproduced from an examining body's published paper
--   'practice_adaptation'   modelled on an official paper but edited or reconstructed
--   'independent_practice'  original practice material written for EPS
--   null                    not yet recorded (legacy rows)
alter table public.exam_papers
  add column if not exists source_classification text;
alter table public.exam_papers drop constraint if exists exam_papers_source_classification_check;
alter table public.exam_papers
  add constraint exam_papers_source_classification_check
  check (
    source_classification is null
    or source_classification in ('official_past_paper', 'practice_adaptation', 'independent_practice')
  );

comment on column public.exam_papers.source_classification is
  'Provenance of the paper. Practice adaptations and independent practice sets are never official rankings material.';

create or replace function public.exam_paper_is_practice_material(p_classification text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_classification, '') in ('practice_adaptation', 'independent_practice');
$$;

revoke all on function public.exam_paper_is_practice_material(text) from public, anon;
grant execute on function public.exam_paper_is_practice_material(text) to authenticated;

create or replace function public.admin_set_exam_paper_source_classification(
  p_paper_ids uuid[],
  p_classification text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_value text := nullif(trim(p_classification), '');
  v_ids uuid[];
  v_paper public.exam_papers%rowtype;
  v_updated integer := 0;
  v_unchanged integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_value is null
     or v_value not in ('official_past_paper', 'practice_adaptation', 'independent_practice') then
    raise exception 'PAPER_SOURCE_INVALID' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct id), '{}'::uuid[]) into v_ids
  from unnest(coalesce(p_paper_ids, '{}'::uuid[])) id
  where id is not null;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 100 then
    raise exception 'PAPER_SELECTION_INVALID' using errcode = '22023';
  end if;
  if (select count(*) from public.exam_papers where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1 from public.exam_papers where id = any (v_ids) order by id for update;

  if exists (select 1 from public.exam_papers where id = any (v_ids) and status = 'archived') then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.exam_papers
    where id = any (v_ids) and status = 'published'
      and source_classification is distinct from v_value
  ) and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  for v_paper in select * from public.exam_papers where id = any (v_ids) order by id loop
    if v_paper.source_classification is not distinct from v_value then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;
    update public.exam_papers
    set source_classification = v_value, updated_by = v_uid, updated_at = now()
    where id = v_paper.id;
    v_updated := v_updated + 1;
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid,
      'exam_paper_source_classified',
      'exam_papers',
      v_paper.id,
      jsonb_build_object('from', v_paper.source_classification, 'to', v_value, 'status', v_paper.status)
    );
  end loop;

  return jsonb_build_object('updated', v_updated, 'unchanged', v_unchanged);
end;
$$;

revoke all on function public.admin_set_exam_paper_source_classification(uuid[], text) from public, anon;
grant execute on function public.admin_set_exam_paper_source_classification(uuid[], text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Full exam pairing
-- ---------------------------------------------------------------------------
create or replace function public.student_full_exam_pair_valid(
  p_objective_paper_id uuid,
  p_theory_paper_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_obj public.exam_papers%rowtype;
  v_th public.exam_papers%rowtype;
  v_key text;
  v_obj_count integer;
  v_th_count integer;
begin
  if p_objective_paper_id is null or p_theory_paper_id is null
     or p_objective_paper_id = p_theory_paper_id then
    return false;
  end if;
  select * into v_obj from public.exam_papers where id = p_objective_paper_id;
  if not found then return false; end if;
  select * into v_th from public.exam_papers where id = p_theory_paper_id;
  if not found then return false; end if;
  if v_obj.paper_type is distinct from 'objective'
     or v_th.paper_type is distinct from 'theory'
     or v_obj.status is distinct from 'published'
     or v_th.status is distinct from 'published'
     or v_obj.subject_id is distinct from v_th.subject_id then
    return false;
  end if;
  if public.student_past_paper_reason(p_objective_paper_id) is not null
     or public.student_past_paper_reason(p_theory_paper_id) is not null then
    return false;
  end if;

  -- 1) Explicit staff pairing wins, but never across two different recorded sessions.
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
      and p.theory_paper_id = p_theory_paper_id
  ) then
    return v_obj.session is not distinct from v_th.session;
  end if;

  -- 2) Reject conflicting staff pairings (either side already staff-paired elsewhere).
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
       or p.theory_paper_id = p_theory_paper_id
  ) then
    return false;
  end if;

  -- 3) Auto-pair only when the fingerprint match is unique in both directions
  --    among published startable papers that are not already staff-paired.
  --    An unconfirmed session is not evidence that two papers come from the same sitting.
  if v_obj.year is null or v_th.year is null or v_obj.year is distinct from v_th.year then
    return false;
  end if;
  if nullif(trim(coalesce(v_obj.session, '')), '') is null
     or nullif(trim(coalesce(v_th.session, '')), '') is null then
    return false;
  end if;
  if v_obj.source_classification is distinct from v_th.source_classification then
    return false;
  end if;
  v_key := v_obj.subject_id::text || '|' || v_obj.year::text || '|' ||
           lower(trim(coalesce(v_obj.exam_body, ''))) || '|' ||
           lower(trim(coalesce(v_obj.examination, ''))) || '|' ||
           lower(trim(coalesce(v_obj.session, ''))) || '|' ||
           lower(trim(coalesce(v_obj.country_code, '')));
  if v_key is distinct from (
       v_th.subject_id::text || '|' || v_th.year::text || '|' ||
       lower(trim(coalesce(v_th.exam_body, ''))) || '|' ||
       lower(trim(coalesce(v_th.examination, ''))) || '|' ||
       lower(trim(coalesce(v_th.session, ''))) || '|' ||
       lower(trim(coalesce(v_th.country_code, '')))
     ) then
    return false;
  end if;

  select count(*)::integer into v_obj_count
  from public.exam_papers o
  where o.status = 'published'
    and o.paper_type = 'objective'
    and o.subject_id = v_obj.subject_id
    and o.year = v_obj.year
    and lower(trim(coalesce(o.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(o.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(o.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(o.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and o.source_classification is not distinct from v_obj.source_classification
    and public.student_past_paper_reason(o.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = o.id or p.theory_paper_id = o.id
    );

  select count(*)::integer into v_th_count
  from public.exam_papers t
  where t.status = 'published'
    and t.paper_type = 'theory'
    and t.subject_id = v_obj.subject_id
    and t.year = v_obj.year
    and lower(trim(coalesce(t.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(t.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(t.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(t.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and t.source_classification is not distinct from v_obj.source_classification
    and public.student_past_paper_reason(t.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = t.id or p.theory_paper_id = t.id
    );

  return v_obj_count = 1 and v_th_count = 1;
end;
$$;

revoke all on function public.student_full_exam_pair_valid(uuid, uuid) from public, anon;
grant execute on function public.student_full_exam_pair_valid(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Start: optional Objective only / Theory only scope for timed mixed papers
-- ---------------------------------------------------------------------------
-- The 3-argument form is replaced by a 4-argument form whose new argument has a
-- default, so existing named-argument calls keep working.
drop function if exists public.student_start_past_paper(uuid, uuid, uuid);

create or replace function public.student_start_past_paper(
  p_paper_id uuid,
  p_client_request_id uuid,
  p_follow_on_theory_paper_id uuid default null,
  p_scope text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_paper public.exam_papers%rowtype;
  v_theory public.exam_papers%rowtype;
  v_reason text;
  v_started timestamptz := clock_timestamp();
  v_attempt uuid;
  v_row record;
  v_order integer := 0;
  v_ids uuid[] := '{}';
  v_ids_now uuid[] := '{}';
  v_type text;
  v_sectioned boolean := false;
  v_paired boolean := false;
  v_follow_on uuid := null;
  v_expires timestamptz;
  v_a_mins integer;
  v_b_mins integer;
  v_scope text := nullif(lower(trim(coalesce(p_scope, ''))), '');
  v_scope_mins integer;
  v_count integer;
  v_duration integer;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  if v_scope is not null
     and (v_scope not in ('objective', 'theory') or p_follow_on_theory_paper_id is not null) then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select id into v_existing
  from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return public.student_learning_payload(v_existing);
  end if;

  select array_agg(epq.question_id order by epq.question_id) into v_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_ids := coalesce(v_ids, '{}'::uuid[]);
  perform 1 from public.questions where id = any(v_ids) order by id for update;
  perform 1 from public.theory_question_parts where question_id = any(v_ids) order by id for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(epq.question_id order by epq.question_id), '{}'::uuid[])
    into v_ids_now
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  if v_ids_now is distinct from v_ids then
    raise exception 'LEARNING_PAPER_CHANGED' using errcode = 'P0001';
  end if;

  v_reason := public.student_past_paper_reason(p_paper_id);
  if v_reason is not null then
    raise exception 'LEARNING_PAPER_%', upper(v_reason) using errcode = 'P0002';
  end if;

  v_count := cardinality(v_ids);

  if v_scope is not null then
    -- Section-only practice on a mixed paper uses that section's own time limit.
    if v_paper.paper_type is distinct from 'mixed' then
      raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
    end if;
    v_scope_mins := case
      when v_scope = 'objective' then v_paper.section_a_duration_minutes
      else v_paper.section_b_duration_minutes
    end;
    if not public.exam_paper_is_sectioned(v_paper) or v_scope_mins is null then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    select count(*)::integer into v_count
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
      and (case when q.question_type = 'theory' then 'theory' else 'objective' end) = v_scope;
    if v_count = 0 then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
  elsif p_follow_on_theory_paper_id is not null then
    -- Atomic paired full exam: Objective + validated Theory in one sectioned attempt.
    if v_paper.paper_type is distinct from 'objective' then
      raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
    end if;
    if not public.student_full_exam_pair_valid(p_paper_id, p_follow_on_theory_paper_id) then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    select * into v_theory from public.exam_papers where id = p_follow_on_theory_paper_id;
    if v_theory.duration_minutes is null or v_paper.duration_minutes is null then
      raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
    end if;
    v_paired := true;
    v_follow_on := p_follow_on_theory_paper_id;
    v_sectioned := true;
    v_a_mins := v_paper.duration_minutes;
    v_b_mins := v_theory.duration_minutes;
  else
    -- Objective-only and theory unchanged; native mixed sectioned only when staff set A/B split.
    v_sectioned := public.exam_paper_is_sectioned(v_paper);
    if v_sectioned then
      v_a_mins := v_paper.section_a_duration_minutes;
      v_b_mins := v_paper.section_b_duration_minutes;
    end if;
  end if;

  v_started := clock_timestamp();
  v_type := case
    when v_scope is not null then v_scope
    when v_paired then 'mixed'
    when v_paper.paper_type = 'theory' then 'theory'
    when v_paper.paper_type = 'mixed' then 'mixed'
    else 'objective'
  end;
  v_duration := case
    when v_scope is not null then v_scope_mins
    when v_paired then coalesce(v_a_mins, 0) + coalesce(v_b_mins, 0)
    else v_paper.duration_minutes
  end;
  v_expires := case
    when v_sectioned then v_started + make_interval(mins => v_a_mins)
    when v_scope is not null then v_started + make_interval(mins => v_scope_mins)
    else v_started + make_interval(mins => v_paper.duration_minutes)
  end;

  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup,
    section_mode, active_section, section_a_expires_at, section_b_expires_at,
    section_a_duration_minutes, section_b_duration_minutes, follow_on_paper_id
  ) values (
    v_uid, v_paper.subject_id, 'practice', 'past_paper', 'in_progress', p_client_request_id,
    v_started, v_expires, p_paper_id,
    jsonb_strip_nulls(jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', case
        when v_scope is not null then v_scope
        when v_paired then 'mixed'
        else v_paper.paper_type::text
      end,
      'durationMinutes', v_duration,
      'instructions', v_paper.instructions,
      'questionCount', v_count,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', v_count
        ))
        else null
      end,
      'expectedQuestionCount', case when v_scope is null then v_paper.expected_question_count end,
      'sectionADurationMinutes', case
        when v_scope is not null then null
        when v_sectioned then v_a_mins
        else v_paper.section_a_duration_minutes
      end,
      'sectionBDurationMinutes', case
        when v_scope is not null then null
        when v_sectioned then v_b_mins
        else v_paper.section_b_duration_minutes
      end,
      'followOnPaperId', v_follow_on,
      'scope', v_scope,
      'sourcePaperType', case when v_scope is not null then v_paper.paper_type::text end
    )),
    jsonb_strip_nulls(jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', v_type,
      'untimed', false,
      'requestedCount', v_count,
      'actualCount', v_count,
      'availableCount', v_count,
      'durationMinutes', v_duration,
      'paperId', v_paper.id,
      'pairedFullExam', v_paired,
      'followOnPaperId', v_follow_on,
      'scope', v_scope,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', v_count
        ))
        else null
      end
    )),
    case when v_sectioned then 'sectioned' else 'legacy' end,
    case when v_sectioned then 'A' else null end,
    case when v_sectioned then v_expires else null end,
    null,
    case when v_sectioned then v_a_mins else null end,
    case when v_sectioned then v_b_mins else null end,
    v_follow_on
  )
  returning id into v_attempt;

  -- Paired starts capture the Objective paper only; a scoped start captures only its
  -- section; native mixed captures both but the payload shows the active section.
  for v_row in
    select epq.question_id, epq.source_number, epq.marks, q.question_type
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    if v_paired and v_row.question_type = 'theory' then
      continue;
    end if;
    if v_scope is not null
       and (case when v_row.question_type = 'theory' then 'theory' else 'objective' end) <> v_scope then
      continue;
    end if;
    if v_row.question_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if not v_paired and v_order is distinct from v_count then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  if v_type = 'theory' and v_paper.question_selection_rule = 'answer_any' then
    update public.attempt_questions
    set selected_for_submission = false
    where attempt_id = v_attempt;
  elsif v_type = 'theory' and v_paper.question_selection_rule = 'required_plus_any' then
    update public.attempt_questions aq
    set selected_for_submission = aq.question_id::text in (
      select value from jsonb_array_elements_text(coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb))
    )
    where aq.attempt_id = v_attempt;
  end if;

  perform public.ranking_freeze_attempt(v_attempt);
  return public.student_learning_payload(v_attempt);
exception
  when unique_violation then
    select id into v_existing
    from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return public.student_learning_payload(v_existing);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_past_paper(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.student_start_past_paper(uuid, uuid, uuid, text) to authenticated;

comment on function public.student_start_past_paper(uuid, uuid, uuid, text) is
  'Starts a Past Paper attempt. p_scope (objective | theory) runs one section of a timed mixed paper as practice outside official rankings.';

-- ---------------------------------------------------------------------------
-- 4. Rankings: section-only attempts and practice material are never official
-- ---------------------------------------------------------------------------
create or replace function public.ranking_freeze_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
  v_rankable boolean;
  v_has_objective boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  select exists (
    select 1 from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
  ) into v_has_objective;

  v_rankable := v_attempt.learning_mode = 'past_paper' and (
    (
      coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
      and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
    )
    or (
      v_attempt.section_mode = 'sectioned'
      and v_has_objective
    )
  );

  if v_rankable and (
    coalesce(v_attempt.practice_setup ->> 'scope', '') <> ''
    or exists (
      select 1 from public.exam_papers p
      where p.id in (v_attempt.exam_paper_id, v_attempt.follow_on_paper_id)
        and public.exam_paper_is_practice_material(p.source_classification)
    )
  ) then
    v_rankable := false;
  end if;

  if not v_rankable then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null or v_attempt.started_at < v_launch then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  begin
    perform public.ranking_set_lock_timeout();
    select * into v_part
    from public.student_ranking_participation
    where student_id = v_attempt.student_id
    for share;
  exception
    when lock_not_available then
      raise exception 'RANKING_BUSY' using errcode = 'P0001';
  end;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if not found
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or v_problem is not null
     or v_hash is null
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  update public.exam_attempts
  set ranking_opt_in = true,
      ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
      ranking_conditions_hash = v_hash
  where id = p_attempt_id;
end;
$$;

revoke all on function public.ranking_freeze_attempt(uuid) from public, anon, authenticated;

-- Existing cohorts stay visible so historical standings are preserved.
create or replace function public.ranking_paper_allowed(p_paper public.exam_papers, p_subject public.subjects)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_paper.status = 'published'
      and p_paper.paper_type in ('objective', 'theory')
      and p_subject.is_active
      and not public.exam_paper_is_practice_material(p_paper.source_classification))
    or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = p_paper.id);
$$;

revoke all on function public.ranking_paper_allowed(public.exam_papers, public.subjects) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Student catalogue: expose provenance so practice material is labelled
-- ---------------------------------------------------------------------------
create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
  v_pairs jsonb;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'subjectId', s.id,
    'subjectName', s.name,
    'subjectSlug', s.slug,
    'year', p.year,
    'paperType', p.paper_type,
    'paperNumber', p.paper_number,
    'examBody', p.exam_body,
    'examination', p.examination,
    'session', p.session,
    'countryCode', p.country_code,
    'sourceClassification', p.source_classification,
    'durationMinutes', p.duration_minutes,
    'sectionADurationMinutes', p.section_a_duration_minutes,
    'sectionBDurationMinutes', p.section_b_duration_minutes,
    'questionCount', coalesce(counts.total, 0),
    'objectiveCount', coalesce(counts.objective, 0),
    'theoryCount', coalesce(counts.theory, 0),
    'publishedAt', coalesce(p.first_published_at, p.created_at),
    'startable', availability.reason is null,
    'reason', availability.reason,
    'resumeAttemptId', resume.id
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  left join lateral (
    select
      count(*)::integer as total,
      count(*) filter (where q.question_type = 'objective')::integer as objective,
      count(*) filter (where q.question_type = 'theory')::integer as theory
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p.id
  ) counts on true
  cross join lateral (select public.student_past_paper_reason(p.id) as reason) availability
  left join lateral (
    select ea.id from public.exam_attempts ea
    where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
    order by ea.started_at desc limit 1
  ) resume on true
  where p.status = 'published'
    and p.paper_type in ('objective', 'theory', 'mixed');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', pair.id,
    'objectivePaperId', pair.objective_paper_id,
    'theoryPaperId', pair.theory_paper_id
  ) order by pair.created_at), '[]'::jsonb)
  into v_pairs
  from public.exam_paper_full_exam_pairs pair
  join public.exam_papers obj
    on obj.id = pair.objective_paper_id
   and obj.status = 'published'
   and obj.paper_type = 'objective'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
   and th.paper_type = 'theory'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where obj.session is not distinct from th.session;

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

comment on function public.student_exams_catalogue() is
  'Published objective, theory and mixed Past Papers with catalogue metadata and provenance only, plus same-session staff Full exam pairings.';

-- ---------------------------------------------------------------------------
-- 6. Read-only theory structure audit
-- ---------------------------------------------------------------------------
-- Reports problems for staff review. Nothing is changed; repairs go through the
-- normal editor so published versions and attempt snapshots stay untouched.
create or replace function public.admin_theory_structure_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  return coalesce((
    with parts as (
      select
        tp.id,
        tp.question_id,
        tp.parent_part_id,
        tp.stable_key,
        tp.source_label,
        tp.prompt,
        regexp_replace(lower(coalesce(tp.source_label, '')), '[^a-z0-9]', '', 'g') as label_key,
        regexp_replace(lower(tp.prompt), '[^a-z0-9]', '', 'g') as prompt_key,
        lower(regexp_replace(trim(tp.prompt), '\s+', ' ', 'g')) as prompt_text,
        not exists (select 1 from public.theory_question_parts c where c.parent_part_id = tp.id) as is_leaf
      from public.theory_question_parts tp
    ),
    questions as (
      select distinct on (q.id)
        q.id,
        q.question_text,
        lower(regexp_replace(trim(q.question_text), '\s+', ' ', 'g')) as stem_text,
        epq.source_number,
        p.id as paper_id,
        p.title as paper_title,
        p.year,
        p.status::text as paper_status,
        s.name as subject
      from public.questions q
      join public.exam_paper_questions epq on epq.question_id = q.id
      join public.exam_papers p on p.id = epq.paper_id and p.status in ('draft', 'published')
      join public.subjects s on s.id = p.subject_id
      where q.question_type = 'theory'
      order by q.id, (p.status = 'published') desc, p.updated_at desc
    ),
    issues as (
      select pt.question_id, 'label_only_part'::text as code, pt.stable_key as part_key
      from parts pt
      where pt.is_leaf and pt.label_key <> '' and pt.prompt_key = pt.label_key
      union all
      select pt.question_id, 'stem_repeats_part', pt.stable_key
      from parts pt
      join questions q on q.id = pt.question_id
      where char_length(pt.prompt_text) >= 20
        and pt.prompt_key <> pt.label_key
        and strpos(q.stem_text, pt.prompt_text) > 0
      union all
      select d.question_id, 'repeated_sibling_label', min(d.stable_key)
      from parts d
      where d.label_key <> ''
      group by d.question_id, d.parent_part_id, d.label_key
      having count(*) > 1
      union all
      select q.id, 'flat_structure_with_markers', null
      from questions q
      where not exists (select 1 from public.theory_question_parts tp where tp.question_id = q.id)
        and q.question_text ~ '\(a\)'
        and q.question_text ~ '\(b\)'
      union all
      select q.id, 'stem_image_with_parts', null
      from questions q
      where q.question_text like '%eps-asset:%'
        and exists (select 1 from public.theory_question_parts tp where tp.question_id = q.id)
      union all
      select pt.question_id, 'missing_answer_mapping', pt.stable_key
      from parts pt
      where pt.is_leaf
        and exists (
          select 1 from public.theory_marking_points mp
          where mp.question_id = pt.question_id and mp.part_id is not null
        )
        and not exists (select 1 from public.theory_marking_points mp where mp.part_id = pt.id)
        and not exists (select 1 from public.theory_suggested_solutions ss where ss.part_id = pt.id)
    )
    select jsonb_agg(report order by report->>'subject', (report->>'year') desc nulls last, report->>'questionId')
    from (
      select jsonb_build_object(
        'questionId', q.id,
        'paperId', q.paper_id,
        'paperTitle', q.paper_title,
        'paperStatus', q.paper_status,
        'subject', q.subject,
        'year', q.year,
        'sourceNumber', q.source_number,
        'issues', jsonb_agg(jsonb_strip_nulls(jsonb_build_object('code', i.code, 'partKey', i.part_key))
          order by i.code, i.part_key)
      ) as report
      from issues i
      join questions q on q.id = i.question_id
      group by q.id, q.paper_id, q.paper_title, q.paper_status, q.subject, q.year, q.source_number
    ) grouped
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_theory_structure_audit() from public, anon;
grant execute on function public.admin_theory_structure_audit() to authenticated;

comment on function public.admin_theory_structure_audit() is
  'Read-only report of theory structure problems (label-only parts, stems repeating parts, repeated labels, flat structures, unmapped answers) for staff review.';
