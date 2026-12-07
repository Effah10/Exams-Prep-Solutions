-- 101: Bulk confirm must exclude theory items and ambiguous/duplicate option labels.
-- Also provides an internal-safe working patch used by mixed-paper classification recovery.
-- Forward-only; does not rewrite 096–100.

create or replace function public.import_option_labels_unique(p_options jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    jsonb_typeof(coalesce(p_options, '[]'::jsonb)) = 'array'
    and jsonb_array_length(coalesce(p_options, '[]'::jsonb)) > 0
    and (
      select count(*)
      from (
        select upper(trim(coalesce(opt->>'label', ''))) as label
        from jsonb_array_elements(coalesce(p_options, '[]'::jsonb)) opt
      ) labels
      where label <> ''
    ) = jsonb_array_length(coalesce(p_options, '[]'::jsonb))
    and (
      select count(distinct upper(trim(coalesce(opt->>'label', ''))))
      from jsonb_array_elements(coalesce(p_options, '[]'::jsonb)) opt
      where upper(trim(coalesce(opt->>'label', ''))) <> ''
    ) = jsonb_array_length(coalesce(p_options, '[]'::jsonb));
$$;

create or replace function public.import_selected_option_unambiguous(p_options jsonb, p_label text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    nullif(trim(coalesce(p_label, '')), '') is not null
    and (
      select count(*)
      from jsonb_array_elements(coalesce(p_options, '[]'::jsonb)) opt
      where upper(trim(coalesce(opt->>'label', ''))) = upper(trim(p_label))
    ) = 1;
$$;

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
      and coalesce(i.item_kind, 'objective') is distinct from 'theory'
      and i.review_state not in ('saved', 'excluded')
      and not i.answer_confirmed
      and jsonb_array_length(coalesce(i.extracted -> 'options', '[]'::jsonb)) >= 2
      and public.import_option_labels_unique(coalesce(i.working -> 'options', '[]'::jsonb))
      and public.import_option_labels_unique(coalesce(i.extracted -> 'options', '[]'::jsonb))
      and public.import_selected_option_unambiguous(
        coalesce(i.working -> 'options', '[]'::jsonb),
        i.working ->> 'correctOptionLabel'
      )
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

create or replace function public.admin_patch_import_item_working(
  p_item_id uuid,
  p_working jsonb,
  p_clear_answer_confirmed boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_updated timestamptz;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select i.* into v_item
  from public.import_batch_items i
  join public.import_batches b on b.id = i.batch_id
  where i.id = p_item_id
    and b.created_by = v_uid
  for update of i;

  if not found then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_SAVED' using errcode = '55000';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  update public.import_batch_items
  set
    working = p_working,
    answer_confirmed = case when p_clear_answer_confirmed then false else answer_confirmed end,
    answer_confirmed_at = case when p_clear_answer_confirmed then null else answer_confirmed_at end,
    answer_confirmed_by = case when p_clear_answer_confirmed then null else answer_confirmed_by end,
    review_state = case
      when p_clear_answer_confirmed and review_state = 'approved' then 'pending'
      else review_state
    end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  return jsonb_build_object('id', p_item_id, 'updatedAt', v_updated);
end;
$$;

revoke all on function public.admin_patch_import_item_working(uuid, jsonb, boolean) from public, anon;
grant execute on function public.admin_patch_import_item_working(uuid, jsonb, boolean) to authenticated;
