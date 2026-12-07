-- 122 Weighted attempt scoring from frozen marking schemes.
-- Computes component contributions (e.g. 40/60 or 50/50). Raw mark sum must not
-- replace the weighted practice percentage. Later scheme edits do not rewrite
-- earlier attempts (freeze remains on paper_snapshot.markingScheme).

-- ---------------------------------------------------------------------------
-- Compute breakdown from frozen scheme + objective attempt scores + theory totals
-- ---------------------------------------------------------------------------

create or replace function public.attempt_marking_score_breakdown(
  p_attempt_id uuid,
  p_theory_awarded numeric default null,
  p_theory_maximum numeric default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_scheme jsonb;
  v_rules jsonb;
  v_weighting jsonb;
  v_mode text;
  v_components jsonb;
  v_comp jsonb;
  v_out_components jsonb := '[]'::jsonb;
  v_key text;
  v_label text;
  v_weight numeric;
  v_kinds jsonb;
  v_earned numeric;
  v_attainable numeric;
  v_contribution numeric;
  v_percentage numeric := 0;
  v_obj_earned numeric;
  v_obj_max numeric;
  v_thy_earned numeric;
  v_thy_max numeric;
  v_raw_earned numeric := 0;
  v_raw_max numeric := 0;
  v_has_objective boolean;
  v_has_theory boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    return null;
  end if;

  v_scheme := coalesce(v_attempt.paper_snapshot -> 'markingScheme', '{}'::jsonb);
  v_rules := coalesce(v_scheme -> 'rules', '{}'::jsonb);
  v_weighting := coalesce(v_rules -> 'weighting', '{}'::jsonb);
  v_mode := coalesce(v_weighting ->> 'mode', 'unweighted');
  v_components := coalesce(v_weighting -> 'components', '[]'::jsonb);

  v_obj_earned := coalesce(v_attempt.objective_score, 0);
  v_obj_max := coalesce(v_attempt.maximum_score, 0);
  v_thy_earned := coalesce(p_theory_awarded, (
    select ta.awarded_total from public.theory_assessments ta where ta.attempt_id = p_attempt_id
  ), 0);
  v_thy_max := coalesce(p_theory_maximum, (
    select ta.maximum_total from public.theory_assessments ta where ta.attempt_id = p_attempt_id
  ), public.theory_paper_structure_maximum(p_attempt_id), 0);

  if v_mode is distinct from 'components'
     or jsonb_typeof(v_components) is distinct from 'array'
     or jsonb_array_length(v_components) = 0 then
    v_raw_earned := v_thy_earned;
    v_raw_max := v_thy_max;
    if v_obj_max > 0 then
      v_raw_earned := v_raw_earned + v_obj_earned;
      v_raw_max := v_raw_max + v_obj_max;
    end if;
    return jsonb_build_object(
      'weightingMode', 'unweighted',
      'earned', v_raw_earned,
      'attainable', v_raw_max,
      'percentage', case when v_raw_max > 0 then round(100.0 * v_raw_earned / v_raw_max, 2) else 0 end,
      'resultLabel', 'practicePaperPercentage',
      'components', '[]'::jsonb,
      'rawEarned', v_raw_earned,
      'rawAttainable', v_raw_max,
      'rawPercentage', case when v_raw_max > 0 then round(100.0 * v_raw_earned / v_raw_max, 2) else 0 end
    );
  end if;

  for v_comp in select value from jsonb_array_elements(v_components)
  loop
    v_key := coalesce(nullif(trim(v_comp ->> 'key'), ''), 'component');
    v_label := coalesce(nullif(trim(v_comp ->> 'label'), ''), v_key);
    begin
      v_weight := nullif(v_comp ->> 'weightPercent', '')::numeric;
    exception when others then
      v_weight := 0;
    end;
    v_kinds := coalesce(v_comp -> 'questionKinds', '[]'::jsonb);
    v_has_objective := v_kinds @> '"objective"'::jsonb
      or (jsonb_typeof(v_kinds) = 'array' and jsonb_array_length(v_kinds) = 0 and v_key = 'objective');
    v_has_theory := v_kinds @> '"theory"'::jsonb
      or (jsonb_typeof(v_kinds) = 'array' and jsonb_array_length(v_kinds) = 0 and v_key = 'theory');

    -- Prefer explicit kinds; fall back to component key.
    if jsonb_typeof(v_kinds) = 'array' and jsonb_array_length(v_kinds) = 0 then
      v_has_objective := lower(v_key) like '%objective%';
      v_has_theory := lower(v_key) like '%theory%';
    end if;

    v_earned := 0;
    v_attainable := 0;
    if v_has_objective and not v_has_theory then
      v_earned := v_obj_earned;
      v_attainable := v_obj_max;
    elsif v_has_theory and not v_has_objective then
      v_earned := v_thy_earned;
      v_attainable := v_thy_max;
    else
      v_earned := v_obj_earned + v_thy_earned;
      v_attainable := v_obj_max + v_thy_max;
    end if;

    v_contribution := case
      when v_attainable > 0 and v_weight is not null then round((v_earned / v_attainable) * v_weight, 2)
      else 0
    end;
    v_percentage := v_percentage + v_contribution;
    v_raw_earned := v_raw_earned + v_earned;
    v_raw_max := v_raw_max + v_attainable;

    v_out_components := v_out_components || jsonb_build_array(jsonb_build_object(
      'key', v_key,
      'label', v_label,
      'weightPercent', coalesce(v_weight, 0),
      'earned', v_earned,
      'attainable', v_attainable,
      'contribution', v_contribution
    ));
  end loop;

  v_percentage := round(v_percentage, 2);

  return jsonb_build_object(
    'weightingMode', 'components',
    'earned', v_raw_earned,
    'attainable', v_raw_max,
    'percentage', v_percentage,
    'resultLabel', 'practicePaperPercentage',
    'components', v_out_components,
    'rawEarned', v_raw_earned,
    'rawAttainable', v_raw_max,
    'rawPercentage', case when v_raw_max > 0 then round(100.0 * v_raw_earned / v_raw_max, 2) else 0 end,
    'schemeVersion', nullif(v_scheme ->> 'version', '')::integer,
    'schemeSource', coalesce(v_scheme ->> 'source', 'practice')
  );
end;
$$;

-- Direct client execute revoked in 123; keep service_role for trusted callers.
revoke all on function public.attempt_marking_score_breakdown(uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.attempt_marking_score_breakdown(uuid, numeric, numeric) to service_role;

create or replace function public.theory_assessment_score_breakdown(
  p_awarded numeric,
  p_maximum numeric,
  p_percentage numeric,
  p_paper_snapshot jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Legacy signature kept for the freeze trigger; prefer attempt_marking_score_breakdown.
  return jsonb_build_object(
    'weightingMode', 'unweighted',
    'earned', p_awarded,
    'attainable', p_maximum,
    'percentage', p_percentage,
    'resultLabel', 'practicePaperPercentage',
    'components', '[]'::jsonb,
    'rawEarned', p_awarded,
    'rawAttainable', p_maximum,
    'rawPercentage', p_percentage
  );
end;
$$;

create or replace function public.theory_assessments_freeze_score_breakdown()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_breakdown jsonb;
begin
  if NEW.status is distinct from 'marked' then
    return NEW;
  end if;
  -- Always recompute from the frozen attempt scheme when marking completes.
  v_breakdown := public.attempt_marking_score_breakdown(NEW.attempt_id, NEW.awarded_total, NEW.maximum_total);
  if v_breakdown is null then
    return NEW;
  end if;
  NEW.score_breakdown := v_breakdown;
  -- Weighted percentage wins; raw theory % must not replace it.
  if coalesce(v_breakdown ->> 'weightingMode', '') = 'components' then
    NEW.percentage := (v_breakdown ->> 'percentage')::numeric;
  end if;
  return NEW;
end;
$$;

-- ---------------------------------------------------------------------------
-- Finalise: persist weighted percentage from frozen scheme
-- ---------------------------------------------------------------------------

create or replace function public.admin_finalise_theory_assessment(
  p_attempt_id uuid,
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
  v_assessment public.theory_assessments%rowtype;
  v_issues jsonb;
  v_awarded numeric := 0;
  v_maximum numeric;
  v_percentage numeric;
  v_breakdown jsonb;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;

  if found and v_assessment.status = 'marked' then
    perform public.ranking_sync_theory_scores(p_attempt_id);
    perform public.ranking_try_record(p_attempt_id);
    return jsonb_build_object(
      'changed', false,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'scoreBreakdown', v_assessment.score_breakdown,
      'assessedAt', v_assessment.assessed_at
    );
  end if;
  if p_expected_revision is distinct from coalesce(v_assessment.revision, 0) then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  v_issues := public.theory_assessment_issues(p_attempt_id);
  if jsonb_array_length(v_issues) > 0 or v_assessment.attempt_id is null then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = v_issues::text;
  end if;

  v_maximum := public.theory_paper_structure_maximum(p_attempt_id);
  select count(*)::integer into v_count
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id and aq.selected_for_submission;
  v_awarded := public.theory_paper_awarded_total(p_attempt_id);

  if v_maximum is null or v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = '[{"code":"total_inconsistent"}]';
  end if;

  v_breakdown := public.attempt_marking_score_breakdown(p_attempt_id, v_awarded, v_maximum);
  v_percentage := case
    when coalesce(v_breakdown ->> 'weightingMode', '') = 'components'
      then (v_breakdown ->> 'percentage')::numeric
    else round(100.0 * v_awarded / v_maximum, 2)
  end;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      score_breakdown = v_breakdown,
      assessed_by = v_uid,
      assessed_at = v_now,
      revision = revision + 1,
      updated_by = v_uid,
      updated_at = v_now
  where attempt_id = p_attempt_id
  returning * into v_assessment;

  -- Keep attempt-level percentage aligned with the frozen weighted result.
  update public.exam_attempts
  set percentage = v_percentage,
      updated_at = v_now
  where id = p_attempt_id;

  perform public.admin_write_audit(
    v_uid,
    'finalise_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'studentId', v_attempt.student_id,
      'paperId', v_attempt.exam_paper_id,
      'questions', v_count,
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage,
      'scoreBreakdown', v_breakdown,
      'structureMaximum', true
    )
  );

  perform public.ranking_sync_theory_scores(p_attempt_id);
  perform public.ranking_try_record(p_attempt_id);

  return jsonb_build_object(
    'changed', true,
    'revision', v_assessment.revision,
    'awardedTotal', v_awarded,
    'maximumTotal', v_maximum,
    'percentage', v_percentage,
    'scoreBreakdown', v_breakdown,
    'assessedAt', v_now
  );
end;
$$;

revoke all on function public.admin_finalise_theory_assessment(uuid, bigint) from public, anon;
grant execute on function public.admin_finalise_theory_assessment(uuid, bigint) to authenticated;

-- Student-readable breakdown for results enrichment.
create or replace function public.student_attempt_score_breakdown(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;
  if found and v_assessment.score_breakdown is not null then
    return v_assessment.score_breakdown;
  end if;
  return public.attempt_marking_score_breakdown(
    p_attempt_id,
    v_assessment.awarded_total,
    v_assessment.maximum_total
  );
end;
$$;

revoke all on function public.student_attempt_score_breakdown(uuid) from public, anon;
grant execute on function public.student_attempt_score_breakdown(uuid) to authenticated;
