-- Migration 131: Apply labelled-definition splits / per-part answer repairs
-- without collapsing structure. Used when a saved answer contains two (or more)
-- explicitly labelled definitions that belong on sibling theory_question_parts.
-- Does not rewrite migration 130.
--
-- Scope matches the split preview: destination keys are normalised once (`.` → `/`).
-- Exactly one answer per destination; at least two distinct answerable siblings that
-- share the same parent; the set of answer destinations must equal the set of
-- marking-point destinations. Multiple marking points may target one part.
-- Invalid payloads are rejected before any write.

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
  v_answer_keys text[] := '{}'::text[];
  v_answer_texts text[] := '{}'::text[];
  v_point_keys text[] := '{}'::text[];
  v_point_texts text[] := '{}'::text[];
  v_point_marks numeric[] := '{}'::numeric[];
  v_point_orders integer[] := '{}'::integer[];
  v_answer_set text[];
  v_point_set text[];
  v_parent_id uuid;
  v_check_parent uuid;
  v_key text;
  v_i integer;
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

  -- Normalise answer destinations once. Exactly one answer per destination.
  for v_part in select value from jsonb_array_elements(p_part_answers)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_part ->> 'part_key', v_part ->> 'partKey', ''), '.', '/')), '');
    v_text := nullif(trim(coalesce(v_part ->> 'text', v_part ->> 'excerpt', '')), '');
    if v_part_key is null or v_text is null then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if v_part_key = any(v_answer_keys) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.theory_question_parts tp
      where tp.question_id = p_question_id and tp.stable_key = v_part_key
    ) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    v_answer_keys := array_append(v_answer_keys, v_part_key);
    v_answer_texts := array_append(v_answer_texts, v_text);
  end loop;

  if coalesce(array_length(v_answer_keys, 1), 0) < 2 then
    raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
  end if;

  -- Destinations must be answerable sibling leaves under the same parent.
  v_parent_id := null;
  foreach v_key in array v_answer_keys loop
    select tp.id, tp.parent_part_id
      into v_dest_id, v_check_parent
    from public.theory_question_parts tp
    where tp.question_id = p_question_id
      and tp.stable_key = v_key
    for update;

    if v_dest_id is null or v_check_parent is null then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.theory_question_parts c where c.parent_part_id = v_dest_id
    ) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if v_parent_id is null then
      v_parent_id := v_check_parent;
    elsif v_check_parent is distinct from v_parent_id then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
  end loop;

  -- Normalise marking-point destinations once. Multiple points per part are allowed.
  v_index := 0;
  for v_point in select value from jsonb_array_elements(p_marking_points)
  loop
    v_index := v_index + 1;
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
    v_point_keys := array_append(v_point_keys, v_part_key);
    v_point_texts := array_append(
      v_point_texts,
      trim(coalesce(v_point ->> 'point_text', v_point ->> 'pointText'))
    );
    v_point_marks := array_append(v_point_marks, (v_point ->> 'marks')::numeric);
    v_point_orders := array_append(
      v_point_orders,
      coalesce(nullif(v_point ->> 'display_order', '')::integer, v_index)
    );
  end loop;

  -- Exact set match: answer destinations ↔ marking-point destinations.
  v_answer_set := array(select distinct k from unnest(v_answer_keys) as k order by k);
  v_point_set := array(select distinct k from unnest(v_point_keys) as k order by k);
  if v_answer_set is distinct from v_point_set then
    raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
  end if;

  -- All validation passed — write only within the normalised destination set.
  perform set_config('eps.import_item_internal', '1', true);

  update public.questions
  set model_answer = trim(p_model_answer),
      updated_at = now()
  where id = p_question_id;

  foreach v_key in array v_answer_set loop
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_key;

    delete from public.theory_marking_points
    where question_id = p_question_id and part_id = v_dest_id;
  end loop;

  for v_i in 1 .. coalesce(array_length(v_point_keys, 1), 0) loop
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_point_keys[v_i];

    insert into public.theory_marking_points (
      question_id, part_id, point_text, marks, display_order
    ) values (
      p_question_id,
      v_dest_id,
      v_point_texts[v_i],
      v_point_marks[v_i],
      v_point_orders[v_i]
    );
  end loop;

  for v_i in 1 .. coalesce(array_length(v_answer_keys, 1), 0) loop
    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id and stable_key = v_answer_keys[v_i];

    delete from public.theory_suggested_solutions
    where question_id = p_question_id
      and part_id = v_dest_id;

    insert into public.theory_suggested_solutions (
      question_id, part_id, stable_key, extracted_content, working_content,
      provenance, approval_status
    ) values (
      p_question_id,
      v_dest_id,
      v_answer_keys[v_i],
      jsonb_build_object(
        'blocks', jsonb_build_array(jsonb_build_object('text', v_answer_texts[v_i]))
      ),
      jsonb_build_object(
        'blocks', jsonb_build_array(jsonb_build_object('text', v_answer_texts[v_i]))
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
  'Atomically split labelled definitions onto sibling theory parts. Answer and marking-point destination sets must match; rejects invalid payloads before write.';
