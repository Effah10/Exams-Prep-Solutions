-- 102: Harden recovery patch RPC and option validation (forward from applied 101).
-- - Require expected item revision on admin_patch_import_item_working
-- - Validate p_working / options; derive confirmation invalidation server-side
-- - Block patch when saved_question_id is set (not only review_state = saved)
-- - Safe option helpers for JSON null / non-array / missing / duplicate labels
-- - Reject ambiguous option labels on admin_save_import_item
-- - Atomic mixed-paper restage with fingerprint staleness checks

create or replace function public.import_option_labels_unique(p_options jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    p_options is not null
    and jsonb_typeof(p_options) = 'array'
    and jsonb_array_length(p_options) > 0
    and not exists (
      select 1
      from jsonb_array_elements(p_options) opt
      where nullif(trim(coalesce(opt ->> 'label', '')), '') is null
    )
    and (
      select count(*) = count(distinct upper(trim(opt ->> 'label')))
      from jsonb_array_elements(p_options) opt
    );
$$;

create or replace function public.import_selected_option_unambiguous(p_options jsonb, p_label text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    p_options is not null
    and jsonb_typeof(p_options) = 'array'
    and nullif(trim(coalesce(p_label, '')), '') is not null
    and (
      select count(*)
      from jsonb_array_elements(p_options) opt
      where upper(trim(coalesce(opt ->> 'label', ''))) = upper(trim(p_label))
    ) = 1;
$$;

-- Structural validation for objective working payloads used by patch/save.
create or replace function public.import_working_payload_valid(p_working jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_opt jsonb;
begin
  if p_working is null or jsonb_typeof(p_working) <> 'object' then
    return false;
  end if;
  if jsonb_typeof(p_working -> 'questionText') is distinct from 'string' then
    return false;
  end if;
  if p_working ? 'correctOptionLabel'
     and jsonb_typeof(p_working -> 'correctOptionLabel') not in ('string', 'null') then
    return false;
  end if;
  if not (p_working ? 'options') or jsonb_typeof(p_working -> 'options') is distinct from 'array' then
    return false;
  end if;
  for v_opt in select value from jsonb_array_elements(p_working -> 'options') loop
    if jsonb_typeof(v_opt) <> 'object' then
      return false;
    end if;
    if jsonb_typeof(v_opt -> 'label') is distinct from 'string'
       or jsonb_typeof(v_opt -> 'text') is distinct from 'string' then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- True when question text, options, or selected answer changed (explanation alone does not).
create or replace function public.import_working_answer_content_changed(p_before jsonb, p_after jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_before_opt jsonb;
  v_after_opt jsonb;
  v_label text;
begin
  if public.import_confirmation_text(p_before ->> 'questionText')
     is distinct from public.import_confirmation_text(p_after ->> 'questionText') then
    return true;
  end if;
  if upper(trim(coalesce(p_before ->> 'correctOptionLabel', '')))
     is distinct from upper(trim(coalesce(p_after ->> 'correctOptionLabel', ''))) then
    return true;
  end if;
  if jsonb_typeof(coalesce(p_before -> 'options', 'null'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(p_after -> 'options', 'null'::jsonb)) is distinct from 'array' then
    return coalesce(p_before -> 'options', 'null'::jsonb) is distinct from coalesce(p_after -> 'options', 'null'::jsonb);
  end if;
  if jsonb_array_length(p_before -> 'options') is distinct from jsonb_array_length(p_after -> 'options') then
    return true;
  end if;
  for v_before_opt in select value from jsonb_array_elements(p_before -> 'options') loop
    v_label := upper(trim(coalesce(v_before_opt ->> 'label', '')));
    select value into v_after_opt
    from jsonb_array_elements(p_after -> 'options') opt
    where upper(trim(coalesce(opt ->> 'label', ''))) = v_label
    limit 1;
    if v_after_opt is null then
      return true;
    end if;
    if public.import_confirmation_text(v_before_opt ->> 'text')
       is distinct from public.import_confirmation_text(v_after_opt ->> 'text') then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

create or replace function public.import_mixed_recovery_fingerprint(p_batch_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select encode(
    extensions.digest(
      convert_to(
        coalesce(
          (
            select string_agg(
              i.id::text
                || '|' || i.updated_at::text
                || '|' || i.review_state
                || '|' || coalesce(i.saved_question_id::text, '')
                || '|' || coalesce(i.item_kind, '')
                || '|' || coalesce(i.source_number::text, '')
                || '|' || i.sequence::text
                || '|' || md5(i.extracted::text)
                || '|' || md5(i.working::text),
              E'\n'
              order by i.sequence
            )
            from public.import_batch_items i
            where i.batch_id = p_batch_id
          ),
          ''
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

drop function if exists public.admin_patch_import_item_working(uuid, jsonb, boolean);

create or replace function public.admin_patch_import_item_working(
  p_item_id uuid,
  p_working jsonb,
  p_expected_updated_at timestamptz,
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
  v_clear boolean;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if not public.import_working_payload_valid(p_working) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  -- Ambiguous / duplicate labels must not be written through the recovery patch path.
  if jsonb_array_length(p_working -> 'options') > 0
     and not public.import_option_labels_unique(p_working -> 'options') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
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

  -- Linked bank rows must use the supported reparse/save path, not this recovery patch.
  if v_item.review_state = 'saved' or v_item.saved_question_id is not null then
    raise exception 'IMPORT_ITEM_SAVED' using errcode = '55000';
  end if;

  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  -- Server derives confirmation invalidation: content changes always clear, even if caller passes false.
  v_clear := coalesce(p_clear_answer_confirmed, true)
    or public.import_working_answer_content_changed(v_item.working, p_working);

  perform set_config('eps.import_item_internal', '1', true);

  update public.import_batch_items
  set
    working = p_working,
    answer_confirmed = case when v_clear then false else answer_confirmed end,
    answer_confirmed_at = case when v_clear then null else answer_confirmed_at end,
    answer_confirmed_by = case when v_clear then null else answer_confirmed_by end,
    review_state = case
      when v_clear and review_state = 'approved' then 'pending'
      else review_state
    end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  return jsonb_build_object('id', p_item_id, 'updatedAt', v_updated);
end;
$$;

revoke all on function public.admin_patch_import_item_working(uuid, jsonb, timestamptz, boolean) from public, anon;
grant execute on function public.admin_patch_import_item_working(uuid, jsonb, timestamptz, boolean) to authenticated;

-- Atomic restage for flat→mixed recovery. Failure rolls back deletes + inserts together.
create or replace function public.admin_restage_mixed_import_batch(
  p_batch_id uuid,
  p_preview_fingerprint text,
  p_sections jsonb,
  p_theory_items jsonb,
  p_objective_items jsonb,
  p_batch_patch jsonb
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
  v_current_fp text;
  v_saved uuid;
  v_obj_count integer := 0;
  v_theory_count integer := 0;
  v_ordinal integer;
  v_sequences integer[];
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_batch_id is null
     or p_preview_fingerprint is null
     or length(trim(p_preview_fingerprint)) = 0
     or jsonb_typeof(p_sections) <> 'array'
     or jsonb_typeof(p_theory_items) <> 'array'
     or jsonb_typeof(p_objective_items) <> 'array'
     or jsonb_typeof(coalesce(p_batch_patch, 'null'::jsonb)) <> 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select id into v_saved
  from public.import_batch_items
  where batch_id = p_batch_id
    and (review_state = 'saved' or saved_question_id is not null)
  order by sequence
  limit 1
  for update;
  if v_saved is not null then
    raise exception 'IMPORT_REEXTRACT_SAVED_ITEMS' using errcode = '55000';
  end if;

  -- Lock remaining items so concurrent edits invalidate the fingerprint check below.
  perform 1 from public.import_batch_items where batch_id = p_batch_id for update;

  v_current_fp := 'mixed-recovery:'
    || public.import_mixed_recovery_fingerprint(p_batch_id)
    || ':' || jsonb_array_length(p_objective_items)::text
    || ':' || jsonb_array_length(p_theory_items)::text;
  if v_current_fp is distinct from trim(p_preview_fingerprint) then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  perform set_config('eps.theory_import_internal', '1', true);

  delete from public.import_batch_items where batch_id = p_batch_id;
  delete from public.import_batch_sections where batch_id = p_batch_id;

  perform public.admin_stage_theory_import(p_batch_id, p_sections, p_theory_items);

  if jsonb_array_length(p_objective_items) > 0 then
    v_obj_count := public.admin_insert_import_batch_items(p_batch_id, p_objective_items);
    for v_ordinal in
      select distinct (item ->> 'sectionOrdinal')::integer
      from jsonb_array_elements(p_objective_items) item
      where nullif(item ->> 'sectionOrdinal', '') is not null
      order by 1
    loop
      select coalesce(array_agg((item ->> 'sequence')::integer order by (item ->> 'sequence')::integer), array[]::integer[])
        into v_sequences
      from jsonb_array_elements(p_objective_items) item
      where (item ->> 'sectionOrdinal')::integer = v_ordinal;
      perform public.admin_attach_objective_import_section(p_batch_id, v_ordinal, v_sequences);
    end loop;
  end if;

  select count(*)::integer into v_theory_count
  from public.import_batch_items
  where batch_id = p_batch_id and item_kind = 'theory';

  update public.import_batches
  set
    status = coalesce(nullif(p_batch_patch ->> 'status', ''), 'in_review'),
    storage_path = coalesce(nullif(p_batch_patch ->> 'storage_path', ''), storage_path),
    extractor_version = coalesce(nullif(p_batch_patch ->> 'extractor_version', ''), extractor_version),
    format = coalesce(nullif(p_batch_patch ->> 'format', ''), format),
    paper_suggestions = case
      when p_batch_patch ? 'paper_suggestions' then p_batch_patch -> 'paper_suggestions'
      else paper_suggestions
    end,
    summary = case
      when p_batch_patch ? 'summary' then p_batch_patch -> 'summary'
      else summary
    end,
    extracted_at = now(),
    rejection_code = null,
    rejection_message = null,
    updated_at = now()
  where id = p_batch_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_mixed_recovery_restage',
    'import_batches',
    p_batch_id,
    jsonb_build_object(
      'objectiveCount', v_obj_count,
      'theoryCount', v_theory_count,
      'fingerprint', p_preview_fingerprint
    )
  );

  return jsonb_build_object(
    'objectiveCount', v_obj_count,
    'theoryCount', v_theory_count
  );
end;
$$;

revoke all on function public.admin_restage_mixed_import_batch(uuid, text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_restage_mixed_import_batch(uuid, text, jsonb, jsonb, jsonb, jsonb) to authenticated;
revoke all on function public.import_mixed_recovery_fingerprint(uuid) from public, anon;
grant execute on function public.import_mixed_recovery_fingerprint(uuid) to authenticated;
revoke all on function public.import_working_payload_valid(jsonb) from public, anon, authenticated;
revoke all on function public.import_working_answer_content_changed(jsonb, jsonb) from public, anon, authenticated;

-- Save path must reject ambiguous / duplicate option labels (not only UI / bulk confirm).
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
  v_paper_id uuid;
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

  if not public.import_working_payload_valid(p_working) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if not public.import_option_labels_unique(p_working -> 'options') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
  end if;

  if coalesce(p_answer_confirmed, false)
     and not public.import_selected_option_unambiguous(p_working -> 'options', p_working ->> 'correctOptionLabel') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind = 'theory' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found or v_batch.created_by <> v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  v_paper_id := public.import_item_paper_id(v_batch.id, v_item.section_id);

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
  if v_selected <> '' and v_selected is distinct from v_extracted then
    v_confirmed := true;
    v_event := 'answer_confirmed';
  else
    v_confirmed := coalesce(p_answer_confirmed, false);
    v_event := case when v_confirmed then 'answer_confirmed' else 'correction' end;
  end if;

  -- Changing answer content must not retain a prior confirmation when the caller leaves confirm false.
  if public.import_working_answer_content_changed(v_item.working, p_working)
     and not v_confirmed then
    v_confirmed := false;
    v_event := 'correction';
  end if;

  if v_confirmed
     and not public.import_selected_option_unambiguous(p_working -> 'options', p_working ->> 'correctOptionLabel') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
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
    and v_paper_id is not null
    and public.import_option_labels_unique(coalesce(v_item.working -> 'options', 'null'::jsonb))
    and public.import_selected_option_unambiguous(
      coalesce(v_item.working -> 'options', 'null'::jsonb),
      v_item.working ->> 'correctOptionLabel'
    )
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
      and nullif(trim(v_item.working ->> 'questionText'), '') is not null
      and public.import_option_labels_unique(v_item.working -> 'options');
    if v_content_valid then
      v_qid := public.admin_save_question(jsonb_build_object(
        'id', v_item.saved_question_id,
        'subject_id', (select subject_id from public.exam_papers where id = v_paper_id),
        'topic_id', nullif(v_item.working ->> 'topicId', ''),
        'question_type', 'objective',
        'question_text', trim(v_item.working ->> 'questionText'),
        'year', (select year from public.exam_papers where id = v_paper_id),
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
