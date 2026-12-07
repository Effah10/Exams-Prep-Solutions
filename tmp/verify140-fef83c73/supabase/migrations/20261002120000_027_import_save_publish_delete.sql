-- 027: One Save for an import item, publish the paper, and delete an abandoned import.
-- Requires 026. Does not change 023–026. Not applied to the live database.

create or replace function public.admin_save_import_item(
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
  v_batch public.import_batches%rowtype;
  v_status public.question_status;
  v_extracted text;
  v_selected text;
  v_confirmed boolean;
  v_event text;
  v_ready boolean;
  v_qid uuid;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_i integer := 0;
  v_correct text;
  v_content_valid boolean := false;
  v_bank_current boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found or v_batch.created_by <> v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_item.review_state = 'saved' and v_item.saved_question_id is not null then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if v_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'pending' where id = p_item_id;
  end if;

  v_extracted := upper(coalesce(v_item.extracted #>> '{answer,label}', ''));
  v_selected := upper(coalesce(nullif(trim(p_working ->> 'correctOptionLabel'), ''), ''));
  -- Choosing a different option is the admin's answer. An unchanged extracted candidate is not.
  if v_selected <> '' and v_selected is distinct from v_extracted then
    v_confirmed := true;
    v_event := 'answer_confirmed';
  else
    v_confirmed := coalesce(p_answer_confirmed, false);
    v_event := case when v_confirmed then 'answer_confirmed' else 'correction' end;
  end if;

  perform public.admin_update_import_batch_item(
    p_item_id,
    p_expected_updated_at,
    p_working,
    'pending',
    p_duplicate_decision,
    p_linked_question_id,
    v_confirmed,
    v_event,
    null,
    p_acknowledge_warnings
  );

  select * into v_item from public.import_batch_items where id = p_item_id;

  v_ready := v_item.review_state <> 'excluded'
    and v_item.answer_confirmed
    and v_batch.exam_paper_id is not null
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
      where (
        w ->> 'severity' = 'error'
        or (
          w ->> 'severity' = 'warning'
          and (w ->> 'code' = 'missing_explanation' or coalesce(w ->> 'code', '') like 'explanation_%')
        )
      )
      and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
    )
    and (
      jsonb_array_length(coalesce(v_item.duplicate_matches, '[]'::jsonb)) = 0
      or (
        v_item.duplicate_decision = 'new'
        or (v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is not null)
      )
    )
    and nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is not null;

  if v_ready and v_item.saved_question_id is null then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'approved' where id = p_item_id;
    v_qid := public.admin_save_import_batch_item(p_item_id);
  elsif v_item.saved_question_id is not null and v_item.duplicate_decision is distinct from 'link_existing' then
    v_correct := nullif(trim(v_item.working ->> 'correctOptionLabel'), '');
    for v_opt in select * from jsonb_array_elements(coalesce(v_item.working -> 'options', '[]'::jsonb)) loop
      v_i := v_i + 1;
      v_options := v_options || jsonb_build_array(jsonb_build_object(
        'option_label', v_opt ->> 'label',
        'option_text', v_opt ->> 'text',
        'is_correct', (upper(coalesce(v_opt ->> 'label', '')) = upper(coalesce(v_correct, ''))),
        'display_order', v_i
      ));
    end loop;
    v_content_valid := v_correct is not null
      and v_i between 2 and 8
      and (select count(*) from jsonb_array_elements(v_options) o where coalesce((o ->> 'is_correct')::boolean, false)) = 1
      and nullif(trim(v_item.working ->> 'questionText'), '') is not null;
    -- A ready review is not a valid question. Skip the bank write and keep the item in review.
    if v_content_valid then
      v_qid := public.admin_save_question(jsonb_build_object(
        'id', v_item.saved_question_id,
        'subject_id', (select subject_id from public.exam_papers where id = v_batch.exam_paper_id),
        'topic_id', nullif(v_item.working ->> 'topicId', ''),
        'question_type', 'objective',
        'question_text', trim(v_item.working ->> 'questionText'),
        'year', (select year from public.exam_papers where id = v_batch.exam_paper_id),
        'source', v_batch.source_filename,
        'difficulty', nullif(v_item.working ->> 'difficulty', ''),
        'explanation', nullif(trim(v_item.working ->> 'explanation'), ''),
        'status', 'draft',
        'options', v_options
      ));
      v_bank_current := v_qid is not null;
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    if v_ready and v_bank_current then
      update public.import_batch_items
      set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
      where id = p_item_id;
    else
      update public.import_batch_items
      set review_state = 'pending',
          review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
          )),
          updated_by = v_uid,
          updated_at = now()
      where id = p_item_id;
    end if;
  elsif not v_ready then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items
    set review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
        )),
        updated_by = v_uid,
        updated_at = now()
    where id = p_item_id and review_state <> 'excluded';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id;
  return jsonb_build_object(
    'updatedAt', v_item.updated_at,
    'reviewState', v_item.review_state,
    'answerConfirmed', v_item.answer_confirmed,
    'savedQuestionId', v_item.saved_question_id,
    'resolvedWarnings', coalesce(v_item.resolved_warnings, '[]'::jsonb),
    'explanation', v_item.working ->> 'explanation',
    'held', v_item.review_state = 'pending'
      and coalesce(v_item.review_history -> (jsonb_array_length(v_item.review_history) - 1) ->> 'kind', '') = 'held'
  );
end;
$$;

revoke all on function public.admin_save_import_item(uuid, timestamptz, jsonb, boolean, text[], text, uuid) from public, anon;
grant execute on function public.admin_save_import_item(uuid, timestamptz, jsonb, boolean, text[], text, uuid) to authenticated;

create or replace function public.admin_publish_import_paper(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_paper public.exam_papers%rowtype;
  v_issues jsonb := '[]'::jsonb;
  v_row record;
  v_saved integer := 0;
  v_ready jsonb;
begin
  if not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.exam_paper_id is null then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'paper_required')));
  end if;
  select * into v_paper from public.exam_papers where id = v_batch.exam_paper_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'paper_required')));
  end if;
  if v_paper.status = 'published' then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'already_published')));
  end if;

  for v_row in
    select i.source_number, i.sequence, i.review_state, i.answer_confirmed, i.saved_question_id, q.status, q.explanation
    from public.import_batch_items i
    left join public.questions q on q.id = i.saved_question_id
    where i.batch_id = p_batch_id and i.review_state <> 'excluded'
    order by i.sequence
    for update of i
  loop
    if v_row.review_state <> 'saved' or v_row.saved_question_id is null then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object(
        'code', 'needs_review', 'number', coalesce(v_row.source_number, v_row.sequence)
      ));
    elsif not v_row.answer_confirmed then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object(
        'code', 'unconfirmed', 'number', coalesce(v_row.source_number, v_row.sequence)
      ));
    elsif nullif(trim(v_row.explanation), '') is null then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object(
        'code', 'explanation', 'number', coalesce(v_row.source_number, v_row.sequence)
      ));
    elsif v_row.status not in ('draft', 'published') then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object(
        'code', 'not_publishable', 'number', coalesce(v_row.source_number, v_row.sequence)
      ));
    else
      v_saved := v_saved + 1;
    end if;
  end loop;

  if v_paper.expected_question_count is not null and v_saved <> v_paper.expected_question_count then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object(
      'code', 'count', 'expected', v_paper.expected_question_count, 'actual', v_saved
    ));
  end if;

  if jsonb_array_length(v_issues) > 0 then
    return jsonb_build_object('ok', false, 'issues', v_issues);
  end if;

  update public.questions q
  set status = 'published'
  from public.import_batch_items i
  where i.batch_id = p_batch_id
    and i.review_state = 'saved'
    and i.saved_question_id = q.id
    and q.status = 'draft';

  v_ready := public.exam_paper_readiness(v_paper.id);
  if not coalesce((v_ready ->> 'ready')::boolean, false) then
    raise exception 'PAPER_NOT_READY:%', v_ready::text using errcode = '23514';
  end if;

  perform public.admin_set_exam_paper_status(v_paper.id, 'published', false);
  return jsonb_build_object('ok', true, 'paperId', v_paper.id, 'issues', '[]'::jsonb);
end;
$$;

revoke all on function public.admin_publish_import_paper(uuid) from public, anon;
grant execute on function public.admin_publish_import_paper(uuid) to authenticated;

-- Permanently removes an abandoned import from the list. Eligible unused drafts are optional.
-- Published questions, shared questions, published papers and attempts are kept at every admin level.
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
      v_linked := v_row.duplicate_decision = 'link_existing'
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
