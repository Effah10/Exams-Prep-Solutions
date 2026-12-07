-- 100: Allow bulk confirm for a selected subset of import items.
-- Preserves existing eligibility: only matching extracted candidates, no blocking warnings,
-- never overwrites staff edits (import_working_matches_extracted_candidate).
--
-- Rollout order (hosted):
--   1. Apply this migration first (drops the old one-arg overload; creates two-arg with
--      p_item_ids default null so existing PostgREST calls that send only p_batch_id still work).
--   2. Then activate app code that may pass p_item_ids for selected confirms.
-- Do not ship selected-item p_item_ids before this migration is applied.
-- Confirm-all (no p_item_ids) remains compatible with the pre-100 one-arg RPC when the
-- app omits the parameter entirely.

drop function if exists public.admin_bulk_confirm_import_answers(uuid);
drop function if exists public.admin_bulk_confirm_import_answers(uuid, uuid[]);

create or replace function public.admin_bulk_confirm_import_answers(
  p_batch_id uuid,
  p_item_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
  v_row record;
  v_items jsonb := '[]'::jsonb;
  v_updated timestamptz;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.import_batches where id = p_batch_id and created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_row in
    select i.*
    from public.import_batch_items i
    where i.batch_id = p_batch_id
      and (p_item_ids is null or i.id = any (p_item_ids))
      and i.review_state not in ('saved', 'excluded')
      and not i.answer_confirmed
      and jsonb_array_length(coalesce(i.extracted -> 'options', '[]'::jsonb)) >= 2
      and public.import_working_matches_extracted_candidate(i.working, i.extracted)
      and not public.import_batch_has_blocking_warnings(
        coalesce(i.warnings, '[]'::jsonb),
        coalesce(i.resolved_warnings, '[]'::jsonb)
      )
    order by i.sequence
    for update
  loop
    update public.import_batch_items
    set
      answer_confirmed = true,
      answer_confirmed_by = v_uid,
      answer_confirmed_at = now(),
      review_state = 'approved',
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object('at', now(), 'by', v_uid, 'kind', 'bulk_confirm')
      ),
      updated_by = v_uid,
      updated_at = now()
    where id = v_row.id
      and updated_at = v_row.updated_at
    returning updated_at into v_updated;

    if found then
      v_count := v_count + 1;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'id', v_row.id,
        'updatedAt', v_updated
      ));
    end if;
  end loop;

  return jsonb_build_object('count', v_count, 'items', v_items);
end;
$$;

revoke all on function public.admin_bulk_confirm_import_answers(uuid, uuid[]) from public, anon;
grant execute on function public.admin_bulk_confirm_import_answers(uuid, uuid[]) to authenticated;
