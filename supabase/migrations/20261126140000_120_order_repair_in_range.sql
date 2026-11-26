-- display_order is CHECK (1..500). Migration 119 used temp values from 100001,
-- which violate that check. Apply final targets in one deferred unique update instead.

create or replace function public.admin_apply_exam_paper_order_repair(p_paper_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_preview jsonb;
  v_applied integer := 0;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_preview := public.admin_exam_paper_order_repair_preview(p_paper_id);
  if v_preview is null or coalesce((v_preview ->> 'needed')::boolean, false) is not true then
    return jsonb_build_object('paperId', p_paper_id, 'applied', 0, 'needed', false);
  end if;

  -- Unique is DEFERRABLE; check at end of this statement. Targets stay within 1..500.
  set constraints public.exam_paper_questions_display_order_key deferred;

  update public.exam_paper_questions epq
  set display_order = (change.value ->> 'to')::integer
  from jsonb_array_elements(coalesce(v_preview -> 'changes', '[]'::jsonb)) as change(value)
  where epq.paper_id = p_paper_id
    and epq.question_id = (change.value ->> 'questionId')::uuid;

  get diagnostics v_applied = row_count;

  set constraints public.exam_paper_questions_display_order_key immediate;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'repair_exam_paper_order',
    'exam_papers',
    p_paper_id,
    jsonb_build_object('applied', v_applied, 'changes', v_preview -> 'changes')
  );

  return jsonb_build_object('paperId', p_paper_id, 'applied', v_applied, 'needed', true);
end;
$$;

revoke all on function public.admin_apply_exam_paper_order_repair(uuid) from public, anon;
grant execute on function public.admin_apply_exam_paper_order_repair(uuid) to authenticated;

comment on function public.admin_apply_exam_paper_order_repair(uuid) is
  'Applies order repair targets in one deferred unique update. Values stay inside display_order 1..500.';
