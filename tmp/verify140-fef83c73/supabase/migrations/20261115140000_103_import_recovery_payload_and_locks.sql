-- 103: Close remaining 102 recovery gaps (forward from applied 102).
-- 1) Preview/apply fingerprint binds full proposed payload + batch/item revisions
-- 2) Staff edits preserved or explicitly conflict-blocked inside the restage transaction
-- 3) Recheck saved_question_id after locking all items, before any delete
-- 4) Always lock/verify linked bank draft on every linked update
-- 5) Option helpers use explicit type checks before array operations

-- ---------------------------------------------------------------------------
-- Safe option helpers (PL/pgSQL; no jsonb_array_elements on non-arrays)
-- ---------------------------------------------------------------------------

create or replace function public.import_option_labels_unique(p_options jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_opt jsonb;
  v_label text;
  v_seen text[] := array[]::text[];
  v_count integer := 0;
begin
  if p_options is null then
    return false;
  end if;
  if jsonb_typeof(p_options) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(p_options) = 0 then
    return false;
  end if;

  for v_opt in select value from jsonb_array_elements(p_options) loop
    if jsonb_typeof(v_opt) is distinct from 'object' then
      return false;
    end if;
    if jsonb_typeof(v_opt -> 'label') is distinct from 'string' then
      return false;
    end if;
    v_label := upper(trim(v_opt ->> 'label'));
    if v_label = '' then
      return false;
    end if;
    if v_label = any (v_seen) then
      return false;
    end if;
    v_seen := array_append(v_seen, v_label);
    v_count := v_count + 1;
  end loop;

  return v_count = jsonb_array_length(p_options);
end;
$$;

create or replace function public.import_selected_option_unambiguous(p_options jsonb, p_label text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_opt jsonb;
  v_selected text := upper(trim(coalesce(p_label, '')));
  v_matches integer := 0;
begin
  if p_options is null or jsonb_typeof(p_options) is distinct from 'array' then
    return false;
  end if;
  if v_selected = '' then
    return false;
  end if;

  for v_opt in select value from jsonb_array_elements(p_options) loop
    if jsonb_typeof(v_opt) is distinct from 'object' then
      continue;
    end if;
    if jsonb_typeof(v_opt -> 'label') is distinct from 'string' then
      continue;
    end if;
    if upper(trim(v_opt ->> 'label')) = v_selected then
      v_matches := v_matches + 1;
    end if;
  end loop;

  return v_matches = 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Proposal fingerprint: existing revisions + complete proposed payload
-- ---------------------------------------------------------------------------

create or replace function public.import_mixed_recovery_proposal_fingerprint(
  p_batch_id uuid,
  p_sections jsonb,
  p_theory_items jsonb,
  p_objective_items jsonb,
  p_batch_patch jsonb
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select encode(
    extensions.digest(
      convert_to(
        coalesce(public.import_mixed_recovery_fingerprint(p_batch_id), '')
          || E'\nsections=' || coalesce(p_sections::text, 'null')
          || E'\ntheory=' || coalesce(p_theory_items::text, 'null')
          || E'\nobjective=' || coalesce(p_objective_items::text, 'null')
          || E'\npatch=' || coalesce(
            jsonb_build_object(
              'status', p_batch_patch -> 'status',
              'storage_path', p_batch_patch -> 'storage_path',
              'extractor_version', p_batch_patch -> 'extractor_version',
              'format', p_batch_patch -> 'format',
              'paper_suggestions', p_batch_patch -> 'paper_suggestions',
              'summary', p_batch_patch -> 'summary'
            )::text,
            'null'
          ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

revoke all on function public.import_mixed_recovery_proposal_fingerprint(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.import_mixed_recovery_proposal_fingerprint(uuid, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- Classification key used when reapplying preserved staff edits after restage.
create or replace function public.import_recovery_item_key(
  p_item_kind text,
  p_source_number integer,
  p_sequence integer,
  p_question_text text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_item_kind, '') = 'theory' then 'theory:' || coalesce(p_source_number, p_sequence)::text
    when coalesce(p_question_text, '') ~* '^\([a-z]\)\s+' then 'theory:' || coalesce(p_source_number, p_sequence)::text
    else 'objective:' || coalesce(p_source_number, p_sequence)::text
  end;
$$;

revoke all on function public.import_recovery_item_key(text, integer, integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Atomic restage with post-lock saved recheck + in-transaction edit restore
-- ---------------------------------------------------------------------------

create or replace function public.admin_restage_mixed_import_batch(
  p_batch_id uuid,
  p_preview_fingerprint text,
  p_sections jsonb,
  p_theory_items jsonb,
  p_objective_items jsonb,
  p_batch_patch jsonb,
  p_preserved_edits jsonb default '[]'::jsonb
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
  v_saved_count integer := 0;
  v_obj_count integer := 0;
  v_theory_count integer := 0;
  v_ordinal integer;
  v_sequences integer[];
  v_edit jsonb;
  v_item public.import_batch_items%rowtype;
  v_key text;
  v_working jsonb;
  v_kept integer := 0;
  v_conflicts integer := 0;
  v_match_count integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_batch_id is null
     or p_preview_fingerprint is null
     or length(trim(p_preview_fingerprint)) = 0
     or jsonb_typeof(p_sections) is distinct from 'array'
     or jsonb_typeof(p_theory_items) is distinct from 'array'
     or jsonb_typeof(p_objective_items) is distinct from 'array'
     or jsonb_typeof(coalesce(p_batch_patch, 'null'::jsonb)) is distinct from 'object'
     or jsonb_typeof(coalesce(p_preserved_edits, 'null'::jsonb)) is distinct from 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  -- Lock every item first, then recheck linked/saved state before any delete.
  perform 1 from public.import_batch_items where batch_id = p_batch_id for update;

  select count(*)::integer into v_saved_count
  from public.import_batch_items
  where batch_id = p_batch_id
    and (review_state = 'saved' or saved_question_id is not null);
  if v_saved_count > 0 then
    raise exception 'IMPORT_REEXTRACT_SAVED_ITEMS' using errcode = '55000';
  end if;

  v_current_fp := 'mixed-recovery:' || public.import_mixed_recovery_proposal_fingerprint(
    p_batch_id,
    p_sections,
    p_theory_items,
    p_objective_items,
    p_batch_patch
  );
  if v_current_fp is distinct from trim(p_preview_fingerprint) then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  -- Validate preserved objective edits before destructive restage.
  for v_edit in select value from jsonb_array_elements(p_preserved_edits) loop
    if jsonb_typeof(v_edit) is distinct from 'object'
       or jsonb_typeof(v_edit -> 'key') is distinct from 'string' then
      raise exception 'IMPORT_RECOVERY_EDIT_CONFLICT' using errcode = '55000';
    end if;
    if left(v_edit ->> 'key', 9) <> 'objective:' then
      continue;
    end if;
    if nullif(trim(coalesce(v_edit ->> 'workingQuestionText', '')), '') is null then
      raise exception 'IMPORT_RECOVERY_EDIT_CONFLICT' using errcode = '55000';
    end if;
    if v_edit ? 'options'
       and jsonb_typeof(v_edit -> 'options') = 'array'
       and jsonb_array_length(v_edit -> 'options') > 0
       and not public.import_option_labels_unique(v_edit -> 'options') then
      raise exception 'IMPORT_RECOVERY_EDIT_CONFLICT' using errcode = '55000';
    end if;
  end loop;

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

  -- Reapply staff edits inside the same transaction (objective only).
  for v_edit in select value from jsonb_array_elements(p_preserved_edits) loop
    if jsonb_typeof(v_edit) is distinct from 'object' then
      continue;
    end if;
    if left(coalesce(v_edit ->> 'key', ''), 9) <> 'objective:' then
      -- Theory-bound edits cannot reuse objective fields; surface as review conflicts.
      if coalesce(v_edit ->> 'staffEdited', 'false') = 'true'
         or coalesce((v_edit ->> 'staffEdited')::boolean, false) then
        v_conflicts := v_conflicts + 1;
      end if;
      continue;
    end if;

    v_match_count := 0;
    for v_item in
      select *
      from public.import_batch_items
      where batch_id = p_batch_id
        and coalesce(item_kind, 'objective') = 'objective'
      order by sequence
      for update
    loop
      v_key := public.import_recovery_item_key(
        v_item.item_kind,
        v_item.source_number,
        v_item.sequence,
        v_item.working ->> 'questionText'
      );
      if v_key is distinct from (v_edit ->> 'key') then
        continue;
      end if;
      v_match_count := v_match_count + 1;
      v_working := v_item.working;
      v_working := jsonb_set(v_working, '{questionText}', to_jsonb(coalesce(v_edit ->> 'workingQuestionText', '')), true);
      v_working := jsonb_set(
        v_working,
        '{explanation}',
        case
          when v_edit -> 'workingExplanation' is null or jsonb_typeof(v_edit -> 'workingExplanation') = 'null'
            then 'null'::jsonb
          else to_jsonb(v_edit ->> 'workingExplanation')
        end,
        true
      );
      if v_edit ? 'correctOptionLabel' then
        v_working := jsonb_set(
          v_working,
          '{correctOptionLabel}',
          case
            when v_edit -> 'correctOptionLabel' is null or jsonb_typeof(v_edit -> 'correctOptionLabel') = 'null'
              then 'null'::jsonb
            else to_jsonb(v_edit ->> 'correctOptionLabel')
          end,
          true
        );
      end if;
      if v_edit ? 'options' and jsonb_typeof(v_edit -> 'options') = 'array'
         and jsonb_array_length(v_edit -> 'options') > 0 then
        v_working := jsonb_set(v_working, '{options}', v_edit -> 'options', true);
      end if;

      if not public.import_working_payload_valid(v_working)
         or (
           jsonb_array_length(coalesce(v_working -> 'options', '[]'::jsonb)) > 0
           and not public.import_option_labels_unique(v_working -> 'options')
         ) then
        raise exception 'IMPORT_RECOVERY_EDIT_CONFLICT' using errcode = '55000';
      end if;

      update public.import_batch_items
      set
        working = v_working,
        answer_confirmed = false,
        answer_confirmed_at = null,
        answer_confirmed_by = null,
        review_state = case when review_state = 'approved' then 'pending' else review_state end,
        updated_by = v_uid,
        updated_at = now()
      where id = v_item.id;
      v_kept := v_kept + 1;
    end loop;

    if v_match_count = 0 and coalesce((v_edit ->> 'staffEdited')::boolean, false) then
      v_conflicts := v_conflicts + 1;
    end if;
  end loop;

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
      'keptEdits', v_kept,
      'editConflicts', v_conflicts,
      'fingerprint', p_preview_fingerprint
    )
  );

  return jsonb_build_object(
    'objectiveCount', v_obj_count,
    'theoryCount', v_theory_count,
    'keptEdits', v_kept,
    'editConflicts', v_conflicts
  );
end;
$$;

-- Drop prior 6-arg overload from 102; grant the 7-arg form.
drop function if exists public.admin_restage_mixed_import_batch(uuid, text, jsonb, jsonb, jsonb, jsonb);
revoke all on function public.admin_restage_mixed_import_batch(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_restage_mixed_import_batch(uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Save path: lock/verify linked bank draft on every linked update
-- ---------------------------------------------------------------------------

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

  -- Every linked bank update locks and verifies draft status, regardless of review_state.
  if v_item.saved_question_id is not null then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if not found then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    if v_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    if v_item.review_state = 'saved' then
      perform set_config('eps.import_item_internal', '1', true);
      update public.import_batch_items set review_state = 'pending' where id = p_item_id;
      select updated_at into v_checked from public.import_batch_items where id = p_item_id;
    end if;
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
      from jsonb_array_elements(
        case
          when jsonb_typeof(coalesce(v_item.warnings, 'null'::jsonb)) = 'array' then v_item.warnings
          else '[]'::jsonb
        end
      ) w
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
      case
        when jsonb_typeof(coalesce(v_item.duplicate_matches, 'null'::jsonb)) is distinct from 'array' then true
        when jsonb_array_length(v_item.duplicate_matches) = 0 then true
        when v_item.duplicate_decision = 'new' then true
        when v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is not null then true
        else false
      end
    )
    and nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is not null;

  if v_ready and v_item.saved_question_id is null then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'approved' where id = p_item_id;
    v_qid := public.admin_save_import_batch_item(p_item_id);
  elsif v_item.saved_question_id is not null and v_item.duplicate_decision is distinct from 'link_existing' then
    -- Re-lock and re-verify draft before mutating the bank row.
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if not found or v_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;

    v_correct := nullif(trim(v_item.working ->> 'correctOptionLabel'), '');
    if jsonb_typeof(coalesce(v_item.working -> 'options', 'null'::jsonb)) = 'array' then
      for v_opt in select value from jsonb_array_elements(v_item.working -> 'options') loop
        v_i := v_i + 1;
        v_options := v_options || jsonb_build_array(jsonb_build_object(
          'option_label', v_opt ->> 'label',
          'option_text', v_opt ->> 'text',
          'is_correct', (upper(coalesce(v_opt ->> 'label', '')) = upper(coalesce(v_correct, ''))),
          'display_order', v_i
        ));
      end loop;
    end if;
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
