-- Migration 130: Atomic RPC for collapsing mistaken numbered-answer subparts
-- during "Review and repair theory guides" while keeping the
-- theory_structure_before_write() trigger fully enabled.

create or replace function public.admin_collapse_theory_answer_subparts(
  p_question_id uuid,
  p_parent_key text,
  p_remove_keys text[],
  p_parent_marks numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_parent_id uuid;
  v_remove_ids uuid[];
  v_removed_count integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_question_id is null or nullif(trim(p_parent_key), '') is null or coalesce(array_length(p_remove_keys, 1), 0) = 0 then
    raise exception 'REPAIR_INVALID_INPUT' using errcode = '22023';
  end if;

  select id into v_parent_id
  from public.theory_question_parts
  where question_id = p_question_id
    and stable_key = trim(p_parent_key)
  limit 1;

  if v_parent_id is null then
    raise exception 'REPAIR_PARENT_PART_NOT_FOUND' using errcode = 'P0002';
  end if;

  select array_agg(id) into v_remove_ids
  from public.theory_question_parts
  where question_id = p_question_id
    and stable_key = any(p_remove_keys);

  if coalesce(array_length(v_remove_ids, 1), 0) = 0 then
    return jsonb_build_object('ok', true, 'removed', 0, 'parentId', v_parent_id);
  end if;

  -- Safety: never remove parts on a question that already has student attempts.
  if exists (
    select 1
    from public.attempt_questions aq
    where aq.question_id = p_question_id
  ) then
    raise exception 'REPAIR_PARTS_IN_USE_BY_ATTEMPT' using errcode = '55000';
  end if;

  -- Keep theory_structure_before_write() enabled; authorize only inside this transaction.
  perform set_config('eps.import_item_internal', '1', true);

  -- Detach any marking points or suggested solutions referencing the mistaken subparts.
  update public.theory_marking_points
  set part_id = v_parent_id
  where question_id = p_question_id
    and part_id = any(v_remove_ids);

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

  return jsonb_build_object(
    'ok', true,
    'removed', v_removed_count,
    'parentId', v_parent_id
  );
end;
$$;

revoke all on function public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric) from public, anon;
grant execute on function public.admin_collapse_theory_answer_subparts(uuid, text, text[], numeric) to authenticated;
