-- 024: Import Centre stale-edit conflicts must not use SQLSTATE 40001.
-- Requires 023. Recreates two RPCs from 023 unchanged except for the conflict error code.
--
-- PostgREST 14 treats 40001 (serialization_failure) as retryable and re-runs the transaction.
-- IMPORT_CONFLICT is deterministic (the caller's expected_updated_at is stale), so every retry
-- fails the same way while re-taking the row lock: CPU spins, sessions sit idle in transaction
-- and other edits of the same item block. P0001 is a normal, non-retryable PL/pgSQL error.
-- The message stays 'IMPORT_CONFLICT', which is what the application matches on.
--
-- Signatures, security definer, search_path, grants and all other checks are unchanged.

create or replace function public.admin_update_import_batch_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb,
  p_review_state text,
  p_duplicate_decision text,
  p_linked_question_id uuid,
  p_answer_confirmed boolean,
  p_review_event text default null,
  p_event_ref text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_history jsonb;
  v_next_state text := coalesce(nullif(trim(p_review_state), ''), 'pending');
  v_updated_at timestamptz;
  v_decision text := nullif(trim(p_duplicate_decision), '');
  v_event text := nullif(trim(p_review_event), '');
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_next_state not in ('pending', 'approved', 'excluded') then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_decision is not null and v_decision not in ('new', 'link_existing') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_event is not null and v_event not in (
    'correction', 'answer_confirmed', 'duplicate_decision', 'approved', 'excluded'
  ) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item
  from public.import_batch_items
  where id = p_item_id
  for update;

  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.review_state = 'excluded' and v_next_state <> 'excluded' then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  if v_decision = 'link_existing' then
    if p_linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from jsonb_array_elements(coalesce(v_item.duplicate_matches, '[]'::jsonb)) m
      where m ->> 'targetType' = 'bank_question'
        and m ->> 'questionId' = p_linked_question_id::text
    ) then
      raise exception 'IMPORT_LINK_TARGET_INVALID' using errcode = '23514';
    end if;
  end if;

  v_history := coalesce(v_item.review_history, '[]'::jsonb);
  if v_event is not null then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', v_event,
      'note', nullif(trim(p_event_ref), '')
    ));
  elsif p_working is distinct from v_item.working then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'correction'
    ));
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    working = p_working,
    review_state = v_next_state,
    duplicate_decision = v_decision,
    linked_question_id = p_linked_question_id,
    answer_confirmed = coalesce(p_answer_confirmed, false),
    answer_confirmed_by = case when coalesce(p_answer_confirmed, false) then v_uid else null end,
    answer_confirmed_at = case when coalesce(p_answer_confirmed, false) then now() else null end,
    review_history = v_history,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  return v_updated_at;
end;
$$;

revoke all on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
) from public, anon;
grant execute on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
) to authenticated;

create or replace function public.admin_resolve_import_item_warning(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_warning_code text,
  p_resolution_note text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text := nullif(trim(p_warning_code), '');
  v_updated_at timestamptz;
  v_found boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or v_code is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = v_code and w ->> 'severity' = 'error'
  ) into v_found;

  if not v_found then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  if coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then
    return v_item.updated_at;
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    resolved_warnings = coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code),
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'warning_resolved',
      'note', coalesce(nullif(trim(p_resolution_note), ''), v_code)
    )),
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_resolve_warning',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('warningCode', v_code, 'note', nullif(trim(p_resolution_note), ''))
  );

  return v_updated_at;
end;
$$;

revoke all on function public.admin_resolve_import_item_warning(
  uuid, timestamptz, text, text
) from public, anon;
grant execute on function public.admin_resolve_import_item_warning(
  uuid, timestamptz, text, text
) to authenticated;
