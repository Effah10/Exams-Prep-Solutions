-- Migration 131: Apply labelled-definition splits / per-part answer repairs
-- without collapsing structure. Used when a saved answer contains two (or more)
-- explicitly labelled definitions that belong on sibling theory_question_parts.
-- Does not rewrite migration 130.

create or replace function public.admin_apply_theory_part_answer_splits(
  p_question_id uuid,
  p_model_answer text,
  p_marking_points jsonb,
  p_part_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_point jsonb;
  v_part jsonb;
  v_index integer := 0;
  v_part_key text;
  v_dest_id uuid;
  v_text text;
  v_written integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_question_id is null
     or nullif(trim(coalesce(p_model_answer, '')), '') is null
     or jsonb_typeof(coalesce(p_marking_points, 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(p_marking_points) < 1
     or jsonb_typeof(coalesce(p_part_answers, 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(p_part_answers) < 1 then
    raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
  end if;

  if not exists (select 1 from public.questions q where q.id = p_question_id for update) then
    raise exception 'REPAIR_QUESTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.attempt_questions aq where aq.question_id = p_question_id
  ) then
    raise exception 'REPAIR_PARTS_IN_USE_BY_ATTEMPT' using errcode = '55000';
  end if;

  -- Validate marking points and part answers before any write.
  for v_point in select value from jsonb_array_elements(p_marking_points)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_point ->> 'part_key', v_point ->> 'partKey', ''), '.', '/')), '');
    if v_part_key is null
       or nullif(trim(coalesce(v_point ->> 'point_text', v_point ->> 'pointText', '')), '') is null
       or coalesce(nullif(v_point ->> 'marks', '')::numeric, 0) <= 0 then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.theory_question_parts tp
      where tp.question_id = p_question_id and tp.stable_key = v_part_key
    ) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
  end loop;

  for v_part in select value from jsonb_array_elements(p_part_answers)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_part ->> 'part_key', v_part ->> 'partKey', ''), '.', '/')), '');
    v_text := nullif(trim(coalesce(v_part ->> 'text', v_part ->> 'excerpt', '')), '');
    if v_part_key is null or v_text is null then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.theory_question_parts tp
      where tp.question_id = p_question_id and tp.stable_key = v_part_key
    ) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
  end loop;

  perform set_config('eps.import_item_internal', '1', true);

  update public.questions
  set model_answer = trim(p_model_answer),
      updated_at = now()
  where id = p_question_id;

  -- Replace only marking points for destinations named in this repair.
  for v_point in select value from jsonb_array_elements(p_marking_points)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_point ->> 'part_key', v_point ->> 'partKey', ''), '.', '/')), '');
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_part_key;

    delete from public.theory_marking_points
    where question_id = p_question_id and part_id = v_dest_id;
  end loop;

  v_index := 0;
  for v_point in select value from jsonb_array_elements(p_marking_points)
  loop
    v_index := v_index + 1;
    v_part_key := nullif(trim(replace(coalesce(v_point ->> 'part_key', v_point ->> 'partKey', ''), '.', '/')), '');
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_part_key;

    insert into public.theory_marking_points (
      question_id, part_id, point_text, marks, display_order
    ) values (
      p_question_id,
      v_dest_id,
      trim(coalesce(v_point ->> 'point_text', v_point ->> 'pointText')),
      (v_point ->> 'marks')::numeric,
      coalesce(nullif(v_point ->> 'display_order', '')::integer, v_index)
    );
  end loop;

  for v_part in select value from jsonb_array_elements(p_part_answers)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_part ->> 'part_key', v_part ->> 'partKey', ''), '.', '/')), '');
    v_text := trim(coalesce(v_part ->> 'text', v_part ->> 'excerpt', ''));
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_part_key;

    delete from public.theory_suggested_solutions
    where question_id = p_question_id
      and part_id = v_dest_id;

    insert into public.theory_suggested_solutions (
      question_id, part_id, stable_key, extracted_content, working_content,
      provenance, approval_status
    ) values (
      p_question_id,
      v_dest_id,
      v_part_key,
      jsonb_build_object(
        'blocks', jsonb_build_array(jsonb_build_object('text', v_text))
      ),
      jsonb_build_object(
        'blocks', jsonb_build_array(jsonb_build_object('text', v_text))
      ),
      'extracted_suggestion',
      'unapproved'
    );
    v_written := v_written + 1;
  end loop;

  if exists (
    select 1 from public.attempt_questions aq where aq.question_id = p_question_id
  ) then
    raise exception 'REPAIR_PARTS_IN_USE_BY_ATTEMPT' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'ok', true,
    'partsWritten', v_written,
    'guideSaved', true
  );
end;
$$;

revoke all on function public.admin_apply_theory_part_answer_splits(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.admin_apply_theory_part_answer_splits(uuid, text, jsonb, jsonb) to authenticated;

comment on function public.admin_apply_theory_part_answer_splits(uuid, text, jsonb, jsonb) is
  'Atomically split labelled definitions onto sibling theory parts with marking points; rolls back if attempts exist.';
