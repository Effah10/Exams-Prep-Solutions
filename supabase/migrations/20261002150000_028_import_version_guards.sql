-- 028: Import version checks. Requires 027. Does not change 023–027.
-- A page load must not move item versions when duplicate matches are unchanged.
-- Matches are ordered by stable ids before that comparison. An item's own saved
-- question is not one of its bank candidates; a real match to another question,
-- and a link already chosen for that question, stay in place.
-- Bulk confirmation returns the versions it wrote. Save checks the caller's version
-- before any internal write, then lets those writes proceed on the locked row.

create or replace function public.admin_refresh_import_batch_duplicates(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_subject uuid;
  v_current record;
  v_matches jsonb;
  v_key text;
  v_bank record;
  v_peer record;
  v_count integer := 0;
  v_decision text;
  v_link uuid;
  v_sorted jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select p.subject_id
  into v_subject
  from public.import_batches b
  left join public.exam_papers p on p.id = b.exam_paper_id
  where b.id = p_batch_id and b.created_by = v_uid;

  if not found then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_subject is null then
    return 0;
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_current in
    select i.id, i.working, i.duplicate_decision, i.linked_question_id, i.duplicate_matches, i.saved_question_id
    from public.import_batch_items i
    where i.batch_id = p_batch_id
    order by i.id
    for update
  loop
    v_matches := '[]'::jsonb;
    v_key := v_subject::text || '::'
      || public.import_normalize_text(v_current.working ->> 'questionText') || '::'
      || public.import_option_signature(v_current.working -> 'options');

    for v_bank in
      select q.id,
             q.question_text,
             coalesce(
               jsonb_agg(jsonb_build_object('label', o.option_label, 'text', o.option_text)
                 order by o.display_order) filter (where o.id is not null),
               '[]'::jsonb
             ) as options
      from public.questions q
      left join public.question_options o on o.question_id = q.id
      where q.subject_id = v_subject
        and q.question_type = 'objective'
        and (
          q.id is distinct from v_current.saved_question_id
          or q.id is not distinct from v_current.linked_question_id
        )
      group by q.id, q.question_text
      order by q.id
    loop
      if v_subject::text || '::'
         || public.import_normalize_text(v_bank.question_text) || '::'
         || public.import_option_signature(v_bank.options) = v_key then
        v_matches := v_matches || jsonb_build_array(jsonb_build_object(
          'targetType', 'bank_question',
          'questionId', v_bank.id,
          'preview', left(public.import_normalize_text(v_bank.question_text), 120),
          'kind', 'exact'
        ));
      end if;
    end loop;

    for v_peer in
      select i2.id, i2.working
      from public.import_batch_items i2
      where i2.batch_id = p_batch_id and i2.id <> v_current.id
      order by i2.id
    loop
      if v_subject::text || '::'
         || public.import_normalize_text(v_peer.working ->> 'questionText') || '::'
         || public.import_option_signature(v_peer.working -> 'options') = v_key then
        v_matches := v_matches || jsonb_build_array(jsonb_build_object(
          'targetType', 'import_item',
          'itemId', v_peer.id,
          'preview', left(v_peer.working ->> 'questionText', 120),
          'kind', 'batch_exact'
        ));
      end if;
    end loop;

    select coalesce(
      jsonb_agg(
        elem
        order by coalesce(elem ->> 'questionId', elem ->> 'itemId'), elem ->> 'targetType'
      ),
      '[]'::jsonb
    )
    into v_sorted
    from jsonb_array_elements(v_matches) as elem;
    v_matches := v_sorted;

    v_decision := case
      when jsonb_array_length(v_matches) = 0 then null
      when v_current.duplicate_decision = 'link_existing'
        and v_current.linked_question_id is not null
        and exists (
          select 1 from jsonb_array_elements(v_matches) m
          where m ->> 'targetType' = 'bank_question'
            and m ->> 'questionId' = v_current.linked_question_id::text
        ) then v_current.duplicate_decision
      when v_current.duplicate_decision = 'new' and jsonb_array_length(v_matches) > 0 then v_current.duplicate_decision
      else null
    end;
    v_link := case
      when jsonb_array_length(v_matches) = 0 then null
      when v_current.duplicate_decision = 'link_existing'
        and v_current.linked_question_id is not null
        and exists (
          select 1 from jsonb_array_elements(v_matches) m
          where m ->> 'targetType' = 'bank_question'
            and m ->> 'questionId' = v_current.linked_question_id::text
        ) then v_current.linked_question_id
      else null
    end;

    -- Opening the import must not invalidate an editor when nothing about duplicates changed.
    if v_matches is distinct from coalesce(v_current.duplicate_matches, '[]'::jsonb)
       or v_decision is distinct from v_current.duplicate_decision
       or v_link is distinct from v_current.linked_question_id
    then
      update public.import_batch_items
      set
        duplicate_matches = v_matches,
        duplicate_decision = v_decision,
        linked_question_id = v_link,
        updated_at = now()
      where id = v_current.id;
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.admin_refresh_import_batch_duplicates(uuid) from public, anon;
grant execute on function public.admin_refresh_import_batch_duplicates(uuid) to authenticated;

drop function if exists public.admin_bulk_confirm_import_answers(uuid);

create or replace function public.admin_bulk_confirm_import_answers(p_batch_id uuid)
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

revoke all on function public.admin_bulk_confirm_import_answers(uuid) from public, anon;
grant execute on function public.admin_bulk_confirm_import_answers(uuid) to authenticated;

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
  v_checked timestamptz;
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

  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  v_checked := v_item.updated_at;

  if v_item.review_state = 'saved' and v_item.saved_question_id is not null then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if v_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'pending' where id = p_item_id;
    select updated_at into v_checked from public.import_batch_items where id = p_item_id;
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
    v_checked,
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
