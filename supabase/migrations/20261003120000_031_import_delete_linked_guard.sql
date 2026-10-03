-- 031: Keep linked questions when an abandoned import is deleted. Requires 027.
-- Does not change 027-030.
--
-- 027 already locks the question and asks import_question_keep_reason whether the item
-- linked to an existing bank question. That protection is live. What 027 still misses is
-- a NULL duplicate_decision: `v_linked := duplicate_decision = 'link_existing'` is NULL,
-- so `not v_linked` is NULL and an unused draft this import created is reported as kept
-- instead of deleted. coalesce makes the linked test a real boolean. Deletion is still
-- reported only when a questions row was actually removed.

create or replace function public.admin_delete_abandoned_import(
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
  v_deleted uuid[] := '{}';
  v_kept jsonb := '[]'::jsonb;
  v_path text;
  v_linked boolean;
  v_qid uuid;
  v_removed integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.status <> 'abandoned' then
    raise exception 'IMPORT_NOT_ABANDONED' using errcode = '23514';
  end if;

  v_path := v_batch.storage_path;
  perform set_config('eps.import_item_internal', '1', true);

  if coalesce(p_delete_drafts, false) then
    for v_row in
      select * from public.import_batch_items
      where batch_id = p_batch_id
        and (saved_question_id is not null or linked_question_id is not null)
      for update
    loop
      v_linked := coalesce(v_row.duplicate_decision = 'link_existing', false)
        or (v_row.saved_question_id is null and v_row.linked_question_id is not null);
      v_qid := case
        when v_linked then coalesce(v_row.linked_question_id, v_row.saved_question_id)
        else v_row.saved_question_id
      end;
      if v_qid is not null then
        perform 1 from public.questions where id = v_qid for update;
      end if;
      v_reason := public.import_question_keep_reason(
        v_qid, p_batch_id, v_batch.exam_paper_id, v_linked and v_qid is not null
      );
      if v_reason is null and v_row.saved_question_id is not null and not v_linked then
        update public.import_batch_items set saved_question_id = null where id = v_row.id;
        delete from public.exam_paper_questions
        where question_id = v_row.saved_question_id and paper_id = v_batch.exam_paper_id;
        delete from public.questions where id = v_row.saved_question_id and status = 'draft';
        get diagnostics v_removed = row_count;
        if v_removed = 1 then
          v_deleted := array_append(v_deleted, v_row.saved_question_id);
        else
          v_kept := v_kept || jsonb_build_array(jsonb_build_object(
            'questionId', v_row.saved_question_id, 'reason', 'not_draft', 'number', coalesce(v_row.source_number, v_row.sequence)
          ));
        end if;
      elsif v_qid is not null then
        v_kept := v_kept || jsonb_build_array(jsonb_build_object(
          'questionId', v_qid, 'reason', coalesce(v_reason, 'not_saved_here'), 'number', coalesce(v_row.source_number, v_row.sequence)
        ));
      end if;
    end loop;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_delete_abandoned',
    'import_batches',
    p_batch_id,
    jsonb_build_object(
      'filename', v_batch.source_filename,
      'sha256', v_batch.source_sha256,
      'storagePath', v_path,
      'deletedQuestions', to_jsonb(v_deleted),
      'keptQuestions', v_kept
    )
  );

  delete from public.import_batches where id = p_batch_id;

  return jsonb_build_object(
    'storagePath', v_path,
    'deletedQuestions', to_jsonb(v_deleted),
    'keptQuestions', v_kept
  );
end;
$$;

revoke all on function public.admin_delete_abandoned_import(uuid, boolean) from public, anon;
grant execute on function public.admin_delete_abandoned_import(uuid, boolean) to authenticated;
