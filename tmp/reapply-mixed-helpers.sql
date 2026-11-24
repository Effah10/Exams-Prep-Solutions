create or replace function public.exam_paper_membership_display_order(
  p_paper_id uuid,
  p_paper_type text,
  p_kind text,
  p_source_number integer
)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  v_order integer;
  v_source integer := p_source_number;
begin
  if p_paper_type = 'mixed' and p_kind = 'theory' then
    if v_source is null then
      select coalesce(count(*), 0) + 1 into v_source
      from public.exam_paper_questions
      where paper_id = p_paper_id and coalesce(membership_kind, '') = 'theory';
    end if;
    if v_source < 1 or v_source > 250 then
      raise exception 'IMPORT_MIXED_CAPACITY' using errcode = '23514';
    end if;
    return 250 + v_source;
  end if;

  if p_paper_type = 'mixed' and p_kind = 'objective' then
    if v_source is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions
      where paper_id = p_paper_id and coalesce(membership_kind, '') = 'objective';
    else
      v_order := v_source;
    end if;
    if v_order < 1 or v_order > 249 then
      raise exception 'IMPORT_MIXED_CAPACITY' using errcode = '23514';
    end if;
    return v_order;
  end if;

  if p_source_number is null then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions where paper_id = p_paper_id;
    return v_order;
  end if;

  select coalesce(max(display_order), 0) + 1 into v_order
  from public.exam_paper_questions
  where paper_id = p_paper_id
    and coalesce(membership_kind, p_kind) = p_kind
    and source_number < p_source_number;
  if v_order is null or v_order < 1 then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and coalesce(membership_kind, p_kind) = p_kind;
  end if;
  return v_order;
end;
$$;

revoke all on function public.exam_paper_membership_display_order(uuid, text, text, integer) from public, anon;
grant execute on function public.exam_paper_membership_display_order(uuid, text, text, integer) to authenticated;
create or replace function public.admin_link_import_mixed_paper(
  p_batch_id uuid,
  p_paper_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_section public.import_batch_sections%rowtype;
  v_linked integer := 0;
begin
  if p_batch_id is null or p_paper_id is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  perform public.theory_import_require_owner(p_batch_id);
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.paper_type::text is distinct from 'mixed' then
    raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
  end if;
  if v_paper.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_paper.status is distinct from 'draft' then raise exception 'PAPER_NOT_DRAFT' using errcode = '55000'; end if;

  for v_section in
    select * from public.import_batch_sections
    where batch_id = p_batch_id and kind in ('objective', 'theory')
    order by ordinal
    for update
  loop
    -- Never move a section that already has saved questions onto a different paper.
    if exists (
      select 1 from public.import_batch_items item
      where item.section_id = v_section.id
        and (item.saved_question_id is not null or item.review_state = 'saved')
    ) and v_section.exam_paper_id is distinct from p_paper_id then
      raise exception 'IMPORT_SECTION_LOCKED' using errcode = '55000';
    end if;
    perform public.admin_link_import_section_paper(v_section.id, p_paper_id);
    v_linked := v_linked + 1;
  end loop;

  if v_linked < 2 then
    raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
  end if;

  -- Always point the batch (header / Open paper) at the chosen Mixed draft, including when
  -- the upload previously linked an Objective draft that has not been saved yet.
  update public.import_batches
  set exam_paper_id = p_paper_id,
      summary = coalesce(summary, '{}'::jsonb) || jsonb_build_object('destinationMode', 'mixed')
  where id = p_batch_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'import_link_mixed_paper', 'import_batches', p_batch_id,
    jsonb_build_object('paperId', p_paper_id, 'sections', v_linked)
  );
  return p_paper_id;
end;
$$;

revoke all on function public.admin_link_import_mixed_paper(uuid, uuid) from public, anon;
grant execute on function public.admin_link_import_mixed_paper(uuid, uuid) to authenticated;

revoke all on function public.admin_link_import_mixed_paper(uuid, uuid) from public, anon;
grant execute on function public.admin_link_import_mixed_paper(uuid, uuid) to authenticated;
comment on function public.admin_link_import_mixed_paper(uuid, uuid) is
  'Links both objective and theory import sections to one Mixed draft paper without moving saved memberships.';
