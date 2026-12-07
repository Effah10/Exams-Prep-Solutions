create function public.student_finish_section_a_only(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_practice_assert_access();
  v_attempt public.exam_attempts%rowtype;
begin
  -- The start-B RPC locks the same row before checking the break state.
  select * into v_attempt from public.exam_attempts
  where id = p_attempt_id and student_id = v_uid for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode is distinct from 'past_paper'
     or v_attempt.section_mode is distinct from 'sectioned' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'submitted' and v_attempt.active_section = 'done'
     and v_attempt.section_b_expires_at is null then
    return;
  end if;
  if v_attempt.status is distinct from 'in_progress'
     or v_attempt.active_section is distinct from 'break'
     or v_attempt.section_a_closed_at is null
     or v_attempt.section_b_expires_at is not null then
    raise exception 'PRACTICE_SECTION_NOT_READY' using errcode = 'P0001';
  end if;

  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  update public.exam_attempts set active_section = 'done' where id = p_attempt_id;
  perform public.ranking_try_record(p_attempt_id);
end;
$$;

revoke all on function public.student_finish_section_a_only(uuid) from public, anon;
grant execute on function public.student_finish_section_a_only(uuid) to authenticated;
