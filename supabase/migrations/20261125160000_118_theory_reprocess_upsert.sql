-- Theory-only reprocess: upsert theory import items by source_number without
-- touching objective items, saved objective bank rows, or Mixed paper capacity.
-- Preview + apply share a fingerprint bound to proposal payload + current theory rows.

create or replace function public.import_theory_reprocess_proposal_fingerprint(
  p_batch_id uuid,
  p_sections jsonb,
  p_theory_items jsonb,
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
        coalesce(p_batch_id::text, '')
          || E'\n'
          || coalesce(p_sections::text, '[]')
          || E'\n'
          || coalesce(p_theory_items::text, '[]')
          || E'\n'
          || coalesce(p_batch_patch::text, '{}')
          || E'\n'
          || coalesce(
            (
              select string_agg(
                i.id::text
                  || '|' || i.updated_at::text
                  || '|' || i.review_state
                  || '|' || coalesce(i.saved_question_id::text, '')
                  || '|' || coalesce(i.source_number::text, '')
                  || '|' || md5(coalesce(i.extracted::text, ''))
                  || '|' || md5(coalesce(i.working::text, '')),
                E'\n'
                order by coalesce(i.source_number, 0), i.sequence
              )
              from public.import_batch_items i
              where i.batch_id = p_batch_id
                and i.item_kind = 'theory'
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

revoke all on function public.import_theory_reprocess_proposal_fingerprint(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.import_theory_reprocess_proposal_fingerprint(uuid, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.admin_preview_reprocess_theory(
  p_batch_id uuid,
  p_sections jsonb,
  p_theory_items jsonb,
  p_batch_patch jsonb default '{}'::jsonb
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
  v_item jsonb;
  v_existing public.import_batch_items%rowtype;
  v_source integer;
  v_extracted jsonb;
  v_add integer := 0;
  v_update integer := 0;
  v_keep integer := 0;
  v_skip integer := 0;
  v_unchanged integer := 0;
  v_ambiguous boolean := false;
  v_match_count integer;
  v_fp text;
  v_staff_edited boolean;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_batch_id is null
     or jsonb_typeof(p_sections) is distinct from 'array'
     or jsonb_typeof(p_theory_items) is distinct from 'array'
     or jsonb_typeof(coalesce(p_batch_patch, 'null'::jsonb)) is distinct from 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  for v_item in select value from jsonb_array_elements(p_theory_items) loop
    v_source := nullif(v_item ->> 'sourceNumber', '')::integer;
    if v_source is null then
      v_ambiguous := true;
      continue;
    end if;
    v_extracted := public.theory_import_strip_control(v_item -> 'extracted');

    select count(*)::integer into v_match_count
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind = 'theory'
      and source_number = v_source;
    if v_match_count > 1 then
      v_ambiguous := true;
      continue;
    end if;

    select * into v_existing
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind = 'theory'
      and source_number = v_source;

    if not found then
      v_add := v_add + 1;
      continue;
    end if;

    if v_existing.saved_question_id is not null or v_existing.review_state = 'saved' then
      v_skip := v_skip + 1;
      continue;
    end if;

    v_staff_edited := public.theory_import_strip_control(v_existing.working)
      is distinct from public.theory_import_strip_control(v_existing.extracted);
    if v_staff_edited then
      v_keep := v_keep + 1;
      continue;
    end if;

    if v_existing.extracted is not distinct from v_extracted then
      v_unchanged := v_unchanged + 1;
    else
      v_update := v_update + 1;
    end if;
  end loop;

  v_fp := 'theory-reprocess:' || public.import_theory_reprocess_proposal_fingerprint(
    p_batch_id, p_sections, p_theory_items, coalesce(p_batch_patch, '{}'::jsonb)
  );

  return jsonb_build_object(
    'add', v_add,
    'updateWorking', v_update,
    'keepEdits', v_keep,
    'skipSavedProtected', v_skip,
    'unchanged', v_unchanged,
    'ambiguous', v_ambiguous,
    'fingerprint', v_fp,
    'canApply', not v_ambiguous
  );
end;
$$;

revoke all on function public.admin_preview_reprocess_theory(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_preview_reprocess_theory(uuid, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.admin_apply_reprocess_theory(
  p_batch_id uuid,
  p_preview_fingerprint text,
  p_sections jsonb,
  p_theory_items jsonb,
  p_batch_patch jsonb default '{}'::jsonb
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
  v_item jsonb;
  v_section jsonb;
  v_existing public.import_batch_items%rowtype;
  v_section_row public.import_batch_sections%rowtype;
  v_source integer;
  v_extracted jsonb;
  v_working jsonb;
  v_warnings jsonb;
  v_section_id uuid;
  v_ordinal integer;
  v_seq integer;
  v_next_seq integer;
  v_match_count integer;
  v_current_fp text;
  v_staff_edited boolean;
  v_add integer := 0;
  v_update integer := 0;
  v_keep integer := 0;
  v_skip integer := 0;
  v_unchanged integer := 0;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_batch_id is null
     or p_preview_fingerprint is null
     or length(trim(p_preview_fingerprint)) = 0
     or jsonb_typeof(p_sections) is distinct from 'array'
     or jsonb_typeof(p_theory_items) is distinct from 'array'
     or jsonb_typeof(coalesce(p_batch_patch, 'null'::jsonb)) is distinct from 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform 1 from public.import_batch_items where batch_id = p_batch_id for update;

  v_current_fp := 'theory-reprocess:' || public.import_theory_reprocess_proposal_fingerprint(
    p_batch_id, p_sections, p_theory_items, coalesce(p_batch_patch, '{}'::jsonb)
  );
  if v_current_fp is distinct from trim(p_preview_fingerprint) then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  -- Ensure sections exist (immutable when already present).
  perform public.theory_import_open_write();
  for v_section in select value from jsonb_array_elements(p_sections) loop
    if coalesce(v_section ->> 'kind', '') not in ('objective', 'theory')
       or nullif(v_section ->> 'ordinal', '')::integer is null then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    select * into v_section_row
    from public.import_batch_sections
    where batch_id = p_batch_id and ordinal = (v_section ->> 'ordinal')::integer;
    if found then
      if v_section_row.kind is distinct from (v_section ->> 'kind') then
        raise exception 'IMPORT_SECTION_IMMUTABLE' using errcode = '42501';
      end if;
    else
      insert into public.import_batch_sections (
        batch_id, kind, ordinal, source_label, source_title, detected
      ) values (
        p_batch_id,
        v_section ->> 'kind',
        (v_section ->> 'ordinal')::integer,
        nullif(trim(v_section ->> 'sourceLabel'), ''),
        nullif(trim(v_section ->> 'sourceTitle'), ''),
        coalesce(v_section -> 'detected', '{}'::jsonb)
      );
    end if;
  end loop;

  select coalesce(max(sequence), 0) into v_next_seq
  from public.import_batch_items
  where batch_id = p_batch_id;

  for v_item in select value from jsonb_array_elements(p_theory_items) loop
    v_source := nullif(v_item ->> 'sourceNumber', '')::integer;
    if v_source is null then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;
    v_extracted := public.theory_import_strip_control(v_item -> 'extracted');
    v_working := public.theory_import_strip_control(coalesce(v_item -> 'working', v_extracted));
    v_working := jsonb_set(jsonb_set(v_working, '{approvals}', '{}'::jsonb, true), '{rubric}', '[]'::jsonb, true);
    -- Preserve assets array when provided (materialised figures).
    if v_item -> 'working' ? 'assets' and jsonb_typeof(v_item -> 'working' -> 'assets') = 'array' then
      v_working := jsonb_set(v_working, '{assets}', v_item -> 'working' -> 'assets', true);
    end if;
    v_warnings := coalesce(v_item -> 'warnings', '[]'::jsonb);
    perform public.theory_import_validate_tree(v_extracted);
    perform public.theory_import_validate_tree(v_working);

    v_ordinal := nullif(v_item ->> 'sectionOrdinal', '')::integer;
    select id into v_section_id
    from public.import_batch_sections
    where batch_id = p_batch_id and kind = 'theory'
      and (v_ordinal is null or ordinal = v_ordinal)
    order by ordinal
    limit 1;
    if v_section_id is null then
      raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
    end if;

    select count(*)::integer into v_match_count
    from public.import_batch_items
    where batch_id = p_batch_id and item_kind = 'theory' and source_number = v_source;
    if v_match_count > 1 then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;

    select * into v_existing
    from public.import_batch_items
    where batch_id = p_batch_id and item_kind = 'theory' and source_number = v_source
    for update;

    if not found then
      v_next_seq := v_next_seq + 1;
      insert into public.import_batch_items (
        batch_id, section_id, item_kind, sequence, source_number,
        extracted, working, warnings, review_state
      ) values (
        p_batch_id, v_section_id, 'theory', v_next_seq, v_source,
        v_extracted, v_working, v_warnings, 'pending'
      );
      v_add := v_add + 1;
      continue;
    end if;

    if v_existing.saved_question_id is not null or v_existing.review_state = 'saved' then
      -- Refresh extracted only for review visibility; never rewrite working or bank.
      update public.import_batch_items
      set extracted = v_extracted,
          warnings = case
            when public.theory_import_strip_control(working)
                   is not distinct from public.theory_import_strip_control(extracted)
              then v_warnings
            else warnings
          end,
          updated_by = v_uid,
          updated_at = now()
      where id = v_existing.id
        and extracted is distinct from v_extracted;
      v_skip := v_skip + 1;
      continue;
    end if;

    v_staff_edited := public.theory_import_strip_control(v_existing.working)
      is distinct from public.theory_import_strip_control(v_existing.extracted);
    if v_staff_edited then
      update public.import_batch_items
      set extracted = v_extracted,
          updated_by = v_uid,
          updated_at = now()
      where id = v_existing.id
        and extracted is distinct from v_extracted;
      v_keep := v_keep + 1;
      continue;
    end if;

    if v_existing.extracted is not distinct from v_extracted
       and public.theory_import_strip_control(v_existing.working) is not distinct from v_working then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;

    update public.import_batch_items
    set extracted = v_extracted,
        working = v_working,
        warnings = v_warnings,
        answer_confirmed = false,
        answer_confirmed_at = null,
        answer_confirmed_by = null,
        review_state = case when review_state = 'approved' then 'pending' else review_state end,
        updated_by = v_uid,
        updated_at = now()
    where id = v_existing.id;
    v_update := v_update + 1;
  end loop;

  if jsonb_typeof(p_batch_patch) = 'object' and p_batch_patch <> '{}'::jsonb then
    update public.import_batches
    set
      status = coalesce(nullif(p_batch_patch ->> 'status', ''), status),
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
      updated_at = now()
    where id = p_batch_id;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_reprocess', 'import_batches', p_batch_id,
    jsonb_build_object(
      'add', v_add,
      'updateWorking', v_update,
      'keepEdits', v_keep,
      'skipSavedProtected', v_skip,
      'unchanged', v_unchanged
    )
  );

  return jsonb_build_object(
    'add', v_add,
    'updateWorking', v_update,
    'keepEdits', v_keep,
    'skipSavedProtected', v_skip,
    'unchanged', v_unchanged
  );
end;
$$;

revoke all on function public.admin_apply_reprocess_theory(uuid, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_apply_reprocess_theory(uuid, text, jsonb, jsonb, jsonb) to authenticated;

comment on function public.admin_apply_reprocess_theory(uuid, text, jsonb, jsonb, jsonb) is
  'Upsert theory import items by source_number. Never deletes objective items or rewrites saved bank content.';
