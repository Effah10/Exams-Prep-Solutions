-- Restrict bulk deletion to empty, unassigned archived shells. Work that
-- contains source files, answers, links or review history stays recoverable.
create function public.admin_cleanup_import_shells(p_batch_ids uuid[], p_confirm boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  outcome text;
  results jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids),0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  for batch_id in select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    if p_confirm then
      select * into b from public.import_batches where id = batch_id for update;
    else
      select * into b from public.import_batches where id = batch_id;
    end if;
    outcome := 'protected';
    if b.id is not null and b.created_by = auth.uid() and b.status = 'abandoned'
       and b.exam_paper_id is null and b.import_group_id is null and b.storage_path is null
       and b.answer_key is null and b.answer_match_summary is null
       and b.extracted_at is null and b.completed_at is null
       and not exists (select 1 from public.import_batch_items i where i.batch_id = b.id)
       and not exists (select 1 from public.import_batch_sections s where s.batch_id = b.id) then
      outcome := 'eligible';
      if p_confirm then
        perform public.admin_write_audit(auth.uid(), 'import_delete_abandoned', 'import_batches', b.id,
          jsonb_build_object('filename', b.source_filename, 'sha256', b.source_sha256, 'emptyShell', true));
        delete from public.import_batches where id = b.id;
        outcome := 'deleted';
      end if;
    end if;
    results := results || jsonb_build_array(jsonb_build_object('id', batch_id, 'outcome', outcome));
  end loop;
  return results;
end;
$$;
revoke all on function public.admin_cleanup_import_shells(uuid[],boolean) from public, anon;
grant execute on function public.admin_cleanup_import_shells(uuid[],boolean) to authenticated;
