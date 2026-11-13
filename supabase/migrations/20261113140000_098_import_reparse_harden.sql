-- Harden import reparse: unambiguous matching, preview fingerprints, draft sync safety.
-- Forward fix after 097 (do not rewrite 097 if already applied elsewhere).

-- Allow trusted import RPCs (including reparse) to refresh extracted JSON.
create or replace function public.import_batch_items_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Internal import RPCs may refresh extracted content (reparse) and working copies.
  if current_setting('eps.import_item_internal', true) = '1'
     or current_setting('eps.theory_import_internal', true) = '1' then
    return new;
  end if;

  if new.extracted is distinct from old.extracted then
    raise exception 'IMPORT_EXTRACT_IMMUTABLE' using errcode = '42501';
  end if;

  if (old.item_kind = 'theory' or new.item_kind = 'theory') then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;

  raise exception 'IMPORT_ITEM_UPDATE_FORBIDDEN' using errcode = '42501';
end;
$$;

create or replace function public.import_reparse_item_fingerprint(p_batch_id uuid)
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
                || '|' || i.answer_confirmed::text
                || '|' || md5(i.extracted::text)
                || '|' || md5(i.working::text),
              E'\n'
              order by i.sequence
            )
            from public.import_batch_items i
            where i.batch_id = p_batch_id
              and i.item_kind is distinct from 'theory'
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

create or replace function public.import_reparse_payload_fingerprint(p_batch_id uuid, p_questions jsonb)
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
          || coalesce(p_questions::text, '')
          || E'\n'
          || public.import_reparse_item_fingerprint(p_batch_id),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

create or replace function public.admin_preview_import_reparse(
  p_batch_id uuid,
  p_questions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_item public.import_batch_items%rowtype;
  v_q jsonb;
  v_matched integer := 0;
  v_unchanged integer := 0;
  v_will_update_working integer := 0;
  v_keep_edits integer := 0;
  v_saved_links integer := 0;
  v_blocked_published integer := 0;
  v_new_questions integer := 0;
  v_missing_from_source integer := 0;
  v_draft_needs_review integer := 0;
  v_ambiguous integer := 0;
  v_seen uuid[] := array[]::uuid[];
  v_seen_keys text[] := array[]::text[];
  v_source_number integer;
  v_seq integer;
  v_match_key text;
  v_match_count integer;
  v_published boolean;
  v_reason text := null;
  v_fingerprint text;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_batch_id is null or p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  -- Reject duplicate identifiers inside the incoming payload.
  select count(*)::integer into v_ambiguous
  from (
    select match_key
    from (
      select coalesce(
        nullif(q ->> 'sourceNumber', ''),
        'seq:' || coalesce(nullif(q ->> 'sequence', ''), '0')
      ) as match_key
      from jsonb_array_elements(p_questions) q
    ) keys
    group by match_key
    having count(*) > 1
  ) dups;

  if coalesce(v_ambiguous, 0) > 0 then
    v_reason := 'ambiguous_payload';
    return jsonb_build_object(
      'matched', 0,
      'unchanged', 0,
      'updateWorking', 0,
      'keepEdits', 0,
      'savedLinks', 0,
      'blockedPublished', 0,
      'newQuestions', 0,
      'missingFromSource', 0,
      'draftNeedsReview', 0,
      'ambiguous', true,
      'reason', v_reason,
      'fingerprint', null,
      'canApply', false
    );
  end if;

  -- Reject ambiguous rows already stored on the batch (duplicate source numbers).
  select count(*)::integer into v_ambiguous
  from (
    select source_number
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and source_number is not null
    group by source_number
    having count(*) > 1
  ) dups;

  if coalesce(v_ambiguous, 0) > 0 then
    v_reason := 'ambiguous_existing';
    return jsonb_build_object(
      'matched', 0,
      'unchanged', 0,
      'updateWorking', 0,
      'keepEdits', 0,
      'savedLinks', 0,
      'blockedPublished', 0,
      'newQuestions', 0,
      'missingFromSource', 0,
      'draftNeedsReview', 0,
      'ambiguous', true,
      'reason', v_reason,
      'fingerprint', null,
      'canApply', false
    );
  end if;

  for v_q in select * from jsonb_array_elements(p_questions)
  loop
    v_source_number := nullif(v_q ->> 'sourceNumber', '')::integer;
    v_seq := coalesce(nullif(v_q ->> 'sequence', '')::integer, 0);
    v_match_key := case
      when v_source_number is not null then 'num:' || v_source_number::text
      else 'seq:' || v_seq::text
    end;

    if v_match_key = any (v_seen_keys) then
      v_reason := 'ambiguous_payload';
      return jsonb_build_object(
        'matched', v_matched,
        'unchanged', v_unchanged,
        'updateWorking', v_will_update_working,
        'keepEdits', v_keep_edits,
        'savedLinks', v_saved_links,
        'blockedPublished', v_blocked_published,
        'newQuestions', v_new_questions,
        'missingFromSource', v_missing_from_source,
        'draftNeedsReview', v_draft_needs_review,
        'ambiguous', true,
        'reason', v_reason,
        'fingerprint', null,
        'canApply', false
      );
    end if;
    v_seen_keys := array_append(v_seen_keys, v_match_key);

    select count(*)::integer into v_match_count
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      );

    if v_match_count > 1 then
      v_reason := 'ambiguous_match';
      return jsonb_build_object(
        'matched', v_matched,
        'unchanged', v_unchanged,
        'updateWorking', v_will_update_working,
        'keepEdits', v_keep_edits,
        'savedLinks', v_saved_links,
        'blockedPublished', v_blocked_published,
        'newQuestions', v_new_questions,
        'missingFromSource', v_missing_from_source,
        'draftNeedsReview', v_draft_needs_review,
        'ambiguous', true,
        'reason', v_reason,
        'fingerprint', null,
        'canApply', false
      );
    end if;

    if v_match_count = 0 then
      v_new_questions := v_new_questions + 1;
      continue;
    end if;

    select * into v_item
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      );

    if v_item.id = any (v_seen) then
      v_reason := 'ambiguous_match';
      return jsonb_build_object(
        'matched', v_matched,
        'unchanged', v_unchanged,
        'updateWorking', v_will_update_working,
        'keepEdits', v_keep_edits,
        'savedLinks', v_saved_links,
        'blockedPublished', v_blocked_published,
        'newQuestions', v_new_questions,
        'missingFromSource', v_missing_from_source,
        'draftNeedsReview', v_draft_needs_review,
        'ambiguous', true,
        'reason', v_reason,
        'fingerprint', null,
        'canApply', false
      );
    end if;

    v_seen := array_append(v_seen, v_item.id);
    v_matched := v_matched + 1;

    if v_item.extracted is not distinct from v_q then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;

    if v_item.saved_question_id is not null then
      v_saved_links := v_saved_links + 1;
      select status = 'published' into v_published
      from public.questions
      where id = v_item.saved_question_id;
      if coalesce(v_published, false) then
        v_blocked_published := v_blocked_published + 1;
      else
        v_draft_needs_review := v_draft_needs_review + 1;
        if v_item.working is not distinct from public.import_working_from_extracted(v_item.extracted) then
          v_will_update_working := v_will_update_working + 1;
        else
          v_keep_edits := v_keep_edits + 1;
        end if;
      end if;
    elsif v_item.working is not distinct from public.import_working_from_extracted(v_item.extracted) then
      v_will_update_working := v_will_update_working + 1;
    else
      v_keep_edits := v_keep_edits + 1;
    end if;
  end loop;

  select count(*)::integer into v_missing_from_source
  from public.import_batch_items
  where batch_id = p_batch_id
    and item_kind is distinct from 'theory'
    and not (id = any (v_seen));

  v_fingerprint := public.import_reparse_payload_fingerprint(p_batch_id, p_questions);

  return jsonb_build_object(
    'matched', v_matched,
    'unchanged', v_unchanged,
    'updateWorking', v_will_update_working,
    'keepEdits', v_keep_edits,
    'savedLinks', v_saved_links,
    'blockedPublished', v_blocked_published,
    'newQuestions', v_new_questions,
    'missingFromSource', v_missing_from_source,
    'draftNeedsReview', v_draft_needs_review,
    'ambiguous', false,
    'reason', null,
    'fingerprint', v_fingerprint,
    'canApply', (v_blocked_published = 0 and v_ambiguous = 0)
  );
end;
$$;

create or replace function public.admin_apply_import_reparse(
  p_batch_id uuid,
  p_questions jsonb,
  p_preview_fingerprint text default null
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
  v_item public.import_batch_items%rowtype;
  v_q jsonb;
  v_preview jsonb;
  v_source_number integer;
  v_seq integer;
  v_match_count integer;
  v_updated integer := 0;
  v_kept integer := 0;
  v_inserted integer := 0;
  v_missing_flagged integer := 0;
  v_skipped_published integer := 0;
  v_draft_needs_review integer := 0;
  v_default_working jsonb;
  v_published boolean;
  v_seen uuid[] := array[]::uuid[];
  v_seen_keys text[] := array[]::text[];
  v_match_key text;
  v_next_seq integer;
  v_warnings jsonb;
  v_current_fp text;
  v_new_items jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_preview_fingerprint is null or length(trim(p_preview_fingerprint)) = 0 then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  -- Lock the batch first so preview fingerprint cannot race with concurrent edits.
  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  -- Lock all objective items for a stable revision snapshot.
  perform 1
  from public.import_batch_items
  where batch_id = p_batch_id
    and item_kind is distinct from 'theory'
  for update;

  v_current_fp := public.import_reparse_payload_fingerprint(p_batch_id, p_questions);
  if v_current_fp is distinct from p_preview_fingerprint then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  v_preview := public.admin_preview_import_reparse(p_batch_id, p_questions);
  if coalesce((v_preview ->> 'canApply')::boolean, false) is not true then
    if coalesce((v_preview ->> 'ambiguous')::boolean, false) then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;
    raise exception 'IMPORT_REPARSE_BLOCKED_PUBLISHED' using errcode = '55000';
  end if;
  if (v_preview ->> 'fingerprint') is distinct from p_preview_fingerprint then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_q in select * from jsonb_array_elements(p_questions)
  loop
    v_source_number := nullif(v_q ->> 'sourceNumber', '')::integer;
    v_seq := coalesce(nullif(v_q ->> 'sequence', '')::integer, 0);
    v_match_key := case
      when v_source_number is not null then 'num:' || v_source_number::text
      else 'seq:' || v_seq::text
    end;

    if v_match_key = any (v_seen_keys) then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;
    v_seen_keys := array_append(v_seen_keys, v_match_key);

    select count(*)::integer into v_match_count
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      );

    if v_match_count > 1 then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;

    if v_match_count = 0 then
      -- Stage new source questions; never invent answers beyond extraction.
      select coalesce(max(sequence), 0) + 1 into v_next_seq
      from public.import_batch_items
      where batch_id = p_batch_id;

      v_default_working := public.import_working_from_extracted(v_q);
      v_new_items := v_new_items || jsonb_build_array(
        jsonb_build_object(
          'sequence', v_next_seq,
          'source_number', v_source_number,
          'extracted', v_q,
          'working', v_default_working,
          'answer_candidate', coalesce(v_q -> 'answer', '{}'::jsonb),
          'warnings', coalesce(v_q -> 'warnings', '[]'::jsonb)
        )
      );
      -- Reserve the sequence locally for subsequent inserts in this loop.
      insert into public.import_batch_items (
        batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, updated_by
      ) values (
        p_batch_id,
        v_next_seq,
        v_source_number,
        v_q,
        v_default_working,
        coalesce(v_q -> 'answer', '{}'::jsonb),
        coalesce(v_q -> 'warnings', '[]'::jsonb),
        'pending',
        v_uid
      );
      v_inserted := v_inserted + 1;
      continue;
    end if;

    select * into v_item
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      )
    for update;

    if v_item.id = any (v_seen) then
      raise exception 'IMPORT_REPARSE_AMBIGUOUS' using errcode = '55000';
    end if;
    v_seen := array_append(v_seen, v_item.id);

    if v_item.saved_question_id is not null then
      select status = 'published' into v_published
      from public.questions
      where id = v_item.saved_question_id
      for update;
      if coalesce(v_published, false) then
        -- Published bank content is never mutated; leave staging extracted as-is for this item.
        v_skipped_published := v_skipped_published + 1;
        continue;
      end if;
    end if;

    if v_item.extracted is not distinct from v_q then
      continue;
    end if;

    v_default_working := public.import_working_from_extracted(v_q);

    if v_item.working is not distinct from public.import_working_from_extracted(v_item.extracted) then
      update public.import_batch_items
      set
        extracted = v_q,
        working = v_default_working,
        answer_candidate = coalesce(v_q -> 'answer', '{}'::jsonb),
        warnings = coalesce(v_q -> 'warnings', '[]'::jsonb),
        answer_confirmed = false,
        answer_confirmed_by = null,
        answer_confirmed_at = null,
        resolved_warnings = '[]'::jsonb,
        -- Linked drafts must leave "saved" so staff re-review and explicitly update the bank draft.
        review_state = 'pending',
        updated_by = v_uid,
        updated_at = now()
      where id = v_item.id;
      v_updated := v_updated + 1;
    else
      -- Preserve staff working copy; refresh proposed extraction and force re-confirmation.
      update public.import_batch_items
      set
        extracted = v_q,
        answer_candidate = coalesce(v_q -> 'answer', '{}'::jsonb),
        warnings = coalesce(v_q -> 'warnings', '[]'::jsonb),
        answer_confirmed = false,
        answer_confirmed_by = null,
        answer_confirmed_at = null,
        resolved_warnings = '[]'::jsonb,
        review_state = 'pending',
        updated_by = v_uid,
        updated_at = now()
      where id = v_item.id;
      v_kept := v_kept + 1;
    end if;

    if v_item.saved_question_id is not null then
      v_draft_needs_review := v_draft_needs_review + 1;
    end if;
  end loop;

  -- Flag items present in the batch but missing from the new source; never delete them here.
  for v_item in
    select *
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and not (id = any (v_seen))
    for update
  loop
    v_warnings := coalesce(v_item.warnings, '[]'::jsonb);
    if not exists (
      select 1
      from jsonb_array_elements(v_warnings) w
      where w ->> 'code' = 'missing_from_source'
    ) then
      v_warnings := v_warnings || jsonb_build_array(
        jsonb_build_object(
          'code', 'missing_from_source',
          'severity', 'error',
          'message', 'This question is no longer present in the source document after reparse.'
        )
      );
    end if;

    update public.import_batch_items
    set
      warnings = v_warnings,
      answer_confirmed = false,
      answer_confirmed_by = null,
      answer_confirmed_at = null,
      review_state = case when review_state = 'excluded' then review_state else 'pending' end,
      updated_by = v_uid,
      updated_at = now()
    where id = v_item.id;
    v_missing_flagged := v_missing_flagged + 1;
  end loop;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_reparse',
    'import_batches',
    p_batch_id,
    jsonb_build_object(
      'updated', v_updated,
      'keptEdits', v_kept,
      'inserted', v_inserted,
      'missingFlagged', v_missing_flagged,
      'draftNeedsReview', v_draft_needs_review,
      'skippedPublished', v_skipped_published,
      'preview', v_preview,
      'fingerprint', p_preview_fingerprint
    )
  );

  return jsonb_build_object(
    'updated', v_updated,
    'keptEdits', v_kept,
    'inserted', v_inserted,
    'missingFlagged', v_missing_flagged,
    'draftNeedsReview', v_draft_needs_review,
    'skippedPublished', v_skipped_published,
    'preview', v_preview
  );
end;
$$;

-- Replace prior 2-arg signature with fingerprint-aware apply.
drop function if exists public.admin_apply_import_reparse(uuid, jsonb);

revoke all on function public.import_reparse_item_fingerprint(uuid) from public, anon, authenticated;
revoke all on function public.import_reparse_payload_fingerprint(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.admin_preview_import_reparse(uuid, jsonb) from public, anon;
revoke all on function public.admin_apply_import_reparse(uuid, jsonb, text) from public, anon, authenticated;

grant execute on function public.admin_preview_import_reparse(uuid, jsonb) to authenticated;
grant execute on function public.admin_apply_import_reparse(uuid, jsonb, text) to authenticated;
