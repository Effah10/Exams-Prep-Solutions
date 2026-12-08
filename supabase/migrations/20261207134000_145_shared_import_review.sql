-- Share review of explicitly linked examination content. Unassigned uploads
-- remain private to their uploader, and direct batch updates retain owner RLS.
create function public.admin_can_view_import_batch(p_batch_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.admin_has_permission('content.view') and exists (
    select 1 from public.import_batches b
    where b.id = p_batch_id
      and (b.created_by = auth.uid()
           or b.exam_paper_id is not null
           or exists (select 1 from public.import_batch_sections s
                      where s.batch_id = b.id and s.exam_paper_id is not null))
  );
$$;
revoke all on function public.admin_can_view_import_batch(uuid) from public, anon;
grant execute on function public.admin_can_view_import_batch(uuid) to authenticated;

drop policy import_batches_select on public.import_batches;
create policy import_batches_select on public.import_batches
  for select to authenticated using (public.admin_can_view_import_batch(id));
drop policy import_batch_items_select on public.import_batch_items;
create policy import_batch_items_select on public.import_batch_items
  for select to authenticated using (public.admin_can_view_import_batch(batch_id));
drop policy import_batch_sections_select on public.import_batch_sections;
create policy import_batch_sections_select on public.import_batch_sections
  for select to authenticated using (public.admin_can_view_import_batch(batch_id));

-- Replace only the identified uploader predicate in each effective review RPC.
-- pg_get_functiondef preserves signatures, defaults and function-local settings.
-- Existing mutation permission, audit, version and row-lock checks stay in place.
do $handover$
declare
  target record;
  definition text;
begin
  for target in select * from (values
      ('public.admin_apply_import_reparse(uuid,jsonb,text)', 'v_batch.created_by is distinct from v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_apply_reprocess_theory(uuid,text,jsonb,jsonb,jsonb)', 'v_batch.created_by is distinct from v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_approve_and_save_import_item(uuid,timestamp with time zone,jsonb,boolean,text[],text,uuid)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_attach_import_unsupported_replacement(uuid,timestamp with time zone,integer,jsonb,boolean,text)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_bulk_confirm_import_answers(uuid,uuid[])', 'created_by = v_uid', 'public.admin_can_view_import_batch(id)'),
      ('public.admin_patch_import_item_working(uuid,jsonb,timestamp with time zone,boolean)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_preview_import_reparse(uuid,jsonb)', 'v_batch.created_by is distinct from v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_preview_reprocess_theory(uuid,jsonb,jsonb,jsonb)', 'v_batch.created_by is distinct from v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_publish_import_paper(uuid)', 'v_batch.created_by <> v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_reassign_import_unsupported_paragraph(uuid,timestamp with time zone,integer,uuid,text)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_refresh_import_batch_duplicates(uuid)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_resolve_import_item_warning(uuid,timestamp with time zone,text,text)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_resolve_import_unsupported_blank(uuid,timestamp with time zone,integer)', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.admin_save_import_batch_item(uuid)', 'v_batch.created_by <> v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_save_import_item(uuid,timestamp with time zone,jsonb,boolean,text[],text,uuid)', 'v_batch.created_by <> v_uid', 'not public.admin_can_view_import_batch(v_batch.id)'),
      ('public.admin_update_import_batch_item(uuid,timestamp with time zone,jsonb,text,text,uuid,boolean,text,text,text[])', 'b.created_by = v_uid', 'public.admin_can_view_import_batch(b.id)'),
      ('public.theory_import_require_owner(uuid)', 'created_by = v_uid', 'public.admin_can_view_import_batch(id)')
  ) as changes(signature, old_check, new_check)
  loop
    definition := pg_get_functiondef(to_regprocedure(target.signature));
    if definition is null
       or strpos(definition, target.old_check) = 0
       or length(definition) - length(replace(definition, target.old_check, '')) <> length(target.old_check) then
      raise exception 'Expected one uploader check in %', target.signature;
    end if;
    execute replace(definition, target.old_check, target.new_check);
  end loop;
end;
$handover$;

-- Moving a batch between active and archived does not mutate paper membership
-- or remove any data. Authorise and compare the status while holding its lock.
create function public.admin_set_import_archive_state(p_batch_id uuid, p_archived boolean, p_expected_status text)
returns boolean
language plpgsql security definer set search_path = ''
set lock_timeout = '3s'
as $$
declare
  current_status text;
  next_status text := case when p_archived then 'abandoned' else 'in_review' end;
begin
  if not public.admin_can_contribute_content() or not public.admin_can_view_import_batch(p_batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select status into current_status from public.import_batches where id = p_batch_id for update;
  if current_status = next_status then return false; end if;
  if current_status is null or current_status is distinct from p_expected_status
     or (not p_archived and current_status <> 'abandoned') then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  update public.import_batches set status = next_status, updated_at = clock_timestamp() where id = p_batch_id;
  perform public.admin_write_audit(auth.uid(), case when p_archived then 'import_abandon' else 'import_restore' end,
    'import_batches', p_batch_id, jsonb_build_object('previousStatus', current_status));
  return true;
end;
$$;
revoke all on function public.admin_set_import_archive_state(uuid,boolean,text) from public, anon;
grant execute on function public.admin_set_import_archive_state(uuid,boolean,text) to authenticated;
