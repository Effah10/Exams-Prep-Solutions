-- Forward correction for 098:
-- 1) Newly inserted reparse items must be tracked in v_seen (not false-flagged missing).
-- 2) Null source_number inserts keep the payload sequence when free so rematch is stable.
-- 3) Preview fingerprints include linked bank question status/version/updated_at.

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
                || '|' || md5(i.working::text)
                || '|' || coalesce(q.status::text, '')
                || '|' || coalesce(q.version::text, '')
                || '|' || coalesce(q.updated_at::text, ''),
              E'\n'
              order by i.sequence
            )
            from public.import_batch_items i
            left join public.questions q on q.id = i.saved_question_id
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
  v_new_id uuid;
  v_warnings jsonb;
  v_current_fp text;
  v_snapshot_ids uuid[];
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_preview_fingerprint is null or length(trim(p_preview_fingerprint)) = 0 then
    raise exception 'IMPORT_REPARSE_STALE' using errcode = '55000';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  -- Snapshot item ids that existed before this apply so newly inserted rows are never
  -- treated as missing_from_source.
  select coalesce(array_agg(i.id order by i.sequence), array[]::uuid[])
    into v_snapshot_ids
  from public.import_batch_items i
  where i.batch_id = p_batch_id
    and i.item_kind is distinct from 'theory';

  perform 1
  from public.import_batch_items
  where batch_id = p_batch_id
    and item_kind is distinct from 'theory'
  for update;

  -- Also lock linked bank questions so status/version changes invalidate the fingerprint.
  perform 1
  from public.questions q
  where q.id in (
    select saved_question_id
    from public.import_batch_items
    where batch_id = p_batch_id
      and saved_question_id is not null
  )
  for update of q;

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
      -- Prefer the payload sequence when free so null-sourceNumber rematch stays stable.
      if v_seq > 0 and not exists (
        select 1
        from public.import_batch_items
        where batch_id = p_batch_id
          and sequence = v_seq
      ) then
        v_next_seq := v_seq;
      else
        select coalesce(max(sequence), 0) + 1 into v_next_seq
        from public.import_batch_items
        where batch_id = p_batch_id;
      end if;

      v_default_working := public.import_working_from_extracted(v_q);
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
      )
      returning id into v_new_id;

      v_seen := array_append(v_seen, v_new_id);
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
        review_state = 'pending',
        updated_by = v_uid,
        updated_at = now()
      where id = v_item.id;
      v_updated := v_updated + 1;
    else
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

  -- Only flag items that existed before this apply and were not matched.
  for v_item in
    select *
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and id = any (v_snapshot_ids)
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

revoke all on function public.admin_apply_import_reparse(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_apply_import_reparse(uuid, jsonb, text) to authenticated;
revoke all on function public.import_reparse_item_fingerprint(uuid) from public, anon, authenticated;
