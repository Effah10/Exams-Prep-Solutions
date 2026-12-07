-- 029: Saved import questions take their place on the paper by original number. Requires 028.
-- Until now each saved question was appended, so the paper's order was the order of saving:
-- a question reviewed or retried later ended up last. A new link now goes after the last
-- member numbered lower, and the members after it move down one place. Questions without an
-- original number are still appended. Existing paper order is not changed.
-- Members already on the paper keep their relative order; only those after the new one move.
-- Only admin_save_import_batch_item changes; its checks and writes are otherwise as in 023.
-- Membership is checked under the paper lock, so two imports saving to one paper cannot both
-- act on an outdated view. Replacing the function resets lock_timeout, so 025's value is set again.

create or replace function public.admin_save_import_batch_item(p_item_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_working jsonb;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_correct text;
  v_qid uuid;
  v_payload jsonb;
  v_order integer;
  v_i integer := 0;
  v_on_paper boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.exam_paper_id is null then
    raise exception 'IMPORT_PAPER_REQUIRED' using errcode = '23514';
  end if;

  if v_item.saved_question_id is not null then
    return v_item.saved_question_id;
  end if;

  if v_item.review_state <> 'approved' then
    raise exception 'IMPORT_ITEM_NOT_APPROVED' using errcode = '23514';
  end if;
  if not v_item.answer_confirmed then
    raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514';
  end if;

  if public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings) then
    raise exception 'IMPORT_BLOCKING_WARNINGS' using errcode = '23514';
  end if;

  if jsonb_array_length(coalesce(v_item.duplicate_matches, '[]'::jsonb)) > 0 then
    if v_item.duplicate_decision is null then
      raise exception 'IMPORT_DUPLICATE_DECISION_REQUIRED' using errcode = '23514';
    end if;
    if v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
  end if;

  v_working := v_item.working;

  if v_item.duplicate_decision = 'link_existing' then
    v_qid := coalesce(v_item.linked_question_id, v_item.saved_question_id);
    if v_qid is null then raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514'; end if;
  else
    v_correct := nullif(trim(v_working ->> 'correctOptionLabel'), '');
    if v_correct is null then raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514'; end if;

    for v_opt in select * from jsonb_array_elements(coalesce(v_working -> 'options', '[]'::jsonb)) loop
      v_i := v_i + 1;
      v_options := v_options || jsonb_build_array(jsonb_build_object(
        'option_label', v_opt ->> 'label',
        'option_text', v_opt ->> 'text',
        'is_correct', (upper(v_opt ->> 'label') = upper(v_correct)),
        'display_order', v_i
      ));
    end loop;

    v_payload := jsonb_build_object(
      'subject_id', (select subject_id from public.exam_papers where id = v_batch.exam_paper_id),
      'topic_id', nullif(v_working ->> 'topicId', ''),
      'question_type', 'objective',
      'question_text', trim(v_working ->> 'questionText'),
      'year', (select year from public.exam_papers where id = v_batch.exam_paper_id),
      'source', v_batch.source_filename,
      'difficulty', nullif(v_working ->> 'difficulty', ''),
      'explanation', nullif(trim(v_working ->> 'explanation'), ''),
      'status', 'draft',
      'options', v_options
    );

    v_qid := public.admin_save_question(v_payload);
  end if;

  perform 1 from public.exam_papers where id = v_batch.exam_paper_id for update;

  select exists (
    select 1 from public.exam_paper_questions
    where paper_id = v_batch.exam_paper_id and question_id = v_qid
  ) into v_on_paper;

  if not v_on_paper then
    if v_item.source_number is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions where paper_id = v_batch.exam_paper_id;
    else
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions
      where paper_id = v_batch.exam_paper_id and source_number < v_item.source_number;
    end if;

    set constraints public.exam_paper_questions_display_order_key deferred;
    update public.exam_paper_questions
    set display_order = display_order + 1
    where paper_id = v_batch.exam_paper_id and display_order >= v_order;

    perform public.admin_save_exam_paper_question(jsonb_build_object(
      'paper_id', v_batch.exam_paper_id,
      'question_id', v_qid,
      'source_number', v_item.source_number,
      'source_label', nullif(trim(v_working ->> 'sourceLabel'), ''),
      'display_order', v_order
    ));
    set constraints public.exam_paper_questions_display_order_key immediate;
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
  where id = p_item_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_save_item',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'batchId', v_batch.id,
      'sourceNumber', v_item.source_number,
      'questionId', v_qid,
      'linked', v_item.duplicate_decision = 'link_existing'
    )
  );

  return v_qid;
exception
  when unique_violation then
    raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_import_batch_item(uuid) from public, anon;
grant execute on function public.admin_save_import_batch_item(uuid) to authenticated;
