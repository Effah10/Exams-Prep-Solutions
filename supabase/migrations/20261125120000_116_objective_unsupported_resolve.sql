-- Objective unsupported paragraph resolve:
-- 1) admin_save_import_item uses paragraph-aware blocking helper
-- 2) attach injects into question / explanation / prompt by target field
-- 3) staff can reassign a misplaced diagram paragraph to another item's field
CREATE OR REPLACE FUNCTION public.admin_save_import_item(p_item_id uuid, p_expected_updated_at timestamp with time zone, p_working jsonb, p_answer_confirmed boolean, p_acknowledge_warnings text[] DEFAULT NULL::text[], p_duplicate_decision text DEFAULT NULL::text, p_linked_question_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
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
  if not public.admin_can_contribute_content() then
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
    and not public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings)
    and not (
      nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is null
      and exists (
        select 1
        from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
        where w ->> 'code' = 'missing_answer_candidate'
          and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array('missing_answer_candidate')
      )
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
$function$;

COMMENT ON FUNCTION public.admin_save_import_item(uuid, timestamptz, jsonb, boolean, text[], text, uuid) IS
  'Save objective import working copy; paragraph-aware unsupported_content keys clear the ready gate.';

-- Attach: inject into the chosen field (question / explanation / prompt).
CREATE OR REPLACE FUNCTION public.admin_attach_import_unsupported_replacement(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer,
  p_asset jsonb,
  p_inject_prompt boolean default true,
  p_target_field text default null
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text;
  v_working jsonb;
  v_assets jsonb;
  v_prior_paths text[] := '{}'::text[];
  v_marker text;
  v_prompt text;
  v_question text;
  v_explanation text;
  v_updated timestamptz;
  v_found boolean := false;
  v_storage_path text;
  v_mime text;
  v_field text;
  v_role text;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0
     or jsonb_typeof(p_asset) <> 'object' then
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

  v_mime := public.import_validate_unsupported_replacement_asset(v_item.batch_id, v_item.id, p_asset);

  select exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = 'unsupported_content'
      and w ->> 'severity' = 'error'
      and (
        (jsonb_typeof(w -> 'paragraphs') = 'array' and w -> 'paragraphs' @> to_jsonb(p_paragraph))
        or (w ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
      )
  ) into v_found;
  if not v_found then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  v_field := lower(coalesce(nullif(trim(p_target_field), ''), case
    when v_item.item_kind = 'theory' then 'prompt'
    when lower(coalesce(p_asset ->> 'role', '')) = 'explanation' then 'explanation'
    else 'question'
  end));
  if v_field not in ('question', 'explanation', 'prompt') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_item.item_kind = 'theory' and v_field <> 'prompt' then
    v_field := 'prompt';
  end if;
  if v_item.item_kind is distinct from 'theory' and v_field = 'prompt' then
    v_field := 'question';
  end if;
  v_role := case when v_field = 'explanation' then 'explanation' else 'question' end;

  v_code := 'unsupported_content:' || p_paragraph::text;
  v_working := coalesce(v_item.working, '{}'::jsonb);
  v_assets := coalesce(v_working -> 'assets', '[]'::jsonb);
  if jsonb_typeof(v_assets) <> 'array' then
    v_assets := '[]'::jsonb;
  end if;

  select coalesce(array_agg(elem ->> 'storagePath'), '{}'::text[])
    into v_prior_paths
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) = p_paragraph
    and nullif(trim(coalesce(elem ->> 'storagePath', '')), '') is not null;

  select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_assets
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) is distinct from p_paragraph;

  v_storage_path := trim(p_asset ->> 'storagePath');
  v_assets := v_assets || jsonb_build_array(p_asset || jsonb_build_object(
    'paragraph', p_paragraph,
    'role', v_role,
    'staffReplacement', true,
    'recovered', coalesce((p_asset ->> 'recovered')::boolean, false),
    'storagePath', v_storage_path,
    'mime', v_mime
  ));
  v_working := jsonb_set(v_working, '{assets}', v_assets, true);

  v_marker := '![' || coalesce(nullif(trim(p_asset ->> 'alt'), ''), 'Figure') || '](eps-asset:' || v_storage_path || ')';

  if p_inject_prompt then
    if v_field = 'prompt' then
      v_prompt := public.import_replace_eps_asset_markers(v_working ->> 'prompt', v_prior_paths, v_marker);
      v_working := jsonb_set(v_working, '{prompt}', to_jsonb(coalesce(v_prompt, '')), true);
    elsif v_field = 'explanation' then
      v_explanation := public.import_replace_eps_asset_markers(v_working ->> 'explanation', v_prior_paths, v_marker);
      v_working := jsonb_set(v_working, '{explanation}', to_jsonb(coalesce(v_explanation, '')), true);
    else
      v_question := public.import_replace_eps_asset_markers(v_working ->> 'questionText', v_prior_paths, v_marker);
      v_working := jsonb_set(v_working, '{questionText}', to_jsonb(coalesce(v_question, '')), true);
    end if;
  end if;

  if v_item.item_kind = 'theory' then
    perform public.theory_import_open_write();
  else
    perform set_config('eps.import_item_internal', '1', true);
  end if;
  update public.import_batch_items
  set
    working = v_working,
    resolved_warnings = case
      when coalesce(resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then coalesce(resolved_warnings, '[]'::jsonb)
      else coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code)
    end,
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'unsupported_replaced',
      'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_unsupported_replaced',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('paragraph', p_paragraph, 'storagePath', v_storage_path, 'mime', v_mime, 'field', v_field)
  );

  return v_updated;
end;
$function$;

COMMENT ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean, text) IS
  'Attach a validated import-bucket figure for one unsupported paragraph; injects into question, explanation, or prompt.';

-- Keep 5-arg overload for existing callers (PostgREST uses exact signature).
CREATE OR REPLACE FUNCTION public.admin_attach_import_unsupported_replacement(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer,
  p_asset jsonb,
  p_inject_prompt boolean default true
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
begin
  return public.admin_attach_import_unsupported_replacement(
    p_item_id, p_expected_updated_at, p_paragraph, p_asset, p_inject_prompt, null
  );
end;
$function$;

-- Reassign a misplaced unsupported paragraph (and diagram instruction) to another item.
CREATE OR REPLACE FUNCTION public.admin_reassign_import_unsupported_paragraph(
  p_source_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer,
  p_target_item_id uuid,
  p_target_field text default 'question'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_source public.import_batch_items%rowtype;
  v_target public.import_batch_items%rowtype;
  v_field text;
  v_source_working jsonb;
  v_target_working jsonb;
  v_assets jsonb;
  v_moved jsonb := '[]'::jsonb;
  v_warnings jsonb;
  v_warning jsonb;
  v_code text;
  v_bridge text;
  v_source_text text;
  v_target_text text;
  v_source_field text;
  v_marker_chunk text := '';
  v_role text;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_source_item_id is null or p_target_item_id is null or p_expected_updated_at is null
     or p_paragraph is null or p_paragraph < 0 or p_source_item_id = p_target_item_id then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  v_field := lower(coalesce(nullif(trim(p_target_field), ''), 'question'));
  if v_field not in ('question', 'explanation') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  v_role := case when v_field = 'explanation' then 'explanation' else 'question' end;

  select * into v_source from public.import_batch_items where id = p_source_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_target from public.import_batch_items where id = p_target_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  if v_source.batch_id is distinct from v_target.batch_id then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.import_batches b
    where b.id = v_source.batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_source.review_state = 'saved' or v_target.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_source.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if coalesce(v_source.item_kind, 'objective') = 'theory' or coalesce(v_target.item_kind, 'objective') = 'theory' then
    raise exception 'IMPORT_ITEM_KIND_MISMATCH' using errcode = '22023';
  end if;

  select elem into v_warning
  from jsonb_array_elements(coalesce(v_source.warnings, '[]'::jsonb)) elem
  where elem ->> 'code' = 'unsupported_content'
    and elem ->> 'severity' = 'error'
    and (
      (jsonb_typeof(elem -> 'paragraphs') = 'array' and elem -> 'paragraphs' @> to_jsonb(p_paragraph))
      or (elem ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
    )
  limit 1;
  if v_warning is null then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  v_source_working := coalesce(v_source.working, '{}'::jsonb);
  v_target_working := coalesce(v_target.working, '{}'::jsonb);
  v_assets := coalesce(v_source_working -> 'assets', '[]'::jsonb);
  if jsonb_typeof(v_assets) <> 'array' then v_assets := '[]'::jsonb; end if;

  select coalesce(jsonb_agg(elem || jsonb_build_object('role', v_role)), '[]'::jsonb)
    into v_moved
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) = p_paragraph;

  select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_assets
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) is distinct from p_paragraph;
  v_source_working := jsonb_set(v_source_working, '{assets}', v_assets, true);

  v_target_working := jsonb_set(
    v_target_working,
    '{assets}',
    coalesce(v_target_working -> 'assets', '[]'::jsonb) || v_moved,
    true
  );

  -- Prefer explanation as the misplaced bridge host, else question.
  if coalesce(v_source_working ->> 'explanation', '') ~* ('Use the diagram below to answer question') then
    v_source_field := 'explanation';
    v_source_text := coalesce(v_source_working ->> 'explanation', '');
  else
    v_source_field := 'question';
    v_source_text := coalesce(v_source_working ->> 'questionText', '');
  end if;

  select string_agg(line, E'\n\n')
    into v_bridge
  from unnest(string_to_array(v_source_text, E'\n')) as line
  where trim(line) ~* '^Use the diagram below to answer question\s+\d+';

  -- Collect eps-asset marker lines for moved storage paths.
  select string_agg(line, E'\n\n')
    into v_marker_chunk
  from unnest(string_to_array(v_source_text, E'\n')) as line
  where line ~* 'eps-asset:'
    and exists (
      select 1 from jsonb_array_elements(v_moved) a
      where nullif(trim(a ->> 'storagePath'), '') is not null
        and position(a ->> 'storagePath' in line) > 0
    );

  -- Strip bridge + moved markers from source.
  select string_agg(line, E'\n\n')
    into v_source_text
  from unnest(string_to_array(v_source_text, E'\n')) as line
  where trim(line) !~* '^Use the diagram below to answer question\s+\d+'
    and not (
      line ~* 'eps-asset:'
      and exists (
        select 1 from jsonb_array_elements(v_moved) a
        where nullif(trim(a ->> 'storagePath'), '') is not null
          and position(a ->> 'storagePath' in line) > 0
      )
    );

  if v_source_field = 'explanation' then
    v_source_working := jsonb_set(v_source_working, '{explanation}', to_jsonb(coalesce(v_source_text, '')), true);
  else
    v_source_working := jsonb_set(v_source_working, '{questionText}', to_jsonb(coalesce(v_source_text, '')), true);
  end if;

  if v_field = 'explanation' then
    v_target_text := coalesce(v_target_working ->> 'explanation', '');
  else
    v_target_text := coalesce(v_target_working ->> 'questionText', '');
  end if;

  v_target_text := trim(both E'\n' from concat_ws(E'\n\n',
    nullif(trim(v_bridge), ''),
    nullif(trim(v_target_text), ''),
    nullif(trim(v_marker_chunk), '')
  ));

  -- Ensure markers exist for moved assets that have storage.
  if v_moved <> '[]'::jsonb then
    select coalesce(string_agg(
      '![' || coalesce(nullif(trim(a ->> 'alt'), ''), 'Figure') || '](eps-asset:' || trim(a ->> 'storagePath') || ')',
      E'\n\n'
    ), '')
      into v_marker_chunk
    from jsonb_array_elements(v_moved) a
    where nullif(trim(a ->> 'storagePath'), '') is not null
      and position(trim(a ->> 'storagePath') in coalesce(v_target_text, '')) = 0;
    if nullif(trim(v_marker_chunk), '') is not null then
      v_target_text := trim(both E'\n' from concat_ws(E'\n\n', nullif(trim(v_target_text), ''), v_marker_chunk));
    end if;
  end if;

  if v_field = 'explanation' then
    v_target_working := jsonb_set(v_target_working, '{explanation}', to_jsonb(coalesce(v_target_text, '')), true);
  else
    v_target_working := jsonb_set(v_target_working, '{questionText}', to_jsonb(coalesce(v_target_text, '')), true);
  end if;

  -- Drop warning from source; add to target unless a recovered/replaced asset already covers it.
  select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_warnings
  from jsonb_array_elements(coalesce(v_source.warnings, '[]'::jsonb)) elem
  where not (
    elem ->> 'code' = 'unsupported_content'
    and (
      (jsonb_typeof(elem -> 'paragraphs') = 'array' and elem -> 'paragraphs' @> to_jsonb(p_paragraph))
      or (elem ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
    )
  );

  v_code := 'unsupported_content:' || p_paragraph::text;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    working = v_source_working,
    warnings = v_warnings,
    resolved_warnings = coalesce((
      select jsonb_agg(to_jsonb(x))
      from jsonb_array_elements_text(coalesce(resolved_warnings, '[]'::jsonb)) x
      where x is distinct from v_code
    ), '[]'::jsonb),
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(), 'by', v_uid, 'kind', 'unsupported_reassigned', 'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_source_item_id
  returning * into v_source;

  -- Target: keep warning if no storage yet; otherwise resolve.
  if exists (
    select 1 from jsonb_array_elements(v_moved) a
    where nullif(trim(a ->> 'storagePath'), '') is not null
  ) then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items
    set
      working = v_target_working,
      resolved_warnings = case
        when coalesce(resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then coalesce(resolved_warnings, '[]'::jsonb)
        else coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code)
      end,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'unsupported_received', 'note', v_code
      )),
      review_state = case when review_state = 'approved' then 'pending' else review_state end,
      updated_by = v_uid,
      updated_at = now()
    where id = p_target_item_id
    returning * into v_target;
  else
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items
    set
      working = v_target_working,
      warnings = case
        when exists (
          select 1 from jsonb_array_elements(coalesce(warnings, '[]'::jsonb)) w
          where w ->> 'code' = 'unsupported_content'
            and (
              (jsonb_typeof(w -> 'paragraphs') = 'array' and w -> 'paragraphs' @> to_jsonb(p_paragraph))
              or (w ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
            )
        ) then coalesce(warnings, '[]'::jsonb)
        else coalesce(warnings, '[]'::jsonb) || jsonb_build_array(v_warning)
      end,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'unsupported_received', 'note', v_code
      )),
      review_state = case when review_state = 'approved' then 'pending' else review_state end,
      updated_by = v_uid,
      updated_at = now()
    where id = p_target_item_id
    returning * into v_target;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_unsupported_reassigned',
    'import_batch_items',
    p_source_item_id,
    jsonb_build_object(
      'paragraph', p_paragraph,
      'targetItemId', p_target_item_id,
      'targetField', v_field,
      'targetSourceNumber', v_target.source_number
    )
  );

  return jsonb_build_object(
    'sourceUpdatedAt', v_source.updated_at,
    'targetUpdatedAt', v_target.updated_at,
    'sourceResolvedWarnings', coalesce(v_source.resolved_warnings, '[]'::jsonb),
    'targetResolvedWarnings', coalesce(v_target.resolved_warnings, '[]'::jsonb),
    'targetItemId', v_target.id,
    'targetSourceNumber', v_target.source_number,
    'targetField', v_field
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reassign_import_unsupported_paragraph(uuid, timestamptz, integer, uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_reassign_import_unsupported_paragraph(uuid, timestamptz, integer, uuid, text) TO authenticated;

COMMENT ON FUNCTION public.admin_reassign_import_unsupported_paragraph(uuid, timestamptz, integer, uuid, text) IS
  'Move an unsupported diagram paragraph and its instruction from one objective import item to another field.';
