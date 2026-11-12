-- 092: Allow Mock objective results to be marked viewed like Past Papers.
-- Progress history already lists mock attempts; results pages call this RPC.

create or replace function public.student_mark_result_viewed(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    if not exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = p_attempt_id and ta.status = 'marked'
    ) then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  else
    if v_attempt.status not in ('submitted', 'auto_submitted') or v_attempt.objective_score is null then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  end if;

  insert into public.student_result_views (student_id, attempt_id, viewed_at, progress_acknowledged_at)
  values (v_uid, p_attempt_id, v_now, v_now)
  on conflict (student_id, attempt_id) do update
    set viewed_at = excluded.viewed_at,
        progress_acknowledged_at = coalesce(
          public.student_result_views.progress_acknowledged_at,
          excluded.progress_acknowledged_at
        );

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

comment on function public.student_mark_result_viewed(uuid) is
  'Records that the signed-in student opened a released past-paper or mock result.';
