-- 026: Import review corrections, restore, controlled removal, and one-step draft save.
-- Requires 023–025. Does not change RLS or question publication rules.
-- Recreating the review RPCs resets lock_timeout, so it is set again here.
-- Not applied to the live database yet; 024 and 025 stay as they are.

-- Punctuation-preserving comparison. import_normalize_text strips + and −, so it
-- must not decide whether an answer confirmation is still valid.
create or replace function public.import_answer_content_changed(p_before jsonb, p_after jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_label text;
begin
  if public.import_confirmation_text(p_before ->> 'questionText')
     is distinct from public.import_confirmation_text(p_after ->> 'questionText') then
    return true;
  end if;
  if upper(coalesce(p_before ->> 'correctOptionLabel', ''))
     is distinct from upper(coalesce(p_after ->> 'correctOptionLabel', '')) then
    return true;
  end if;
  if jsonb_array_length(coalesce(p_before -> 'options', '[]'::jsonb))
     <> jsonb_array_length(coalesce(p_after -> 'options', '[]'::jsonb)) then
    return true;
  end if;
  for v_before in select * from jsonb_array_elements(coalesce(p_before -> 'options', '[]'::jsonb)) loop
    v_label := upper(coalesce(v_before ->> 'label', ''));
    select w into v_after
    from jsonb_array_elements(coalesce(p_after -> 'options', '[]'::jsonb)) w
    where upper(coalesce(w ->> 'label', '')) = v_label
    limit 1;
    if v_after is null
       or public.import_confirmation_text(v_before ->> 'text')
          is distinct from public.import_confirmation_text(v_after ->> 'text') then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke all on function public.import_answer_content_changed(jsonb, jsonb) from public, anon, authenticated;

drop function if exists public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
);

create or replace function public.admin_update_import_batch_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb,
  p_review_state text,
  p_duplicate_decision text,
  p_linked_question_id uuid,
  p_answer_confirmed boolean,
  p_review_event text default null,
  p_event_ref text default null,
  p_acknowledge_warnings text[] default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_history jsonb;
  v_resolved jsonb;
  v_code text;
  v_answer_confirmed boolean;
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
    'correction', 'answer_confirmed', 'duplicate_decision', 'approved', 'excluded', 'restored'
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
  if v_item.review_state = 'excluded' and v_next_state not in ('excluded', 'pending') then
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

  -- Explanation-only edits keep confirmation. Question, option or label edits clear it
  -- unless this call explicitly confirms the working copy being saved.
  -- import_confirmation_text keeps mathematical signs, so + and − stay different.
  v_answer_confirmed := coalesce(p_answer_confirmed, false);
  if public.import_answer_content_changed(v_item.working, p_working)
     and coalesce(v_event, '') not in ('answer_confirmed', 'approved')
  then
    v_answer_confirmed := false;
  end if;

  v_history := coalesce(v_item.review_history, '[]'::jsonb);
  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  if p_acknowledge_warnings is not null then
    foreach v_code in array p_acknowledge_warnings loop
      if exists (
        select 1
        from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
        where w ->> 'code' = v_code
      ) and not v_resolved @> jsonb_build_array(v_code) then
        v_resolved := v_resolved || jsonb_build_array(v_code);
        v_history := v_history || jsonb_build_array(jsonb_build_object(
          'at', now(),
          'by', v_uid,
          'kind', 'warning_resolved',
          'note', v_code
        ));
      end if;
    end loop;
  end if;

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
    answer_confirmed = v_answer_confirmed,
    answer_confirmed_by = case when v_answer_confirmed then v_uid else null end,
    answer_confirmed_at = case when v_answer_confirmed then coalesce(v_item.answer_confirmed_at, now()) else null end,
    resolved_warnings = v_resolved,
    review_history = v_history,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  return v_updated_at;
end;
$$;

revoke all on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text, text[]
) from public, anon;
grant execute on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text, text[]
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
set lock_timeout = '5s'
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
    where w ->> 'code' = v_code and w ->> 'severity' in ('error', 'warning')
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

-- Why a bank question created or linked by an import must be kept.
-- null means a draft created by this import can be deleted.
create or replace function public.import_question_keep_reason(
  p_question_id uuid,
  p_batch_id uuid,
  p_paper_id uuid,
  p_linked boolean
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status public.question_status;
begin
  if p_linked then
    return 'linked_existing';
  end if;
  if p_question_id is null then
    return null;
  end if;

  select status into v_status from public.questions where id = p_question_id;
  if not found then
    return 'missing';
  end if;
  if v_status <> 'draft' then
    return 'not_draft';
  end if;
  if exists (select 1 from public.attempt_questions where question_id = p_question_id) then
    return 'used_in_attempt';
  end if;
  if exists (select 1 from public.exam_questions where question_id = p_question_id) then
    return 'exam_linked';
  end if;
  if p_paper_id is not null and exists (
    select 1 from public.exam_papers where id = p_paper_id and status = 'archived'
  ) then
    return 'paper_archived';
  end if;
  if p_paper_id is not null and exists (
    select 1 from public.exam_papers
    where id = p_paper_id and status = 'published'
  ) then
    return 'paper_published';
  end if;
  if exists (
    select 1 from public.exam_paper_questions
    where question_id = p_question_id and paper_id is distinct from p_paper_id
  ) then
    return 'other_paper';
  end if;
  if exists (
    select 1 from public.import_batch_items
    where batch_id is distinct from p_batch_id
      and (saved_question_id = p_question_id or linked_question_id = p_question_id)
  ) then
    return 'other_import';
  end if;
  return null;
end;
$$;

revoke all on function public.import_question_keep_reason(uuid, uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.admin_preview_import_removal(p_batch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_reason text;
  v_linked boolean;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;

  for v_row in
    select * from public.import_batch_items where batch_id = p_batch_id order by sequence
  loop
    v_linked := v_row.duplicate_decision = 'link_existing' or (
      v_row.saved_question_id is null and v_row.linked_question_id is not null
    );
    v_reason := public.import_question_keep_reason(
      coalesce(v_row.saved_question_id, case when v_linked then v_row.linked_question_id else null end),
      p_batch_id,
      v_batch.exam_paper_id,
      v_linked and coalesce(v_row.saved_question_id, v_row.linked_question_id) is not null
    );
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'itemId', v_row.id,
      'sourceNumber', v_row.source_number,
      'sequence', v_row.sequence,
      'preview', left(coalesce(v_row.working ->> 'questionText', ''), 140),
      'questionId', coalesce(v_row.saved_question_id, v_row.linked_question_id),
      'disposition', case
        when v_reason is null and v_row.saved_question_id is not null then 'delete_draft'
        else 'remove_item'
      end,
      'reason', v_reason
    ));
  end loop;

  return jsonb_build_object(
    'batchId', v_batch.id,
    'filename', v_batch.source_filename,
    'storagePath', v_batch.storage_path,
    'itemCount', jsonb_array_length(v_items),
    'items', v_items
  );
end;
$$;

revoke all on function public.admin_preview_import_removal(uuid) from public, anon;
grant execute on function public.admin_preview_import_removal(uuid) to authenticated;

create or replace function public.admin_remove_import_item(
  p_item_id uuid,
  p_delete_draft boolean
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
  v_batch public.import_batches%rowtype;
  v_reason text;
  v_linked boolean;
  v_qid uuid;
  v_deleted boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;

  v_linked := v_item.duplicate_decision = 'link_existing';
  v_qid := case when v_linked then v_item.linked_question_id else v_item.saved_question_id end;
  if v_qid is not null then
    perform 1 from public.questions where id = v_qid for update;
  end if;
  v_reason := public.import_question_keep_reason(v_qid, v_batch.id, v_batch.exam_paper_id, v_linked and v_qid is not null);

  perform set_config('eps.import_item_internal', '1', true);
  delete from public.import_batch_items where id = p_item_id;

  if p_delete_draft and v_reason is null and v_item.saved_question_id is not null then
    if v_batch.exam_paper_id is not null and exists (
      select 1 from public.exam_paper_questions
      where paper_id = v_batch.exam_paper_id and question_id = v_item.saved_question_id
    ) then
      perform public.admin_remove_exam_paper_question(v_batch.exam_paper_id, v_item.saved_question_id);
    end if;
    delete from public.questions where id = v_item.saved_question_id and status = 'draft';
    if not found then
      raise exception 'IMPORT_DELETE_BLOCKED' using errcode = 'P0001';
    end if;
    v_deleted := true;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_remove_item',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'batchId', v_batch.id,
      'sourceNumber', v_item.source_number,
      'filename', v_batch.source_filename,
      'questionId', v_qid,
      'deletedDraft', v_deleted,
      'keepReason', v_reason,
      'preview', left(coalesce(v_item.working ->> 'questionText', ''), 140)
    )
  );

  return jsonb_build_object('removedItemId', p_item_id, 'deletedDraft', v_deleted, 'keepReason', v_reason);
end;
$$;

revoke all on function public.admin_remove_import_item(uuid, boolean) from public, anon;
grant execute on function public.admin_remove_import_item(uuid, boolean) to authenticated;

create or replace function public.admin_remove_import_batch(
  p_batch_id uuid,
  p_delete_drafts boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_row record;
  v_reason text;
  v_linked boolean;
  v_qid uuid;
  v_deleted uuid[] := '{}';
  v_kept jsonb := '[]'::jsonb;
  v_removed integer := 0;
  v_path text;
  v_doomed uuid[] := '{}';
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.status = 'abandoned' then
    raise exception 'IMPORT_BATCH_ALREADY_REMOVED' using errcode = 'P0001';
  end if;

  for v_row in
    select * from public.import_batch_items where batch_id = p_batch_id order by sequence for update
  loop
    v_removed := v_removed + 1;
    v_linked := v_row.duplicate_decision = 'link_existing';
    v_qid := case when v_linked then v_row.linked_question_id else v_row.saved_question_id end;
    if v_qid is not null then
      perform 1 from public.questions where id = v_qid for update;
    end if;
    v_reason := public.import_question_keep_reason(v_qid, v_batch.id, v_batch.exam_paper_id, v_linked and v_qid is not null);

    if p_delete_drafts and v_reason is null and v_row.saved_question_id is not null then
      v_doomed := v_doomed || v_row.saved_question_id;
    elsif v_qid is not null then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object(
        'questionId', v_qid,
        'sourceNumber', v_row.source_number,
        'reason', coalesce(v_reason, 'not_saved_here')
      ));
    end if;
  end loop;

  v_path := v_batch.storage_path;
  perform set_config('eps.import_item_internal', '1', true);
  delete from public.import_batch_items where batch_id = p_batch_id;

  foreach v_qid in array v_doomed loop
    if v_batch.exam_paper_id is not null and exists (
      select 1 from public.exam_paper_questions
      where paper_id = v_batch.exam_paper_id and question_id = v_qid
    ) then
      perform public.admin_remove_exam_paper_question(v_batch.exam_paper_id, v_qid);
    end if;
    delete from public.questions where id = v_qid and status = 'draft';
    if not found then
      raise exception 'IMPORT_DELETE_BLOCKED' using errcode = 'P0001';
    end if;
    v_deleted := v_deleted || v_qid;
  end loop;

  update public.import_batches
  set status = 'abandoned', storage_path = null, updated_at = now()
  where id = p_batch_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_remove_batch',
    'import_batches',
    p_batch_id,
    jsonb_build_object(
      'filename', v_batch.source_filename,
      'sha256', v_batch.source_sha256,
      'removedItems', v_removed,
      'deletedQuestions', to_jsonb(v_deleted),
      'keptQuestions', v_kept,
      'storagePath', v_path
    )
  );

  return jsonb_build_object(
    'batchId', p_batch_id,
    'storagePath', v_path,
    'removedItems', v_removed,
    'deletedQuestions', to_jsonb(v_deleted),
    'keptQuestions', v_kept
  );
end;
$$;

revoke all on function public.admin_remove_import_batch(uuid, boolean) from public, anon;
grant execute on function public.admin_remove_import_batch(uuid, boolean) to authenticated;

-- Saves the submitted working copy, requires an explicit confirmation and explicit
-- warning acknowledgements, then creates the bank draft. One transaction: a failed
-- check keeps the previous row. A second call for an item that is already saved
-- returns the existing question and does not create another.
create or replace function public.admin_approve_and_save_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb,
  p_answer_confirmed boolean,
  p_acknowledge_warnings text[] default null,
  p_duplicate_decision text default null,
  p_linked_question_id uuid default null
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
  v_qid uuid;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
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

  if v_item.review_state = 'saved' and v_item.saved_question_id is not null then
    return jsonb_build_object(
      'updatedAt', v_item.updated_at,
      'reviewState', v_item.review_state,
      'answerConfirmed', v_item.answer_confirmed,
      'savedQuestionId', v_item.saved_question_id,
      'resolvedWarnings', coalesce(v_item.resolved_warnings, '[]'::jsonb),
      'explanation', v_item.working ->> 'explanation'
    );
  end if;

  perform public.admin_update_import_batch_item(
    p_item_id,
    p_expected_updated_at,
    p_working,
    'approved',
    p_duplicate_decision,
    p_linked_question_id,
    coalesce(p_answer_confirmed, false),
    'approved',
    null,
    p_acknowledge_warnings
  );

  select * into v_item from public.import_batch_items where id = p_item_id;

  if not v_item.answer_confirmed then
    raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where (
      w ->> 'severity' = 'error'
      or (
        w ->> 'severity' = 'warning'
        and (
          w ->> 'code' = 'missing_explanation'
          or coalesce(w ->> 'code', '') like 'explanation_%'
        )
      )
    )
    and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
  ) then
    raise exception 'IMPORT_WARNINGS_UNACKNOWLEDGED' using errcode = '23514';
  end if;

  v_qid := public.admin_save_import_batch_item(p_item_id);

  select * into v_item from public.import_batch_items where id = p_item_id;
  return jsonb_build_object(
    'updatedAt', v_item.updated_at,
    'reviewState', v_item.review_state,
    'answerConfirmed', v_item.answer_confirmed,
    'savedQuestionId', v_qid,
    'resolvedWarnings', coalesce(v_item.resolved_warnings, '[]'::jsonb),
    'explanation', v_item.working ->> 'explanation'
  );
end;
$$;

revoke all on function public.admin_approve_and_save_import_item(
  uuid, timestamptz, jsonb, boolean, text[], text, uuid
) from public, anon;
grant execute on function public.admin_approve_and_save_import_item(
  uuid, timestamptz, jsonb, boolean, text[], text, uuid
) to authenticated;
