-- 123 Restrict attempt_marking_score_breakdown to trusted database callers.
-- Authenticated clients must use student_attempt_score_breakdown, which checks
-- ownership and release status and never accepts caller-supplied theory totals.

revoke all on function public.attempt_marking_score_breakdown(uuid, numeric, numeric)
  from public, anon, authenticated;
grant execute on function public.attempt_marking_score_breakdown(uuid, numeric, numeric)
  to service_role;

comment on function public.attempt_marking_score_breakdown(uuid, numeric, numeric) is
  'Internal weighted/raw breakdown from a frozen attempt scheme. Callable only by trusted SECURITY DEFINER paths and service_role; theory totals stay internal.';

create or replace function public.student_attempt_score_breakdown(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id
    and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Hide unreleased theory (and any other non-released result) scores.
  if not public.student_result_is_released(v_attempt) then
    return null;
  end if;

  select * into v_assessment
  from public.theory_assessments
  where attempt_id = p_attempt_id;

  if found
     and v_assessment.status = 'marked'
     and v_assessment.score_breakdown is not null then
    return v_assessment.score_breakdown;
  end if;

  -- Released legacy rows without a stored breakdown: recompute from DB rows only.
  -- Never accept caller-supplied theory totals on the student path.
  return public.attempt_marking_score_breakdown(p_attempt_id, null, null);
end;
$$;

revoke all on function public.student_attempt_score_breakdown(uuid) from public, anon;
grant execute on function public.student_attempt_score_breakdown(uuid) to authenticated;

comment on function public.student_attempt_score_breakdown(uuid) is
  'Authorised student results breakdown. Requires attempt ownership and release; returns null while theory remains unreleased.';
