-- Preserve the authenticated owner when inserting a first theory response.
create or replace function public.student_learning_save_theory_response(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_node_key text,
  p_text text,
  p_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_aq public.attempt_questions%rowtype;
  v_existing public.attempt_answers%rowtype;
  v_now timestamptz;
  v_text text := coalesce(p_text, '');
  v_stored jsonb;
  v_prev bigint;
  v_answerable boolean := false;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode not in ('past_paper', 'mock')
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') not in ('theory', 'mixed') then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_now := clock_timestamp();

  if v_attempt.section_mode = 'sectioned' then
    if v_attempt.status = 'in_progress' and v_attempt.active_section = 'B'
       and v_attempt.section_b_expires_at is not null
       and v_attempt.section_b_expires_at <= v_now then
      perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
      update public.exam_attempts
      set active_section = 'done', section_b_closed_at = coalesce(section_b_closed_at, v_now)
      where id = p_attempt_id;
      perform public.ranking_try_record(p_attempt_id);
      return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
    end if;
    if v_attempt.active_section is distinct from 'B' then
      return jsonb_build_object('closed', true, 'reason', 'section_locked', 'session', public.student_learning_payload(p_attempt_id));
    end if;
  elsif v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;

  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if p_revision is null or p_revision < 1 or p_node_key is null
     or (p_node_key <> '' and p_node_key !~ '^[a-z0-9][a-z0-9/_-]{0,79}$')
     or char_length(v_text) > 20000 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select coalesce((node ->> 'answerable')::boolean, false)
    into v_answerable
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'nodes', '[]'::jsonb)) node
  where node ->> 'key' = p_node_key
  limit 1;
  if not coalesce(v_answerable, false) then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    v_prev := coalesce(nullif(v_existing.theory_responses -> p_node_key ->> 'revision', '')::bigint, 0);
    if p_revision <= v_prev then
      return jsonb_build_object(
        'closed', false,
        'nodeKey', p_node_key,
        'text', coalesce(v_existing.theory_responses -> p_node_key ->> 'text', ''),
        'revision', v_prev,
        'ignoredStale', true
      );
    end if;
    v_stored := coalesce(v_existing.theory_responses, '{}'::jsonb)
      || jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision, 'savedAt', v_now));
    update public.attempt_answers
    set theory_responses = v_stored, answered_at = v_now, updated_at = v_now
    where id = v_existing.id;
  else
    v_stored := jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision, 'savedAt', v_now));
    insert into public.attempt_answers (attempt_question_id, student_id, theory_responses, answered_at)
    values (p_attempt_question_id, v_uid, v_stored, v_now);
  end if;

  return jsonb_build_object(
    'closed', false,
    'nodeKey', p_node_key,
    'text', v_text,
    'revision', p_revision,
    'ignoredStale', false
  );
end;
$$;

revoke all on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) from public, anon;
grant execute on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) to authenticated;
