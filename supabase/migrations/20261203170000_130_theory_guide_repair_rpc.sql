-- Migration 130: Atomic RPC for collapsing mistaken numbered-answer subparts
-- during "Review and repair theory guides" while keeping the
-- theory_structure_before_write() trigger fully enabled.
--
-- Hardened validation: every removal key must be an existing, unique, direct leaf
-- child of the specified parent on the same question. Parent, sibling-branch, or
-- mixed valid/invalid keys reject the entire request before any write.
--
-- A valid replacement guide is required before any child solutions are deleted.
-- Every marking point must name an explicit destination part key validated against
-- the surviving parts of the same question. Unaffected parts keep their existing
-- marking-point rows and part_id links; only points tied to removed children or the
-- rewritten parent are replaced.
-- Structure collapse and guide writes share one database transaction.

-- Drop prior signatures so re-applying this migration is idempotent.
drop function if exists public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric);
drop function if exists public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric, text, jsonb);

create or replace function public.admin_collapse_theory_answer_subparts(
  p_question_id uuid,
  p_parent_key text,
  p_remove_keys text[],
  p_parent_marks numeric default null,
  p_model_answer text default null,
  p_marking_points jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_parent_id uuid;
  v_parent_key text;
  v_remove_keys text[];
  v_remove_ids uuid[] := '{}'::uuid[];
  v_removed_count integer := 0;
  v_key text;
  v_child_id uuid;
  v_child_parent uuid;
  v_seen text[] := '{}'::text[];
  v_point jsonb;
  v_index integer := 0;
  v_old_model_answer text;
  v_updated_at timestamptz;
  v_part_key text;
  v_dest_id uuid;
  v_preserved_count integer := 0;
  v_inserted_count integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_parent_key := nullif(trim(p_parent_key), '');
  if p_question_id is null or v_parent_key is null or coalesce(array_length(p_remove_keys, 1), 0) = 0 then
    raise exception 'REPAIR_INVALID_INPUT' using errcode = '22023';
  end if;

  -- A valid replacement guide is mandatory before any child solutions are deleted.
  if p_model_answer is null and p_marking_points is null then
    raise exception 'REPAIR_GUIDE_REQUIRED' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_model_answer, '')), '') is null
     or jsonb_typeof(coalesce(p_marking_points, 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(p_marking_points) < 1 then
    raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
  end if;

  -- Normalize removal keys and reject blanks / duplicates before any write.
  v_remove_keys := array(
    select nullif(trim(k), '')
    from unnest(p_remove_keys) as k
  );
  if exists (select 1 from unnest(v_remove_keys) k where k is null) then
    raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
  end if;
  if (select count(*) from unnest(v_remove_keys))
       is distinct from (select count(distinct k) from unnest(v_remove_keys) k) then
    raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
  end if;
  if v_parent_key = any(v_remove_keys) then
    raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
  end if;

  -- Lock the question so a concurrent student attempt start is serialized with repair.
  select model_answer, updated_at
  into v_old_model_answer, v_updated_at
  from public.questions
  where id = p_question_id
  for update;

  if not found then
    raise exception 'REPAIR_QUESTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select id into v_parent_id
  from public.theory_question_parts
  where question_id = p_question_id
    and stable_key = v_parent_key
  for update;

  if v_parent_id is null then
    raise exception 'REPAIR_PARENT_PART_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Validate every requested key is an existing, unique, direct leaf child of parent.
  foreach v_key in array v_remove_keys loop
    if v_key = any(v_seen) then
      raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_key);

    select id, parent_part_id
    into v_child_id, v_child_parent
    from public.theory_question_parts
    where question_id = p_question_id
      and stable_key = v_key
    for update;

    if v_child_id is null then
      raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
    end if;
    if v_child_parent is distinct from v_parent_id then
      raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
    end if;
    if exists (
      select 1
      from public.theory_question_parts c
      where c.parent_part_id = v_child_id
    ) then
      raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
    end if;

    v_remove_ids := array_append(v_remove_ids, v_child_id);
  end loop;

  if coalesce(array_length(v_remove_ids, 1), 0) is distinct from coalesce(array_length(v_remove_keys, 1), 0) then
    raise exception 'REPAIR_INVALID_REMOVAL_KEYS' using errcode = '22023';
  end if;

  -- Validate every guide point (including explicit destination part keys) against
  -- surviving parts before deleting any child solutions.
  for v_point in
    select value from jsonb_array_elements(p_marking_points)
  loop
    v_part_key := nullif(trim(replace(coalesce(v_point ->> 'part_key', v_point ->> 'partKey', ''), '.', '/')), '');
    if v_part_key is null
       or nullif(trim(coalesce(v_point ->> 'point_text', v_point ->> 'pointText', '')), '') is null
       or coalesce(nullif(v_point ->> 'marks', '')::numeric, 0) <= 0 then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
    if v_part_key = any(v_remove_keys) then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;

    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id
      and stable_key = v_part_key
      and id <> all(v_remove_ids);

    if v_dest_id is null then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;
  end loop;

  -- Past-attempt guard (before any write).
  if exists (
    select 1
    from public.attempt_questions aq
    where aq.question_id = p_question_id
  ) then
    raise exception 'REPAIR_PARTS_IN_USE_BY_ATTEMPT' using errcode = '55000';
  end if;

  -- Keep theory_structure_before_write() enabled; authorize only inside this transaction.
  perform set_config('eps.import_item_internal', '1', true);

  -- Remove only guide rows tied to deleted children or the rewritten parent.
  -- Unaffected parts keep their existing marking-point rows and part_id links.
  delete from public.theory_marking_points
  where question_id = p_question_id
    and (
      part_id = any(v_remove_ids)
      or part_id = v_parent_id
    );

  delete from public.theory_suggested_solutions
  where question_id = p_question_id
    and part_id = any(v_remove_ids);

  delete from public.theory_question_parts
  where question_id = p_question_id
    and id = any(v_remove_ids);

  get diagnostics v_removed_count = row_count;

  if p_parent_marks is not null and p_parent_marks > 0 then
    update public.theory_question_parts
    set marks = p_parent_marks
    where id = v_parent_id;
  end if;

  update public.questions
  set model_answer = trim(p_model_answer),
      updated_at = now()
  where id = p_question_id;

  -- Insert guide points for destinations that still need rows (rewritten parent, or
  -- any listed survivor that had no marking points). Skip destinations that already
  -- retain preserved rows so unaffected part_id links stay intact.
  v_index := 0;
  for v_point in
    select value from jsonb_array_elements(p_marking_points)
  loop
    v_index := v_index + 1;
    v_part_key := nullif(trim(replace(coalesce(v_point ->> 'part_key', v_point ->> 'partKey', ''), '.', '/')), '');

    select id into v_dest_id
    from public.theory_question_parts
    where question_id = p_question_id
      and stable_key = v_part_key;

    if v_dest_id is null then
      raise exception 'REPAIR_GUIDE_INVALID' using errcode = '22023';
    end if;

    if exists (
      select 1
      from public.theory_marking_points mp
      where mp.question_id = p_question_id
        and mp.part_id = v_dest_id
    ) then
      v_preserved_count := v_preserved_count + 1;
      continue;
    end if;

    insert into public.theory_marking_points (
      question_id, part_id, point_text, marks, display_order
    ) values (
      p_question_id,
      v_dest_id,
      trim(coalesce(v_point ->> 'point_text', v_point ->> 'pointText')),
      (v_point ->> 'marks')::numeric,
      coalesce(nullif(v_point ->> 'display_order', '')::integer, v_index)
    );
    v_inserted_count := v_inserted_count + 1;
  end loop;

  -- Re-check attempts before commit so a student start mid-repair rolls everything back.
  if exists (
    select 1
    from public.attempt_questions aq
    where aq.question_id = p_question_id
  ) then
    raise exception 'REPAIR_PARTS_IN_USE_BY_ATTEMPT' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'ok', true,
    'removed', v_removed_count,
    'parentId', v_parent_id,
    'guideSaved', true,
    'preservedPoints', v_preserved_count,
    'insertedPoints', v_inserted_count
  );
end;
$$;

revoke all on function public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric, text, jsonb) from public, anon;
grant execute on function public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric, text, jsonb) to authenticated;
