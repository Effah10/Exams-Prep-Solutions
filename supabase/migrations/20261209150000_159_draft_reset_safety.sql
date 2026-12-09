-- 159: Draft reset safety — published withdraw, storage enqueue gate, confirm locking,
-- full expected fingerprint, and admin_claim_import_storage_cleanup.
-- Replacement uploads use new import batch ids in storage paths; pending cleanup of an
-- older path cannot target files uploaded under a newer batch id prefix.

create or replace function public.draft_reset_jsonb_text_array_sorted(p_value jsonb)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(array_agg(t.elem order by t.elem), '{}'::text[])
  from jsonb_array_elements_text(coalesce(p_value, '[]'::jsonb)) as t(elem);
$$;

revoke all on function public.draft_reset_jsonb_text_array_sorted(jsonb) from public, anon, authenticated;

create or replace function public.draft_reset_jsonb_uuid_array_sorted(p_value jsonb)
returns uuid[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(array_agg(t.elem::uuid order by t.elem), '{}'::uuid[])
  from jsonb_array_elements_text(coalesce(p_value, '[]'::jsonb)) as t(elem);
$$;

revoke all on function public.draft_reset_jsonb_uuid_array_sorted(jsonb) from public, anon, authenticated;

create or replace function public.draft_reset_expected_matches(p_expected jsonb, p_actual jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_expected ->> 'mode' is distinct from p_actual ->> 'mode' then
    return false;
  end if;
  if p_expected ->> 'paperId' is distinct from p_actual ->> 'paperId' then
    return false;
  end if;
  if coalesce(p_expected ->> 'deletePaper', 'false')
       is distinct from coalesce(p_actual ->> 'deletePaper', 'false') then
    return false;
  end if;
  if coalesce(p_expected ->> 'paperStatus', '')
       is distinct from coalesce(p_actual ->> 'paperStatus', '') then
    return false;
  end if;
  if coalesce(p_expected -> 'batchStatuses', '{}'::jsonb)
       is distinct from coalesce(p_actual -> 'batchStatuses', '{}'::jsonb) then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'batchIds')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'batchIds') then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'questionIdsToDelete')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'questionIdsToDelete') then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'questionIdsToKeep')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'questionIdsToKeep') then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'membershipKeys')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'membershipKeys') then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'itemIds')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'itemIds') then
    return false;
  end if;
  if public.draft_reset_jsonb_text_array_sorted(p_expected -> 'storagePaths')
       is distinct from public.draft_reset_jsonb_text_array_sorted(p_actual -> 'storagePaths') then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.draft_reset_expected_matches(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.draft_reset_working_storage_paths(
  p_batch_id uuid,
  p_working jsonb
)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_paths text[] := '{}'::text[];
  v_prefix text := p_batch_id::text || '/';
  v_path text;
  v_elem jsonb;
begin
  if p_batch_id is null or p_working is null then
    return v_paths;
  end if;
  for v_elem in
    select jsonb_array_elements(coalesce(p_working -> 'assets', '[]'::jsonb))
  loop
    v_path := nullif(btrim(v_elem ->> 'storagePath'), '');
    if v_path is not null and v_path like v_prefix || '%' then
      v_paths := v_paths || v_path;
    end if;
  end loop;
  return v_paths;
end;
$$;

revoke all on function public.draft_reset_working_storage_paths(uuid, jsonb) from public, anon, authenticated;

create or replace function public.draft_reset_storage_path_referenced(p_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_path text := nullif(btrim(p_path), '');
begin
  if v_path is null then
    return false;
  end if;
  if exists (select 1 from public.import_batches b where b.storage_path = v_path) then
    return true;
  end if;
  if exists (
    select 1
    from public.import_batch_items i
    where public.draft_reset_working_storage_paths(i.batch_id, i.working) @> array[v_path]
  ) then
    return true;
  end if;
  return false;
end;
$$;

revoke all on function public.draft_reset_storage_path_referenced(text) from public, anon, authenticated;

drop function if exists public.draft_reset_question_keep_reason(uuid, uuid[], uuid, boolean);

create or replace function public.draft_reset_question_keep_reason(
  p_question_id uuid,
  p_doomed_batch_ids uuid[],
  p_doomed_paper_id uuid,
  p_linked boolean
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status public.question_status;
begin
  if p_linked then
    return 'linked_existing';
  end if;
  if p_question_id is null then
    return null;
  end if;

  select q.status into v_status from public.questions q where q.id = p_question_id;
  if not found then
    return 'missing';
  end if;
  if v_status = 'published' then
    return 'published_owned';
  end if;
  if v_status <> 'draft' then
    return 'not_draft';
  end if;
  if exists (select 1 from public.attempt_questions aq where aq.question_id = p_question_id) then
    return 'used_in_attempt';
  end if;
  if exists (select 1 from public.exam_questions eq where eq.question_id = p_question_id) then
    return 'exam_linked';
  end if;
  if p_doomed_paper_id is not null
     and exists (
       select 1
       from public.exam_paper_questions epq
       where epq.question_id = p_question_id
         and epq.paper_id is distinct from p_doomed_paper_id
     ) then
    return 'other_paper';
  end if;
  if p_doomed_paper_id is null
     and exists (select 1 from public.exam_paper_questions epq where epq.question_id = p_question_id) then
    return 'other_paper';
  end if;
  if coalesce(cardinality(p_doomed_batch_ids), 0) > 0
     and exists (
       select 1
       from public.import_batch_items i
       where not (i.batch_id = any (p_doomed_batch_ids))
         and (i.saved_question_id = p_question_id or i.linked_question_id = p_question_id)
     ) then
    return 'other_import';
  end if;
  return null;
end;
$$;

revoke all on function public.draft_reset_question_keep_reason(uuid, uuid[], uuid, boolean) from public, anon, authenticated;

create or replace function public.draft_reset_batch_links_paper(p_batch_id uuid, p_paper_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.import_batches b
    where b.id = p_batch_id
      and b.exam_paper_id = p_paper_id
  )
  or exists (
    select 1
    from public.import_batch_sections s
    where s.batch_id = p_batch_id
      and s.exam_paper_id = p_paper_id
  );
$$;

revoke all on function public.draft_reset_batch_links_paper(uuid, uuid) from public, anon, authenticated;

create or replace function public.draft_reset_batch_exclusive_to_paper(p_batch_id uuid, p_paper_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.draft_reset_batch_links_paper(p_batch_id, p_paper_id)
     and not exists (
       select 1
       from public.import_batches b
       where b.id = p_batch_id
         and b.exam_paper_id is not null
         and b.exam_paper_id is distinct from p_paper_id
     )
     and not exists (
       select 1
       from public.import_batch_sections s
       where s.batch_id = p_batch_id
         and s.exam_paper_id is not null
         and s.exam_paper_id is distinct from p_paper_id
     );
$$;

revoke all on function public.draft_reset_batch_exclusive_to_paper(uuid, uuid) from public, anon, authenticated;

create or replace function public.draft_reset_paper_hard_referenced(
  p_paper_id uuid,
  p_doomed_batch_ids uuid[]
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_relation regclass;
  v_column text;
  v_count integer;
begin
  if exists (
    select 1
    from public.import_batches b
    where b.exam_paper_id = p_paper_id
      and not (b.id = any (coalesce(p_doomed_batch_ids, '{}'::uuid[])))
  ) then
    return true;
  end if;
  if exists (
    select 1
    from public.import_batch_sections s
    join public.import_batches b on b.id = s.batch_id
    where s.exam_paper_id = p_paper_id
      and not (b.id = any (coalesce(p_doomed_batch_ids, '{}'::uuid[])))
  ) then
    return true;
  end if;
  if exists (
    select 1 from public.exam_attempts ea where ea.exam_paper_id = p_paper_id
  ) then
    return true;
  end if;

  for v_relation, v_column in
    select c.conrelid::regclass, a.attname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.confrelid = 'public.exam_papers'::regclass
      and c.contype = 'f'
      and c.conrelid not in (
        'public.exam_paper_questions'::regclass,
        'public.import_batches'::regclass,
        'public.import_batch_sections'::regclass
      )
      and cardinality(c.conkey) = 1
  loop
    execute format('select count(*)::integer from %s where %I = $1', v_relation, v_column)
      into v_count using p_paper_id;
    if v_count > 0 then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke all on function public.draft_reset_paper_hard_referenced(uuid, uuid[]) from public, anon, authenticated;

create or replace function public.draft_reset_preview_payload(
  p_mode text,
  p_batch_id uuid,
  p_paper_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_batch public.import_batches%rowtype;
  v_paper public.exam_papers%rowtype;
  v_subject_name text;
  v_doomed uuid[] := '{}'::uuid[];
  v_skipped jsonb := '[]'::jsonb;
  v_context_paper_id uuid;
  v_block text;
  v_imports jsonb := '[]'::jsonb;
  v_questions_delete jsonb := '[]'::jsonb;
  v_questions_keep jsonb := '[]'::jsonb;
  v_live jsonb := null;
  v_row record;
  v_linked boolean;
  v_qid uuid;
  v_reason text;
  v_item_paper_id uuid;
  v_item_paper_status text;
  v_counts jsonb;
  v_memberships integer := 0;
  v_uploads integer := 0;
  v_expected jsonb;
  v_question_ids_delete uuid[] := '{}'::uuid[];
  v_question_ids_keep uuid[] := '{}'::uuid[];
  v_membership_keys text[] := '{}'::text[];
  v_item_ids uuid[] := '{}'::uuid[];
  v_storage_paths text[] := '{}'::text[];
  v_batch_statuses jsonb := '{}'::jsonb;
  v_paper_status text := null;
  v_delete_paper boolean := false;
  v_membership_key text;
  v_path text;
  v_seen_delete uuid[] := '{}'::uuid[];
  v_seen_keep uuid[] := '{}'::uuid[];
begin
  v_block := null;

  if v_mode = 'import' then
    if p_batch_id is null then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    select * into v_batch from public.import_batches where id = p_batch_id;
    if not found then
      return jsonb_build_object(
        'mode', v_mode,
        'block', 'not_found',
        'paper', null,
        'imports', '[]'::jsonb,
        'sharedImports', '[]'::jsonb,
        'counts', jsonb_build_object(
          'uploads', 0, 'imports', 0, 'memberships', 0,
          'questionsToDelete', 0, 'questionsToKeep', 0
        ),
        'questionsToDelete', '[]'::jsonb,
        'questionsToKeep', '[]'::jsonb,
        'live', null,
        'expected', jsonb_build_object(
          'mode', v_mode,
          'batchIds', '[]'::jsonb,
          'paperId', null,
          'deletePaper', false,
          'paperStatus', null,
          'batchStatuses', '{}'::jsonb,
          'questionIdsToDelete', '[]'::jsonb,
          'questionIdsToKeep', '[]'::jsonb,
          'membershipKeys', '[]'::jsonb,
          'itemIds', '[]'::jsonb,
          'storagePaths', '[]'::jsonb,
          'counts', jsonb_build_object(
            'uploads', 0, 'imports', 0, 'memberships', 0,
            'questionsToDelete', 0, 'questionsToKeep', 0
          )
        )
      );
    end if;
    v_doomed := array[p_batch_id];
    v_context_paper_id := v_batch.exam_paper_id;
    if v_context_paper_id is null then
      select s.exam_paper_id
        into v_context_paper_id
      from public.import_batch_sections s
      where s.batch_id = p_batch_id
        and s.exam_paper_id is not null
      order by s.ordinal
      limit 1;
    end if;
  elsif v_mode = 'paper' then
    if p_paper_id is null then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    v_context_paper_id := p_paper_id;
    select * into v_paper from public.exam_papers where id = p_paper_id;
    if not found then
      return jsonb_build_object(
        'mode', v_mode,
        'block', 'not_found',
        'paper', null,
        'imports', '[]'::jsonb,
        'sharedImports', '[]'::jsonb,
        'counts', jsonb_build_object(
          'uploads', 0, 'imports', 0, 'memberships', 0,
          'questionsToDelete', 0, 'questionsToKeep', 0
        ),
        'questionsToDelete', '[]'::jsonb,
        'questionsToKeep', '[]'::jsonb,
        'live', null,
        'expected', jsonb_build_object(
          'mode', v_mode,
          'batchIds', '[]'::jsonb,
          'paperId', p_paper_id,
          'deletePaper', false,
          'paperStatus', null,
          'batchStatuses', '{}'::jsonb,
          'questionIdsToDelete', '[]'::jsonb,
          'questionIdsToKeep', '[]'::jsonb,
          'membershipKeys', '[]'::jsonb,
          'itemIds', '[]'::jsonb,
          'storagePaths', '[]'::jsonb,
          'counts', jsonb_build_object(
            'uploads', 0, 'imports', 0, 'memberships', 0,
            'questionsToDelete', 0, 'questionsToKeep', 0
          )
        )
      );
    end if;
    for v_batch in
      select b.*
      from public.import_batches b
      where public.draft_reset_batch_links_paper(b.id, p_paper_id)
      order by b.id
    loop
      if public.draft_reset_batch_exclusive_to_paper(v_batch.id, p_paper_id) then
        v_doomed := v_doomed || v_batch.id;
      else
        v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
          'id', v_batch.id,
          'filename', v_batch.source_filename,
          'reason', 'sharedImport'
        ));
      end if;
    end loop;
    v_delete_paper := true;
  else
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if v_context_paper_id is not null and v_paper.id is null then
    select * into v_paper from public.exam_papers where id = v_context_paper_id;
  end if;

  if v_paper.id is not null then
    v_paper_status := v_paper.status::text;
  end if;

  if v_mode = 'paper' and v_paper.id is not null then
    if v_paper.status = 'archived' then
      v_block := 'not_draft_paper';
      v_delete_paper := false;
    elsif v_paper.status = 'published' then
      v_block := 'withdraw_first';
      v_delete_paper := false;
      v_live := jsonb_build_object(
        'paper', jsonb_build_object(
          'id', v_paper.id,
          'status', v_paper.status,
          'title', v_paper.title,
          'year', v_paper.year,
          'session', v_paper.session
        ),
        'questions', '[]'::jsonb
      );
    elsif v_paper.status <> 'draft' then
      v_block := 'not_draft_paper';
      v_delete_paper := false;
    elsif public.draft_reset_paper_hard_referenced(v_paper.id, v_doomed) then
      v_block := 'referenced';
      v_delete_paper := false;
    end if;
  end if;

  if v_paper.id is not null then
    select s.name into v_subject_name from public.subjects s where s.id = v_paper.subject_id;
  end if;

  for v_batch in
    select * from public.import_batches where id = any (v_doomed) order by id
  loop
    v_batch_statuses := v_batch_statuses || jsonb_build_object(v_batch.id::text, v_batch.status);
    v_imports := v_imports || jsonb_build_array(jsonb_build_object(
      'id', v_batch.id,
      'filename', v_batch.source_filename,
      'status', v_batch.status,
      'createdBy', v_batch.created_by,
      'itemCount', (
        select count(*)::integer from public.import_batch_items i where i.batch_id = v_batch.id
      ),
      'storagePath', v_batch.storage_path
    ));
    if v_batch.storage_path is not null and length(btrim(v_batch.storage_path)) > 0 then
      v_uploads := v_uploads + 1;
      v_storage_paths := v_storage_paths || btrim(v_batch.storage_path);
    end if;
  end loop;

  for v_row in
    select i.*, public.import_item_paper_id(i.batch_id, i.section_id) as item_paper_id
    from public.import_batch_items i
    where i.batch_id = any (v_doomed)
    order by i.batch_id, i.sequence
  loop
    v_item_ids := v_item_ids || v_row.id;
    v_linked := coalesce(v_row.duplicate_decision = 'link_existing', false)
      or (v_row.saved_question_id is null and v_row.linked_question_id is not null);
    v_qid := case
      when v_linked then coalesce(v_row.linked_question_id, v_row.saved_question_id)
      else v_row.saved_question_id
    end;
    v_item_paper_id := v_row.item_paper_id;
    v_item_paper_status := null;
    if v_item_paper_id is not null then
      select p.status::text into v_item_paper_status
      from public.exam_papers p
      where p.id = v_item_paper_id;
    end if;

    v_reason := public.draft_reset_question_keep_reason(
      v_qid, v_doomed, v_item_paper_id, v_linked and v_qid is not null
    );

  v_path := null;
    foreach v_path in array public.draft_reset_working_storage_paths(v_row.batch_id, v_row.working) loop
      v_storage_paths := v_storage_paths || v_path;
    end loop;

    if v_reason is null and v_row.saved_question_id is not null and not v_linked then
      if not (v_row.saved_question_id = any (v_seen_delete)) then
        v_seen_delete := v_seen_delete || v_row.saved_question_id;
        v_question_ids_delete := v_question_ids_delete || v_row.saved_question_id;
        v_questions_delete := v_questions_delete || jsonb_build_array(jsonb_build_object(
          'questionId', v_row.saved_question_id,
          'itemId', v_row.id,
          'batchId', v_row.batch_id,
          'sourceNumber', v_row.source_number
        ));
      end if;
      if v_item_paper_id is not null then
        if v_item_paper_status = 'published' and v_block is distinct from 'referenced' then
          v_block := 'withdraw_first';
          v_live := coalesce(v_live, '{}'::jsonb);
          v_live := jsonb_set(
            v_live,
            '{questions}',
            coalesce(v_live -> 'questions', '[]'::jsonb) ||
              jsonb_build_array(jsonb_build_object(
                'id', v_row.saved_question_id,
                'status', 'published',
                'sourceNumber', v_row.source_number
              ))
          );
        elsif v_item_paper_status = 'draft'
              and v_block is null
              and v_mode = 'import' then
          v_membership_key := v_item_paper_id::text || ':' || v_row.saved_question_id::text;
          if not (v_membership_key = any (v_membership_keys)) then
            v_membership_keys := v_membership_keys || v_membership_key;
          end if;
        end if;
      end if;
    elsif v_qid is not null then
      if not (v_qid = any (v_seen_keep)) then
        v_seen_keep := v_seen_keep || v_qid;
        v_question_ids_keep := v_question_ids_keep || v_qid;
      end if;
      v_questions_keep := v_questions_keep || jsonb_build_array(jsonb_build_object(
        'questionId', v_qid,
        'itemId', v_row.id,
        'batchId', v_row.batch_id,
        'reason', coalesce(v_reason, 'not_saved_here'),
        'sourceNumber', v_row.source_number
      ));
      if v_reason = 'published_owned' and v_block is distinct from 'referenced' then
        v_block := 'withdraw_first';
        v_live := coalesce(v_live, '{}'::jsonb);
        v_live := jsonb_set(
          v_live,
          '{questions}',
          coalesce(v_live -> 'questions', '[]'::jsonb) ||
            jsonb_build_array(jsonb_build_object(
              'id', v_qid,
              'status', 'published',
              'sourceNumber', v_row.source_number
            ))
        );
      end if;
    end if;
  end loop;

  if v_mode = 'paper'
     and v_delete_paper
     and v_paper.id is not null
     and v_paper.status = 'draft'
     and v_block is null then
    for v_row in
      select epq.paper_id, epq.question_id
      from public.exam_paper_questions epq
      where epq.paper_id = v_paper.id
      order by epq.question_id
    loop
      v_membership_key := v_row.paper_id::text || ':' || v_row.question_id::text;
      if not (v_membership_key = any (v_membership_keys)) then
        v_membership_keys := v_membership_keys || v_membership_key;
      end if;
    end loop;
  end if;

  select coalesce(array_agg(distinct x order by x), '{}'::text[])
    into v_storage_paths
  from unnest(v_storage_paths) x
  where x is not null and length(btrim(x)) > 0;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_question_ids_delete
  from unnest(v_question_ids_delete) x;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_question_ids_keep
  from unnest(v_question_ids_keep) x;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_item_ids
  from unnest(v_item_ids) x;

  select coalesce(array_agg(distinct x order by x), '{}'::text[])
    into v_membership_keys
  from unnest(v_membership_keys) x;

  v_memberships := coalesce(cardinality(v_membership_keys), 0);

  v_counts := jsonb_build_object(
    'uploads', coalesce(v_uploads, 0),
    'imports', coalesce(cardinality(v_doomed), 0),
    'memberships', coalesce(v_memberships, 0),
    'questionsToDelete', coalesce(cardinality(v_question_ids_delete), 0),
    'questionsToKeep', jsonb_array_length(v_questions_keep)
  );

  v_expected := jsonb_build_object(
    'mode', v_mode,
    'batchIds', to_jsonb(coalesce(array(select unnest(v_doomed) order by 1), '{}'::uuid[])),
    'paperId', v_context_paper_id,
    'deletePaper', v_delete_paper and v_block is null,
    'paperStatus', v_paper_status,
    'batchStatuses', v_batch_statuses,
    'questionIdsToDelete', to_jsonb(v_question_ids_delete),
    'questionIdsToKeep', to_jsonb(v_question_ids_keep),
    'membershipKeys', to_jsonb(v_membership_keys),
    'itemIds', to_jsonb(v_item_ids),
    'storagePaths', to_jsonb(v_storage_paths),
    'counts', v_counts
  );

  return jsonb_build_object(
    'mode', v_mode,
    'block', v_block,
    'paper', case
      when v_paper.id is null then null
      else jsonb_build_object(
        'id', v_paper.id,
        'subjectId', v_paper.subject_id,
        'subjectName', v_subject_name,
        'year', v_paper.year,
        'session', v_paper.session,
        'paperType', v_paper.paper_type,
        'status', v_paper.status,
        'title', v_paper.title
      )
    end,
    'imports', v_imports,
    'sharedImports', v_skipped,
    'counts', v_counts,
    'questionsToDelete', v_questions_delete,
    'questionsToKeep', v_questions_keep,
    'live', v_live,
    'expected', v_expected
  );
end;
$$;

revoke all on function public.draft_reset_preview_payload(text, uuid, uuid) from public, anon, authenticated;

create or replace function public.admin_preview_draft_reset(
  p_mode text,
  p_batch_id uuid,
  p_paper_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return public.draft_reset_preview_payload(p_mode, p_batch_id, p_paper_id);
end;
$$;

revoke all on function public.admin_preview_draft_reset(text, uuid, uuid) from public, anon;
grant execute on function public.admin_preview_draft_reset(text, uuid, uuid) to authenticated;

create or replace function public.admin_enqueue_import_storage_cleanup(p_paths text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_path text;
  v_inserted integer := 0;
  v_row_count integer;
begin
  if coalesce(current_setting('eps.draft_reset_enqueue', true), '') <> '1' then
    raise exception 'IMPORT_STORAGE_CLEANUP_FORBIDDEN' using errcode = '42501';
  end if;
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_paths), 0) = 0 then
    return 0;
  end if;
  foreach v_path in array p_paths loop
    v_path := nullif(btrim(v_path), '');
    if v_path is null then
      continue;
    end if;
    insert into public.import_storage_cleanup (object_path, created_by)
    values (v_path, v_uid)
    on conflict (object_path) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end loop;
  return v_inserted;
end;
$$;

comment on function public.admin_enqueue_import_storage_cleanup(text[]) is
  'Internal draft-reset enqueue only (eps.draft_reset_enqueue). Replacement uploads use new batch id prefixes.';

create or replace function public.admin_list_import_storage_cleanup(p_limit integer default 100)
returns setof public.import_storage_cleanup
language plpgsql
security definer
set search_path = ''
stable
as $$
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return query
  select *
  from public.import_storage_cleanup
  order by created_at asc
  limit greatest(1, least(coalesce(p_limit, 100), 1000));
end;
$$;

create or replace function public.admin_clear_import_storage_cleanup(p_paths text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed integer;
  v_path text;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_paths), 0) = 0 then
    return 0;
  end if;
  foreach v_path in array p_paths loop
    v_path := nullif(btrim(v_path), '');
    if v_path is null then
      continue;
    end if;
    if not exists (
      select 1 from public.import_storage_cleanup c where c.object_path = v_path
    ) then
      raise exception 'IMPORT_STORAGE_CLEANUP_NOT_FOUND' using errcode = 'P0002';
    end if;
    if public.draft_reset_storage_path_referenced(v_path) then
      raise exception 'IMPORT_STORAGE_STILL_REFERENCED' using errcode = '23503';
    end if;
  end loop;
  delete from public.import_storage_cleanup
  where object_path = any (
    select nullif(btrim(p), '')
    from unnest(coalesce(p_paths, '{}'::text[])) p
    where nullif(btrim(p), '') is not null
  );
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

create or replace function public.admin_fail_import_storage_cleanup(p_path text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if nullif(btrim(p_path), '') is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.import_storage_cleanup c where c.object_path = nullif(btrim(p_path), '')
  ) then
    raise exception 'IMPORT_STORAGE_CLEANUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  if public.draft_reset_storage_path_referenced(nullif(btrim(p_path), '')) then
    raise exception 'IMPORT_STORAGE_STILL_REFERENCED' using errcode = '23503';
  end if;
  update public.import_storage_cleanup
  set attempts = attempts + 1,
      last_error = nullif(left(btrim(coalesce(p_error, '')), 2000), '')
  where object_path = nullif(btrim(p_path), '');
end;
$$;

create or replace function public.admin_claim_import_storage_cleanup(p_limit integer default 100)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.import_storage_cleanup%rowtype;
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 1000));
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  for v_row in
    select *
    from public.import_storage_cleanup
    order by created_at asc
    limit v_limit
  loop
    if not public.draft_reset_storage_path_referenced(v_row.object_path) then
      return next v_row.object_path;
    end if;
  end loop;
end;
$$;

revoke all on function public.admin_enqueue_import_storage_cleanup(text[]) from public, anon, authenticated;
revoke all on function public.admin_list_import_storage_cleanup(integer) from public, anon, authenticated;
revoke all on function public.admin_clear_import_storage_cleanup(text[]) from public, anon, authenticated;
revoke all on function public.admin_fail_import_storage_cleanup(text, text) from public, anon, authenticated;
revoke all on function public.admin_claim_import_storage_cleanup(integer) from public, anon, authenticated;
grant execute on function public.admin_list_import_storage_cleanup(integer) to authenticated;
grant execute on function public.admin_clear_import_storage_cleanup(text[]) to authenticated;
grant execute on function public.admin_fail_import_storage_cleanup(text, text) to authenticated;
grant execute on function public.admin_claim_import_storage_cleanup(integer) to authenticated;

create or replace function public.admin_confirm_draft_reset(
  p_mode text,
  p_batch_id uuid,
  p_paper_id uuid,
  p_expected jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_preview jsonb;
  v_block text;
  v_doomed uuid[];
  v_paper_id uuid;
  v_delete_paper boolean := false;
  v_storage text[] := '{}'::text[];
  v_paths text[];
  v_deleted_questions uuid[] := '{}'::uuid[];
  v_deleted_batches uuid[] := '{}'::uuid[];
  v_deleted_items uuid[];
  v_deleted_paper uuid;
  v_counts jsonb;
  v_membership_keys text[];
  v_question_ids_delete uuid[];
  v_lock_paper_ids uuid[] := '{}'::uuid[];
  v_membership_key text;
  v_paper_part uuid;
  v_question_part uuid;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_mode = 'import' and p_batch_id is not null then
    if not exists (select 1 from public.import_batches where id = p_batch_id) then
      return jsonb_build_object('ok', true, 'alreadyDeleted', true);
    end if;
    perform b.id
    from public.import_batches b
    where b.id = p_batch_id
    for update;
  end if;
  if v_mode = 'paper' and p_paper_id is not null then
    if not exists (select 1 from public.exam_papers where id = p_paper_id) then
      return jsonb_build_object('ok', true, 'alreadyDeleted', true);
    end if;
    perform p.id
    from public.exam_papers p
    where p.id = p_paper_id
    for update;
    perform b.id
    from public.import_batches b
    where public.draft_reset_batch_links_paper(b.id, p_paper_id)
      and public.draft_reset_batch_exclusive_to_paper(b.id, p_paper_id)
    order by b.id
    for update;
  end if;

  v_preview := public.draft_reset_preview_payload(p_mode, p_batch_id, p_paper_id);
  v_block := v_preview ->> 'block';
  if v_block = 'not_found' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_block is not null then
    return jsonb_build_object('ok', false, 'error', v_block);
  end if;

  select coalesce(array_agg(batch_id::uuid order by 1), '{}'::uuid[])
    into v_doomed
  from jsonb_array_elements_text(
    coalesce(v_preview -> 'expected' -> 'batchIds', '[]'::jsonb)
  ) as t(batch_id);

  v_paper_id := nullif(v_preview #>> '{expected,paperId}', '')::uuid;
  v_question_ids_delete := public.draft_reset_jsonb_uuid_array_sorted(v_preview -> 'expected' -> 'questionIdsToDelete');
  v_membership_keys := public.draft_reset_jsonb_text_array_sorted(v_preview -> 'expected' -> 'membershipKeys');

  if coalesce(cardinality(v_doomed), 0) > 0 then
    perform b.id
    from public.import_batches b
    where b.id = any (v_doomed)
    order by b.id
    for update;
  end if;

  if v_paper_id is not null then
    v_lock_paper_ids := array[v_paper_id];
  end if;
  foreach v_membership_key in array coalesce(v_membership_keys, '{}'::text[]) loop
    v_paper_part := split_part(v_membership_key, ':', 1)::uuid;
    if v_paper_part is not null and not (v_paper_part = any (coalesce(v_lock_paper_ids, '{}'::uuid[]))) then
      v_lock_paper_ids := coalesce(v_lock_paper_ids, '{}'::uuid[]) || v_paper_part;
    end if;
  end loop;
  if v_mode = 'paper' and p_paper_id is not null
     and not (p_paper_id = any (coalesce(v_lock_paper_ids, '{}'::uuid[]))) then
    v_lock_paper_ids := coalesce(v_lock_paper_ids, '{}'::uuid[]) || p_paper_id;
  end if;
  if coalesce(cardinality(v_lock_paper_ids), 0) > 0 then
    perform p.id
    from public.exam_papers p
    where p.id = any (v_lock_paper_ids)
    order by p.id
    for update;
  end if;

  if coalesce(cardinality(v_question_ids_delete), 0) > 0 then
    perform q.id
    from public.questions q
    where q.id = any (v_question_ids_delete)
    order by q.id
    for update;
  end if;

  v_preview := public.draft_reset_preview_payload(p_mode, p_batch_id, p_paper_id);
  v_block := v_preview ->> 'block';
  if v_block = 'not_found' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_block is not null then
    return jsonb_build_object('ok', false, 'error', v_block);
  end if;
  if not public.draft_reset_expected_matches(p_expected, v_preview -> 'expected') then
    return jsonb_build_object('ok', false, 'error', 'stale_preview');
  end if;

  select coalesce(array_agg(batch_id::uuid order by 1), '{}'::uuid[])
    into v_doomed
  from jsonb_array_elements_text(
    coalesce(v_preview -> 'expected' -> 'batchIds', '[]'::jsonb)
  ) as t(batch_id);

  v_paper_id := nullif(v_preview #>> '{expected,paperId}', '')::uuid;
  v_delete_paper := coalesce((v_preview -> 'expected' ->> 'deletePaper')::boolean, false);
  v_membership_keys := public.draft_reset_jsonb_text_array_sorted(v_preview -> 'expected' -> 'membershipKeys');
  v_question_ids_delete := public.draft_reset_jsonb_uuid_array_sorted(v_preview -> 'expected' -> 'questionIdsToDelete');
  v_storage := public.draft_reset_jsonb_text_array_sorted(v_preview -> 'expected' -> 'storagePaths');

  perform set_config('eps.import_item_internal', '1', true);
  if to_regprocedure('public.theory_import_open_write()') is not null then
    perform public.theory_import_open_write();
  end if;

  if v_delete_paper and v_paper_id is not null then
    delete from public.exam_paper_questions epq
    where epq.paper_id = v_paper_id;
  elsif coalesce(cardinality(v_membership_keys), 0) > 0 then
    foreach v_membership_key in array v_membership_keys loop
      v_paper_part := split_part(v_membership_key, ':', 1)::uuid;
      v_question_part := split_part(v_membership_key, ':', 2)::uuid;
      delete from public.exam_paper_questions epq
      where epq.paper_id = v_paper_part
        and epq.question_id = v_question_part;
    end loop;
  end if;

  if coalesce(cardinality(v_doomed), 0) > 0 then
    update public.import_batch_items
    set saved_question_id = null
    where batch_id = any (v_doomed)
      and saved_question_id = any (coalesce(v_question_ids_delete, '{}'::uuid[]));

    with deleted as (
      delete from public.import_batch_items i
      where i.batch_id = any (v_doomed)
      returning i.id
    )
    select coalesce(array_agg(id order by id), '{}'::uuid[])
      into v_deleted_items
    from deleted;
  end if;

  with deleted as (
    delete from public.questions q
    where q.id = any (coalesce(v_question_ids_delete, '{}'::uuid[]))
      and q.status = 'draft'
    returning q.id
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[])
    into v_deleted_questions
  from deleted;

  with deleted as (
    delete from public.import_batches b
    where b.id = any (coalesce(v_doomed, '{}'::uuid[]))
    returning b.id
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[])
    into v_deleted_batches
  from deleted;

  if v_delete_paper and v_paper_id is not null then
    delete from public.exam_papers p
    where p.id = v_paper_id
      and p.status = 'draft'
    returning p.id into v_deleted_paper;
  end if;

  v_paths := coalesce(v_storage, '{}'::text[]);
  perform set_config('eps.draft_reset_enqueue', '1', true);
  perform public.admin_enqueue_import_storage_cleanup(v_paths);

  v_counts := jsonb_build_object(
    'uploads', coalesce((v_preview -> 'counts' ->> 'uploads')::integer, 0),
    'imports', coalesce(cardinality(v_deleted_batches), 0),
    'memberships', coalesce(cardinality(v_membership_keys), 0),
    'questionsToDelete', coalesce(cardinality(v_deleted_questions), 0),
    'questionsToKeep', coalesce((v_preview -> 'counts' ->> 'questionsToKeep')::integer, 0)
  );

  perform public.admin_write_audit(
    v_uid,
    'draft_reset',
    case when v_delete_paper then 'exam_papers' else 'import_batches' end,
    coalesce(v_deleted_paper, case when cardinality(v_deleted_batches) > 0 then v_deleted_batches[1] else p_batch_id end),
    jsonb_build_object(
      'mode', v_mode,
      'batchIds', to_jsonb(v_deleted_batches),
      'paperId', v_paper_id,
      'deletedPaper', v_deleted_paper,
      'deletedQuestions', to_jsonb(v_deleted_questions),
      'counts', v_counts,
      'storagePaths', to_jsonb(v_paths)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'alreadyDeleted', false,
    'mode', v_mode,
    'counts', v_counts,
    'storagePaths', to_jsonb(v_paths),
    'deletedBatchIds', to_jsonb(v_deleted_batches),
    'deletedPaperId', v_deleted_paper,
    'deletedQuestionIds', to_jsonb(v_deleted_questions)
  );
end;
$$;

revoke all on function public.admin_confirm_draft_reset(text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.admin_confirm_draft_reset(text, uuid, uuid, jsonb) to authenticated;

comment on function public.admin_confirm_draft_reset(text, uuid, uuid, jsonb) is
  'Atomically confirms a draft reset after lock + expected fingerprint match; enqueues storage via internal gate only.';

do $draft_reset_retarget_verify$
declare
  signature text;
  definition text;
  require_unlinked constant text[] := array[
    'public.admin_remove_import_item(uuid,boolean)',
    'public.admin_remove_theory_import_item(uuid,boolean)',
    'public.admin_remove_import_batch(uuid,boolean)',
    'public.admin_delete_abandoned_import(uuid,boolean)'
  ];
begin
  foreach signature in array array[
    'public.admin_delete_exam_paper(uuid)',
    'public.admin_delete_abandoned_import(uuid,boolean)',
    'public.admin_remove_import_item(uuid,boolean)',
    'public.admin_remove_import_batch(uuid,boolean)',
    'public.admin_remove_theory_import_item(uuid,boolean)',
    'public.admin_cleanup_import_shells(uuid[],boolean)',
    'public.admin_preview_import_removal(uuid)'
  ]
  loop
    definition := pg_get_functiondef(to_regprocedure(signature));
    if definition is null then
      raise exception 'Missing destructive RPC %', signature;
    end if;
    if position('content.delete' in definition) = 0 then
      raise exception '% missing content.delete permission', signature;
    end if;
    if position('created_by <> v_uid' in definition) > 0
       or position('created_by is distinct from auth.uid()' in definition) > 0
       or position('reason := ''not_owner''' in definition) > 0 then
      raise exception '% still has owner-only denial', signature;
    end if;
    if signature = any (require_unlinked)
       and position('require_unlinked_import_removal' in definition) = 0 then
      raise exception '% missing require_unlinked_import_removal', signature;
    end if;
  end loop;
end;
$draft_reset_retarget_verify$;