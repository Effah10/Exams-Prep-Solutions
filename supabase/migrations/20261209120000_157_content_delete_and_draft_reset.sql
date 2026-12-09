-- 157: Dedicated content.delete permission, retarget destructive import/paper RPCs,
-- durable import storage cleanup queue, and atomic draft-reset preview/confirm.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('content.delete', '{content.edit}', true, 33)
on conflict (key) do update set requires = excluded.requires, delegable = excluded.delegable, sort_order = excluded.sort_order;
update public.admin_permission_registry set sort_order = 34 where key = 'content.publish';

create or replace function public.admin_can_delete_content()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.admin_has_permission('content.delete');
$function$;

revoke all on function public.admin_can_delete_content() from public, anon;
grant execute on function public.admin_can_delete_content() to authenticated;

comment on function public.admin_can_delete_content() is
  'True when the caller may permanently delete imports, draft papers, and perform draft reset.';

do $retarget_destructive$
declare
  signature text;
  definition text;
  owner_line constant text :=
    'if v_batch.created_by <> v_uid then raise exception ''ADMIN_PERMISSION_DENIED'' using errcode = ''42501''; end if;';
  owner_distinct_line constant text :=
    E'    elsif b.created_by is distinct from auth.uid() then\n      reason := ''not_owner'';';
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
  if position('admin_has_permission(''content.edit'')' in definition) > 0 then
      definition := replace(
        definition,
        'admin_has_permission(''content.edit'')',
        'admin_has_permission(''content.delete'')'
      );
    end if;
    if position('admin_can_contribute_content()' in definition) > 0 then
      definition := replace(
        definition,
        'admin_can_contribute_content()',
        'admin_has_permission(''content.delete'')'
      );
    end if;
    if position(owner_line in definition) > 0 then
      definition := replace(definition, owner_line || E'\n', '');
      definition := replace(definition, owner_line, '');
    end if;
    definition := replace(
      definition,
      'if not found or v_batch.created_by <> v_uid then',
      'if not found then'
    );
    definition := replace(
      definition,
      'if not found or v_batch.created_by is distinct from v_uid then',
      'if not found then'
    );
    if position(owner_distinct_line in definition) > 0 then
      definition := replace(definition, owner_distinct_line || E'\n', '');
    end if;
    definition := replace(definition, ' and b.created_by = auth.uid() and b.status', ' and b.status');
    execute definition;
  end loop;
end;
$retarget_destructive$;

-- Explicit body: 156's not_owner branch must not depend on whitespace-sensitive replace.
create or replace function public.admin_cleanup_import_shells(
  p_batch_ids uuid[],
  p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  outcome text;
  reason text;
  results jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for batch_id in
    select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    if p_confirm then
      select * into b from public.import_batches where id = batch_id for update;
    else
      select * into b from public.import_batches where id = batch_id;
    end if;

    outcome := 'protected';
    reason := 'unknown';

    if b.id is null then
      reason := 'unknown';
    elsif b.status is distinct from 'abandoned' then
      reason := 'not_abandoned';
    elsif b.exam_paper_id is not null then
      reason := 'has_paper';
    elsif b.import_group_id is not null then
      reason := 'has_paper';
    elsif b.storage_path is not null then
      reason := 'has_storage';
    elsif b.answer_key is not null or b.answer_match_summary is not null then
      reason := 'has_answers';
    elsif exists (select 1 from public.import_batch_items i where i.batch_id = b.id) then
      reason := 'has_items';
    elsif exists (select 1 from public.import_batch_sections s where s.batch_id = b.id) then
      reason := 'has_sections';
    elsif b.extracted_at is not null or b.completed_at is not null then
      reason := 'has_items';
    else
      outcome := 'eligible';
      reason := null;
      if p_confirm then
        perform public.admin_write_audit(
          auth.uid(),
          'import_delete_abandoned',
          'import_batches',
          b.id,
          jsonb_build_object(
            'filename', b.source_filename,
            'sha256', b.source_sha256,
            'emptyShell', true,
            'uploaderId', b.created_by
          )
        );
        delete from public.import_batches where id = b.id;
        outcome := 'deleted';
      end if;
    end if;

    results := results || jsonb_build_array(
      case
        when reason is null then jsonb_build_object('id', batch_id, 'outcome', outcome)
        else jsonb_build_object('id', batch_id, 'outcome', outcome, 'reason', reason)
      end
    );
  end loop;

  return results;
end;
$$;

revoke all on function public.admin_cleanup_import_shells(uuid[], boolean) from public, anon;
grant execute on function public.admin_cleanup_import_shells(uuid[], boolean) to authenticated;

comment on function public.admin_cleanup_import_shells(uuid[], boolean) is
  'Deletes empty abandoned import shells. Requires content.delete. Uploader is recorded in audit; ownership is not required.';

create table if not exists public.import_storage_cleanup (
  id uuid primary key default gen_random_uuid(),
  object_path text not null unique,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text,
  created_by uuid references auth.users (id) on delete set null
);

comment on table public.import_storage_cleanup is
  'Durable queue of import source paths awaiting storage deletion after successful DB draft reset.';

alter table public.import_storage_cleanup enable row level security;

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
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  delete from public.import_storage_cleanup
  where object_path = any (coalesce(p_paths, '{}'::text[]));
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
  update public.import_storage_cleanup
  set attempts = attempts + 1,
      last_error = nullif(left(btrim(coalesce(p_error, '')), 2000), '')
  where object_path = p_path;
  if not found then
    raise exception 'IMPORT_STORAGE_CLEANUP_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.admin_enqueue_import_storage_cleanup(text[]) from public, anon;
revoke all on function public.admin_list_import_storage_cleanup(integer) from public, anon;
revoke all on function public.admin_clear_import_storage_cleanup(text[]) from public, anon;
revoke all on function public.admin_fail_import_storage_cleanup(text, text) from public, anon;
grant execute on function public.admin_enqueue_import_storage_cleanup(text[]) to authenticated;
grant execute on function public.admin_list_import_storage_cleanup(integer) to authenticated;
grant execute on function public.admin_clear_import_storage_cleanup(text[]) to authenticated;
grant execute on function public.admin_fail_import_storage_cleanup(text, text) to authenticated;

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

  select status into v_status from public.questions where id = p_question_id;
  if not found then
    return 'missing';
  end if;
  if v_status <> 'draft' then
    return 'not_draft';
  end if;
  if exists (select 1 from public.attempt_questions where question_id = p_question_id) then
    return 'used_in_attempt';
  end if;
  if exists (select 1 from public.exam_questions where question_id = p_question_id) then
    return 'exam_linked';
  end if;
  if exists (
    select 1 from public.exam_paper_questions
    where question_id = p_question_id
      and paper_id is distinct from p_doomed_paper_id
  ) then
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
  v_counts jsonb;
  v_memberships integer := 0;
  v_uploads integer := 0;
  v_question_status public.question_status;
  v_expected jsonb;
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
  else
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if v_context_paper_id is not null and v_paper.id is null then
    select * into v_paper from public.exam_papers where id = v_context_paper_id;
  end if;

  if v_mode = 'paper' and v_paper.id is not null then
    if v_paper.status = 'archived' then
      v_block := 'not_draft_paper';
    elsif v_paper.status = 'published' then
      v_block := 'withdraw_first';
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
    elsif public.draft_reset_paper_hard_referenced(v_paper.id, v_doomed) then
      v_block := 'referenced';
    end if;
  end if;

  if v_paper.id is not null then
    select s.name into v_subject_name from public.subjects s where s.id = v_paper.subject_id;
  end if;

  for v_batch in
    select * from public.import_batches where id = any (v_doomed) order by id
  loop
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
    if v_batch.storage_path is not null then
      v_uploads := v_uploads + 1;
    end if;
  end loop;

  for v_row in
    select i.*, public.import_item_paper_id(i.batch_id, i.section_id) as item_paper_id
    from public.import_batch_items i
    where i.batch_id = any (v_doomed)
    order by i.batch_id, i.sequence
  loop
    v_linked := coalesce(v_row.duplicate_decision = 'link_existing', false)
      or (v_row.saved_question_id is null and v_row.linked_question_id is not null);
    v_qid := case
      when v_linked then coalesce(v_row.linked_question_id, v_row.saved_question_id)
      else v_row.saved_question_id
    end;
    v_item_paper_id := coalesce(
      v_row.item_paper_id,
      case when v_mode = 'paper' then v_context_paper_id else v_context_paper_id end
    );
    v_reason := public.draft_reset_question_keep_reason(
      v_qid, v_doomed, v_item_paper_id, v_linked and v_qid is not null
    );

    if v_qid is not null then
      if v_reason is null and v_row.saved_question_id is not null and not v_linked then
        v_questions_delete := v_questions_delete || jsonb_build_array(jsonb_build_object(
          'questionId', v_row.saved_question_id,
          'itemId', v_row.id,
          'batchId', v_row.batch_id,
          'sourceNumber', v_row.source_number
        ));
        select q.status
          into v_question_status
        from public.questions q
        where q.id = v_row.saved_question_id;
        if found and v_question_status = 'published' and v_block is distinct from 'referenced' then
          v_block := 'withdraw_first';
          v_live := coalesce(v_live, '{}'::jsonb);
          v_live := jsonb_set(
            v_live,
            '{questions}',
            coalesce(v_live -> 'questions', '[]'::jsonb) ||
              jsonb_build_array(jsonb_build_object(
                'id', v_row.saved_question_id,
                'status', v_question_status,
                'sourceNumber', v_row.source_number
              ))
          );
        end if;
      elsif v_qid is not null then
        v_questions_keep := v_questions_keep || jsonb_build_array(jsonb_build_object(
          'questionId', v_qid,
          'itemId', v_row.id,
          'batchId', v_row.batch_id,
          'reason', coalesce(v_reason, 'not_saved_here'),
          'sourceNumber', v_row.source_number
        ));
      end if;
    end if;
  end loop;

  if v_mode = 'paper' and v_context_paper_id is not null then
    select count(*)::integer
      into v_memberships
    from public.exam_paper_questions epq
    where epq.paper_id = v_context_paper_id;
  elsif v_context_paper_id is not null then
    select count(distinct epq.question_id)::integer
      into v_memberships
    from public.exam_paper_questions epq
    join public.import_batch_items i
      on i.saved_question_id = epq.question_id
     and i.batch_id = any (v_doomed)
    where epq.paper_id = v_context_paper_id;
  end if;

  v_counts := jsonb_build_object(
    'uploads', v_uploads,
    'imports', coalesce(cardinality(v_doomed), 0),
    'memberships', coalesce(v_memberships, 0),
    'questionsToDelete', jsonb_array_length(v_questions_delete),
    'questionsToKeep', jsonb_array_length(v_questions_keep)
  );

  v_expected := jsonb_build_object(
    'mode', v_mode,
    'batchIds', to_jsonb(coalesce(array(select unnest(v_doomed) order by 1), '{}'::uuid[])),
    'paperId', v_context_paper_id,
    'deletePaper', v_mode = 'paper',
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
  v_qid uuid;
  v_row record;
  v_deleted_questions uuid[] := '{}';
  v_deleted_batches uuid[] := '{}';
  v_deleted_paper uuid;
  v_counts jsonb;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_mode = 'import' and p_batch_id is not null then
    if not exists (select 1 from public.import_batches where id = p_batch_id) then
      return jsonb_build_object('ok', true, 'alreadyDeleted', true);
    end if;
  end if;

  v_preview := public.draft_reset_preview_payload(p_mode, p_batch_id, p_paper_id);
  v_block := v_preview ->> 'block';
  if v_block = 'not_found' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_block is not null then
    return jsonb_build_object('ok', false, 'error', v_block);
  end if;
  if coalesce(p_expected, '{}'::jsonb) is distinct from (v_preview -> 'expected') then
    return jsonb_build_object('ok', false, 'error', 'stale_preview');
  end if;

  select coalesce(array_agg(batch_id::uuid order by 1), '{}'::uuid[])
    into v_doomed
  from jsonb_array_elements_text(
    coalesce(v_preview -> 'expected' -> 'batchIds', '[]'::jsonb)
  ) as t(batch_id);
  v_paper_id := nullif(v_preview #>> '{expected,paperId}', '')::uuid;
  v_delete_paper := coalesce((v_preview -> 'expected' ->> 'deletePaper')::boolean, false);

  select coalesce(array_agg((e ->> 'questionId')::uuid order by 1), '{}'::uuid[])
    into v_deleted_questions
  from jsonb_array_elements(coalesce(v_preview -> 'questionsToDelete', '[]'::jsonb)) e;

  if coalesce(cardinality(v_doomed), 0) > 0 then
    perform 1
    from public.import_batches b
    where b.id = any (v_doomed)
    for update;
  end if;
  if v_paper_id is not null then
    perform 1
    from public.exam_papers p
    where p.id = v_paper_id
    for update;
  end if;

  for v_row in
    select b.id, b.storage_path
    from public.import_batches b
    where b.id = any (v_doomed)
    order by b.id
  loop
    if v_row.storage_path is not null then
      v_storage := v_storage || v_row.storage_path;
    end if;
    v_storage := v_storage || (v_row.id::text || '/');
    v_deleted_batches := v_deleted_batches || v_row.id;
  end loop;

  perform set_config('eps.import_item_internal', '1', true);
  if to_regprocedure('public.theory_import_open_write()') is not null then
    perform public.theory_import_open_write();
  end if;

  if v_delete_paper and v_paper_id is not null then
    delete from public.exam_paper_questions where paper_id = v_paper_id;
  elsif v_paper_id is not null and coalesce(cardinality(v_deleted_questions), 0) > 0 then
    delete from public.exam_paper_questions epq
    where epq.paper_id = v_paper_id
      and epq.question_id = any (v_deleted_questions);
  end if;

  foreach v_qid in array v_deleted_questions loop
    perform 1 from public.questions q where q.id = v_qid for update;
    delete from public.questions where id = v_qid and status = 'draft';
  end loop;

  delete from public.import_batches where id = any (v_doomed);

  if v_delete_paper and v_paper_id is not null then
    delete from public.exam_papers where id = v_paper_id and status = 'draft'
    returning id into v_deleted_paper;
  end if;

  v_paths := v_storage;
  perform public.admin_enqueue_import_storage_cleanup(v_paths);

  v_counts := v_preview -> 'counts';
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