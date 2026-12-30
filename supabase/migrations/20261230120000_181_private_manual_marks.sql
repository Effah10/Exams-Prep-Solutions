-- A paper with teacher-entered draft marks or comments stays private until the teacher
-- selects Finalise. Draft saves and automatic marking can no longer publish it.
-- Papers marked entirely by the automatic marker are still released as before.

-- Marks and comments written by the automatic marker have no updated_by.
create or replace function public.theory_attempt_has_teacher_draft(p_attempt_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
      and (
        exists (
          select 1 from public.theory_assessment_marks m
          where m.attempt_question_id = aq.id and m.updated_by is not null
        )
        or exists (
          select 1 from public.theory_assessment_questions c
          where c.attempt_question_id = aq.id and c.updated_by is not null
        )
      )
  );
$$;

revoke all on function public.theory_attempt_has_teacher_draft(uuid) from public, anon, authenticated;
grant execute on function public.theory_attempt_has_teacher_draft(uuid) to service_role;

-- Saving a draft mark resolves the automatic job but no longer attempts a release.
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
end;
$$;

revoke all on function public.theory_auto_resolve_manual_question(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_resolve_manual_question(uuid, uuid, uuid) to service_role;

-- Automatic release: unchanged except that it refuses while a teacher draft exists.
CREATE OR REPLACE FUNCTION public.theory_auto_try_release_attempt(p_attempt_id uuid, p_approver uuid, p_assume_satisfied uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mark record;
  v_now timestamptz := clock_timestamp();
  v_awarded numeric := 0;
  v_maximum numeric := 0;
  v_percentage numeric;
  v_ready boolean;
  v_scheme jsonb;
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

  -- A teacher's draft is published only by admin_finalise_theory_assessment.
  if public.theory_attempt_has_teacher_draft(p_attempt_id) then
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

  insert into public.theory_assessments (attempt_id, status, revision, created_at, updated_at)
  values (p_attempt_id, 'in_progress', 1, v_now, v_now)
  on conflict (attempt_id) do nothing;

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = null,
      released_automatically = true,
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
$function$;

revoke all on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.theory_auto_try_release_attempt(uuid, uuid, uuid) to service_role;

-- Students stop seeing individual question results while a teacher draft is open.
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
  v_teacher_draft := public.theory_attempt_has_teacher_draft(p_attempt_id);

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
    if v_marked or (v_row.status = 'successful' and not v_teacher_draft) then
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
$function$;

revoke all on function public.student_theory_auto_state(uuid) from public, anon;
grant execute on function public.student_theory_auto_state(uuid) to authenticated, service_role;

-- Tells the marking screen that a finished paper is waiting for Finalise.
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
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    select job.status, job.awarded_total, job.maximum_total, job.review_reason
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
    elsif v_job.status in ('leased', 'dispatched') then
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
      'maximum', coalesce(v_job.maximum_total, v_row.maximum_marks),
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

revoke all on function public.admin_theory_mark_paper_progress(uuid) from public, anon;
grant execute on function public.admin_theory_mark_paper_progress(uuid) to authenticated, service_role;
