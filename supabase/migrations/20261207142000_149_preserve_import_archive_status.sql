alter table public.import_batches
  add column archived_from_status text
  check (archived_from_status in ('uploaded','extracted','failed','in_review','completed'));

create or replace function public.admin_set_import_archive_state(p_batch_id uuid, p_archived boolean, p_expected_status text)
returns boolean
language plpgsql security definer set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch public.import_batches%rowtype;
  next_status text;
begin
  if p_archived is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if not public.admin_can_contribute_content() or not public.admin_can_view_import_batch(p_batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into batch from public.import_batches where id = p_batch_id for update;
  -- Recheck after waiting: a linked import may have become private while blocked.
  if not found or not public.admin_can_contribute_content()
     or not public.admin_can_view_import_batch(p_batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_archived = (batch.status = 'abandoned') then return false; end if;
  if batch.status is distinct from p_expected_status then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if p_archived then
    next_status := 'abandoned';
  else
    next_status := batch.archived_from_status;
    if next_status is null then
      -- Migration 145 already recorded the previous state in the audit trail.
      select a.metadata ->> 'previousStatus' into next_status
      from public.admin_audit_logs a
      where a.entity_type = 'import_batches' and a.entity_id = p_batch_id
        and a.action = 'import_abandon'
      order by a.created_at desc, a.id desc
      limit 1;
      if next_status is null or next_status not in ('uploaded','extracted','failed','in_review','completed') then
        next_status := 'in_review';
      end if;
    end if;
  end if;
  update public.import_batches
  set status = next_status,
      archived_from_status = case when p_archived then batch.status else null end,
      updated_at = clock_timestamp()
  where id = p_batch_id;
  perform public.admin_write_audit(auth.uid(), case when p_archived then 'import_abandon' else 'import_restore' end,
    'import_batches', p_batch_id, jsonb_build_object('previousStatus', batch.status, 'status', next_status));
  return true;
end;
$$;
