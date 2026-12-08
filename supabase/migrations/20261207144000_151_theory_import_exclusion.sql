create function public.admin_set_theory_import_exclusion(
  p_item_id uuid, p_expected_updated_at timestamptz, p_reason text
)
returns timestamptz
language plpgsql security definer set search_path = ''
set lock_timeout = '5s'
as $$
declare
  item public.import_batch_items%rowtype;
  reason text := nullif(btrim(p_reason), '');
  actor uuid := auth.uid();
  stamped_at timestamptz;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into item from public.import_batch_items where id = p_item_id for update;
  if not found or not public.admin_can_view_import_batch(item.batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if item.item_kind is distinct from 'theory' or item.review_state = 'saved'
     or (reason is null and (p_reason is not null or item.review_state <> 'excluded'))
     or length(reason) > 500 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set review_state = case when reason is null then 'pending' else 'excluded' end,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', clock_timestamp(), 'by', actor, 'kind', case when reason is null then 'restored' else 'excluded' end,
        'note', reason)),
      updated_by = actor, updated_at = clock_timestamp()
  where id = p_item_id
  returning updated_at into stamped_at;
  return stamped_at;
end;
$$;

revoke all on function public.admin_set_theory_import_exclusion(uuid, timestamptz, text) from public, anon;
grant execute on function public.admin_set_theory_import_exclusion(uuid, timestamptz, text) to authenticated;
