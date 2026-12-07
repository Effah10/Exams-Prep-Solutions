-- Safe reparse: refresh extracted content without wiping staff edits or saved question links.
-- Published bank questions are never mutated here.

create or replace function public.import_working_from_extracted(p_extracted jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'questionText', coalesce(p_extracted ->> 'questionText', ''),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object('label', o ->> 'label', 'text', o ->> 'text') order by ordinality)
      from jsonb_array_elements(coalesce(p_extracted -> 'options', '[]'::jsonb)) with ordinality as t(o, ordinality)
    ), '[]'::jsonb),
    'correctOptionLabel', nullif(upper(trim(coalesce(p_extracted -> 'answer' ->> 'label', ''))), ''),
    'explanation', nullif(p_extracted ->> 'explanation', ''),
    'topicId', null,
    'difficulty', null,
    'sourceLabel', nullif(p_extracted ->> 'sourceLabel', '')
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
  v_seen uuid[] := array[]::uuid[];
  v_source_number integer;
  v_seq integer;
  v_published boolean;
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

  for v_q in select * from jsonb_array_elements(p_questions)
  loop
    v_source_number := nullif(v_q ->> 'sourceNumber', '')::integer;
    v_seq := coalesce(nullif(v_q ->> 'sequence', '')::integer, 0);
    select * into v_item
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      )
    order by sequence
    limit 1;

    if not found then
      v_new_questions := v_new_questions + 1;
      continue;
    end if;

    v_seen := array_append(v_seen, v_item.id);
    v_matched := v_matched + 1;

    if v_item.extracted is not distinct from v_q then
      v_unchanged := v_unchanged + 1;
    elsif v_item.saved_question_id is not null then
      v_saved_links := v_saved_links + 1;
      select status = 'published' into v_published
      from public.questions
      where id = v_item.saved_question_id;
      if coalesce(v_published, false) then
        v_blocked_published := v_blocked_published + 1;
      elsif v_item.working is not distinct from public.import_working_from_extracted(v_item.extracted) then
        v_will_update_working := v_will_update_working + 1;
      else
        v_keep_edits := v_keep_edits + 1;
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

  return jsonb_build_object(
    'matched', v_matched,
    'unchanged', v_unchanged,
    'updateWorking', v_will_update_working,
    'keepEdits', v_keep_edits,
    'savedLinks', v_saved_links,
    'blockedPublished', v_blocked_published,
    'newQuestions', v_new_questions,
    'missingFromSource', v_missing_from_source,
    'canApply', (v_blocked_published = 0)
  );
end;
$$;

create or replace function public.admin_apply_import_reparse(
  p_batch_id uuid,
  p_questions jsonb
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
  v_updated integer := 0;
  v_kept integer := 0;
  v_skipped_published integer := 0;
  v_default_working jsonb;
  v_published boolean;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_preview := public.admin_preview_import_reparse(p_batch_id, p_questions);
  if coalesce((v_preview ->> 'canApply')::boolean, false) is not true then
    raise exception 'IMPORT_REPARSE_BLOCKED_PUBLISHED' using errcode = '55000';
  end if;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found or v_batch.created_by is distinct from v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_q in select * from jsonb_array_elements(p_questions)
  loop
    v_source_number := nullif(v_q ->> 'sourceNumber', '')::integer;
    v_seq := coalesce(nullif(v_q ->> 'sequence', '')::integer, 0);
    select * into v_item
    from public.import_batch_items
    where batch_id = p_batch_id
      and item_kind is distinct from 'theory'
      and (
        (v_source_number is not null and source_number = v_source_number)
        or (v_source_number is null and sequence = v_seq)
      )
    order by sequence
    limit 1
    for update;

    if not found then
      continue;
    end if;

    if v_item.saved_question_id is not null then
      select status = 'published' into v_published
      from public.questions
      where id = v_item.saved_question_id;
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
        review_state = case when review_state = 'saved' then 'saved' else 'pending' end,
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
        review_state = case when review_state = 'saved' then 'saved' else 'pending' end,
        updated_by = v_uid,
        updated_at = now()
      where id = v_item.id;
      v_kept := v_kept + 1;
    end if;
  end loop;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_reparse',
    'import_batches',
    p_batch_id,
    jsonb_build_object('updated', v_updated, 'keptEdits', v_kept, 'skippedPublished', v_skipped_published, 'preview', v_preview)
  );

  return jsonb_build_object(
    'updated', v_updated,
    'keptEdits', v_kept,
    'skippedPublished', v_skipped_published,
    'preview', v_preview
  );
end;
$$;

revoke all on function public.import_working_from_extracted(jsonb) from public, anon, authenticated;
revoke all on function public.admin_preview_import_reparse(uuid, jsonb) from public, anon;
revoke all on function public.admin_apply_import_reparse(uuid, jsonb) from public, anon;
grant execute on function public.admin_preview_import_reparse(uuid, jsonb) to authenticated;
grant execute on function public.admin_apply_import_reparse(uuid, jsonb) to authenticated;
