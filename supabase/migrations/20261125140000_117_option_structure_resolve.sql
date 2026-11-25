-- Staff option corrections: when working options fix structural extraction warnings,
-- auto-resolve those codes so Ready / bulk save can proceed without inventing options.

CREATE OR REPLACE FUNCTION public.import_working_option_structure_resolutions(
  p_working jsonb,
  p_warnings jsonb
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
declare
  v_options jsonb := coalesce(p_working -> 'options', '[]'::jsonb);
  v_labels text[] := '{}';
  v_label text;
  v_selected text := upper(trim(coalesce(p_working ->> 'correctOptionLabel', '')));
  v_count integer := 0;
  v_unique boolean := true;
  v_sequential boolean := false;
  v_expected integer := 4;
  v_expected_labels text;
  v_codes text[] := '{}';
  v_warning jsonb;
  v_code text;
  v_i integer;
  v_letters text := 'ABCDEFGH';
begin
  if jsonb_typeof(v_options) <> 'array' then
    return v_codes;
  end if;

  for v_warning in select value from jsonb_array_elements(v_options) loop
    v_label := upper(trim(coalesce(v_warning ->> 'label', '')));
    if v_label = '' then
      continue;
    end if;
    if v_label = any (v_labels) then
      v_unique := false;
    end if;
    v_labels := v_labels || v_label;
    v_count := v_count + 1;
  end loop;

  if v_count >= 2 and v_unique then
    v_expected_labels := substr(v_letters, 1, v_count);
    v_sequential := array_to_string(v_labels, '') = v_expected_labels;
  end if;

  if jsonb_typeof(coalesce(p_warnings, 'null'::jsonb)) <> 'array' then
    return v_codes;
  end if;

  for v_warning in select value from jsonb_array_elements(p_warnings) loop
    v_code := coalesce(v_warning ->> 'code', '');
    if v_code = 'too_few_options' and v_count >= 2 and v_unique then
      v_codes := v_codes || v_code;
    elsif v_code = 'unexpected_option_count' and v_count = v_expected and v_unique then
      v_codes := v_codes || v_code;
    elsif v_code = 'option_labels_irregular' and v_sequential then
      v_codes := v_codes || v_code;
    elsif v_code = 'explicit_answer_not_an_option'
      and v_selected <> '' and v_selected = any (v_labels) then
      v_codes := v_codes || v_code;
    elsif v_code = 'text_between_options' and v_sequential then
      v_codes := v_codes || v_code;
    end if;
  end loop;

  -- Deduplicate while preserving order.
  select coalesce(array_agg(x order by ord), '{}'::text[])
    into v_codes
  from (
    select x, min(ord) as ord
    from unnest(v_codes) with ordinality as t(x, ord)
    group by x
  ) d;

  return v_codes;
end;
$function$;

COMMENT ON FUNCTION public.import_working_option_structure_resolutions(jsonb, jsonb) IS
  'Returns option-structure warning codes cleared by the current working options.';

REVOKE ALL ON FUNCTION public.import_working_option_structure_resolutions(jsonb, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.import_working_option_structure_resolutions(jsonb, jsonb) TO authenticated;

-- Patch save path: merge auto-resolutions into acknowledge list before update + ready gate.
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
  v_ack text[] := coalesce(p_acknowledge_warnings, '{}'::text[]);
  v_auto text[];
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

  -- Keep only structure codes that the current working options still clear.
  v_auto := coalesce(
    public.import_working_option_structure_resolutions(p_working, v_item.warnings),
    '{}'::text[]
  );
  select coalesce(array_agg(x order by ord), '{}'::text[])
    into v_ack
  from (
    select x, min(ord) as ord
    from (
      select u.x, u.ord
      from unnest(v_ack) with ordinality as u(x, ord)
      where not (
          u.x = any (array[
            'too_few_options',
            'unexpected_option_count',
            'option_labels_irregular',
            'explicit_answer_not_an_option',
            'text_between_options'
          ]::text[])
        )
         or u.x = any (v_auto)
      union all
      select a.x, 100000 + a.ord
      from unnest(v_auto) with ordinality as a(x, ord)
    ) merged
    group by x
  ) d;

  -- Selection alone is never confirmation — staff must pass p_answer_confirmed
  -- (covers a different answer from extraction, or a selection when none was extracted).
  v_confirmed := coalesce(p_answer_confirmed, false);
  v_event := case when v_confirmed then 'answer_confirmed' else 'correction' end;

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
    v_ack
  );

  -- admin_update_import_batch_item only appends acknowledgements; drop structure
  -- codes that the current working options no longer clear (e.g. after removing C).
  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set resolved_warnings = coalesce((
        select jsonb_agg(to_jsonb(x) order by ord)
        from (
          select x, min(ord) as ord
          from jsonb_array_elements_text(coalesce(resolved_warnings, '[]'::jsonb))
               with ordinality as t(x, ord)
          where not (
              x = any (array[
                'too_few_options',
                'unexpected_option_count',
                'option_labels_irregular',
                'explicit_answer_not_an_option',
                'text_between_options'
              ]::text[])
            )
             or x = any (v_auto)
          group by x
        ) d
      ), '[]'::jsonb)
  where id = p_item_id;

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
  'Save objective import working copy; auto-resolves option-structure warnings fixed by staff edits. Answer selection alone never confirms — p_answer_confirmed is required.';
