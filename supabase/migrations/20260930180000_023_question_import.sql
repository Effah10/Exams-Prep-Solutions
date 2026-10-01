-- 023: Question import staging (Import Centre). Local review only until explicitly applied live.
-- Requires 018–022. Does not modify exam paper or question publication rules.

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Staging tables
-- ---------------------------------------------------------------------------

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete restrict,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'extracted', 'failed', 'in_review', 'completed', 'abandoned')),
  source_filename text not null check (char_length(trim(source_filename)) > 0),
  source_bytes integer not null check (source_bytes > 0 and source_bytes <= 10485760),
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  storage_path text,
  extractor_version text not null default 'docx-1',
  format text,
  rejection_code text,
  rejection_message text,
  paper_suggestions jsonb not null default '[]'::jsonb,
  exam_paper_id uuid references public.exam_papers (id) on delete set null,
  summary jsonb not null default '{}'::jsonb,
  source_delete_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  extracted_at timestamptz,
  completed_at timestamptz
);

create unique index import_batches_resume_sha_idx
  on public.import_batches (created_by, source_sha256)
  where status not in ('abandoned');

create index import_batches_created_by_idx on public.import_batches (created_by, created_at desc);
create index import_batches_paper_idx on public.import_batches (exam_paper_id) where exam_paper_id is not null;

create table public.import_batch_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches (id) on delete cascade,
  sequence integer not null check (sequence > 0),
  source_number integer check (source_number is null or source_number between 1 and 500),
  extracted jsonb not null,
  working jsonb not null,
  answer_candidate jsonb,
  answer_confirmed boolean not null default false,
  answer_confirmed_by uuid references public.profiles (id) on delete set null,
  answer_confirmed_at timestamptz,
  warnings jsonb not null default '[]'::jsonb,
  resolved_warnings jsonb not null default '[]'::jsonb,
  review_state text not null default 'pending'
    check (review_state in ('pending', 'approved', 'excluded', 'saved')),
  duplicate_matches jsonb not null default '[]'::jsonb,
  duplicate_decision text check (duplicate_decision is null or duplicate_decision in ('new', 'link_existing')),
  linked_question_id uuid references public.questions (id) on delete set null,
  saved_question_id uuid references public.questions (id) on delete set null,
  review_history jsonb not null default '[]'::jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (batch_id, sequence)
);

create index import_batch_items_batch_idx on public.import_batch_items (batch_id, sequence);
create index import_batch_items_saved_idx on public.import_batch_items (saved_question_id) where saved_question_id is not null;

-- ---------------------------------------------------------------------------
-- Private import bucket (service role only; no authenticated storage policies)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'question-imports',
  'question-imports',
  false,
  10485760,
  array[
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream'
  ]::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- RLS: admins with content.edit only; students and anon have no access
-- ---------------------------------------------------------------------------

alter table public.import_batches enable row level security;
alter table public.import_batch_items enable row level security;

revoke all on table public.import_batches from public, anon;
revoke all on table public.import_batch_items from public, anon;
grant select, insert, update on table public.import_batches to authenticated;
grant select on table public.import_batch_items to authenticated;

create policy import_batches_select on public.import_batches
  for select to authenticated
  using (public.admin_has_permission('content.edit') and created_by = auth.uid());

create policy import_batches_insert on public.import_batches
  for insert to authenticated
  with check (public.admin_has_permission('content.edit') and created_by = auth.uid());

create policy import_batches_update on public.import_batches
  for update to authenticated
  using (public.admin_has_permission('content.edit') and created_by = auth.uid())
  with check (public.admin_has_permission('content.edit') and created_by = auth.uid());

create policy import_batch_items_select on public.import_batch_items
  for select to authenticated
  using (
    public.admin_has_permission('content.edit')
    and exists (
      select 1 from public.import_batches b
      where b.id = batch_id and b.created_by = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- Immutability guards and controlled review writes (RPC-only item writes)
-- ---------------------------------------------------------------------------

create or replace function public.import_normalize_text(p_text text)
returns text
language sql
immutable
as $$
  select trim(regexp_replace(
    regexp_replace(lower(coalesce(p_text, '')), '\*\*|__|\*|_', '', 'g'),
    '[^[:alnum:][:space:]]', ' ', 'g'
  ));
$$;

create or replace function public.import_option_signature(p_options jsonb)
returns text
language sql
immutable
as $$
  select coalesce(string_agg(
    upper(coalesce(opt ->> 'label', '')) || ':' || public.import_normalize_text(opt ->> 'text'),
    '|' order by upper(coalesce(opt ->> 'label', ''))
  ), '')
  from jsonb_array_elements(coalesce(p_options, '[]'::jsonb)) opt;
$$;

create or replace function public.import_confirmation_text(p_text text)
returns text
language sql
immutable
as $$
  select trim(regexp_replace(
    lower(coalesce(p_text, '')),
    '[[:space:]]+', ' ', 'g'
  ));
$$;

create or replace function public.import_working_matches_extracted_candidate(
  p_working jsonb,
  p_extracted jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_candidate text;
  v_ext_opt jsonb;
  v_work_opt jsonb;
  v_label text;
begin
  if coalesce(p_extracted ->> 'reviewStatus', '') <> 'needs_confirmation' then
    return false;
  end if;
  if coalesce(p_extracted -> 'answer' ->> 'status', '') <> 'candidate' then
    return false;
  end if;
  v_candidate := upper(nullif(trim(p_extracted -> 'answer' ->> 'label'), ''));
  if v_candidate is null then
    return false;
  end if;
  if upper(nullif(trim(p_working ->> 'correctOptionLabel'), '')) is distinct from v_candidate then
    return false;
  end if;
  if public.import_confirmation_text(p_working ->> 'questionText')
     is distinct from public.import_confirmation_text(p_extracted ->> 'questionText') then
    return false;
  end if;
  if jsonb_array_length(coalesce(p_extracted -> 'options', '[]'::jsonb))
     <> jsonb_array_length(coalesce(p_working -> 'options', '[]'::jsonb)) then
    return false;
  end if;

  for v_ext_opt in select * from jsonb_array_elements(coalesce(p_extracted -> 'options', '[]'::jsonb)) loop
    v_label := upper(coalesce(v_ext_opt ->> 'label', ''));
    select w into v_work_opt
    from jsonb_array_elements(coalesce(p_working -> 'options', '[]'::jsonb)) w
    where upper(coalesce(w ->> 'label', '')) = v_label
    limit 1;
    if v_work_opt is null then
      return false;
    end if;
    if public.import_confirmation_text(v_work_opt ->> 'text')
       is distinct from public.import_confirmation_text(v_ext_opt ->> 'text') then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function public.import_batch_has_blocking_warnings(
  p_warnings jsonb,
  p_resolved jsonb
)
returns boolean
language sql
immutable
as $$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where w ->> 'severity' = 'error'
      and not coalesce(p_resolved, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
  );
$$;

create or replace function public.import_batch_items_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('eps.import_item_internal', true) = '1' then
    return new;
  end if;

  raise exception 'IMPORT_ITEM_UPDATE_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger import_batch_items_before_update_trg
  before update on public.import_batch_items
  for each row execute function public.import_batch_items_before_update();

create or replace function public.import_batch_items_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('eps.import_item_internal', true) = '1' then
    return new;
  end if;

  raise exception 'IMPORT_ITEM_INSERT_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger import_batch_items_before_insert_trg
  before insert on public.import_batch_items
  for each row execute function public.import_batch_items_before_insert();

create or replace function public.import_batch_items_before_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('eps.import_item_internal', true) = '1' then
    return old;
  end if;

  raise exception 'IMPORT_ITEM_DELETE_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger import_batch_items_before_delete_trg
  before delete on public.import_batch_items
  for each row execute function public.import_batch_items_before_delete();

create or replace function public.import_batches_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('eps.import_item_internal', true) = '1' then
    return new;
  end if;

  if new.created_by is distinct from old.created_by
     or new.source_sha256 is distinct from old.source_sha256
     or new.source_bytes is distinct from old.source_bytes
     or new.source_filename is distinct from old.source_filename then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;

  if old.storage_path is not null and new.storage_path is distinct from old.storage_path then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  if old.extracted_at is not null and new.extracted_at is distinct from old.extracted_at then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  if old.format is not null and new.format is distinct from old.format then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  if old.extractor_version is not null and new.extractor_version is distinct from old.extractor_version then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  if old.paper_suggestions is distinct from new.paper_suggestions
     and jsonb_array_length(coalesce(old.paper_suggestions, '[]'::jsonb)) > 0 then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  if old.summary <> '{}'::jsonb and new.summary is distinct from old.summary then
    raise exception 'IMPORT_BATCH_FIELD_IMMUTABLE' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger import_batches_before_update_trg
  before update on public.import_batches
  for each row execute function public.import_batches_before_update();

create or replace function public.admin_insert_import_batch_items(
  p_batch_id uuid,
  p_items jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row jsonb;
  v_count integer := 0;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_batch_id is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.import_batches b
    where b.id = p_batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_row in select * from jsonb_array_elements(p_items) loop
    insert into public.import_batch_items (
      batch_id,
      sequence,
      source_number,
      extracted,
      working,
      answer_candidate,
      warnings,
      review_state,
      answer_confirmed,
      resolved_warnings,
      duplicate_matches,
      review_history
    ) values (
      p_batch_id,
      (v_row ->> 'sequence')::integer,
      nullif(v_row ->> 'source_number', '')::integer,
      v_row -> 'extracted',
      v_row -> 'working',
      v_row -> 'answer_candidate',
      coalesce(v_row -> 'warnings', '[]'::jsonb),
      'pending',
      false,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.admin_insert_import_batch_items(uuid, jsonb) from public, anon;
grant execute on function public.admin_insert_import_batch_items(uuid, jsonb) to authenticated;

create or replace function public.admin_reset_import_batch_items(p_batch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owned_batch uuid;
  v_saved_item uuid;
  v_deleted_count integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select id into v_owned_batch
  from public.import_batches
  where id = p_batch_id and created_by = v_uid
  for update;

  if v_owned_batch is null then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select id into v_saved_item
  from public.import_batch_items
  where batch_id = p_batch_id
    and (review_state = 'saved' or saved_question_id is not null)
  order by sequence
  limit 1
  for update;

  if v_saved_item is not null then
    raise exception 'IMPORT_REEXTRACT_SAVED_ITEMS' using errcode = '55000';
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  delete from public.import_batch_items where batch_id = p_batch_id;
  get diagnostics v_deleted_count = row_count;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_reset_items',
    'import_batches',
    p_batch_id,
    jsonb_build_object('deletedItemCount', v_deleted_count)
  );
end;
$$;

revoke all on function public.admin_reset_import_batch_items(uuid) from public, anon;
grant execute on function public.admin_reset_import_batch_items(uuid) to authenticated;

create or replace function public.admin_refresh_import_batch_duplicates(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_subject uuid;
  v_current record;
  v_matches jsonb;
  v_key text;
  v_bank record;
  v_peer record;
  v_count integer := 0;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select p.subject_id
  into v_subject
  from public.import_batches b
  left join public.exam_papers p on p.id = b.exam_paper_id
  where b.id = p_batch_id and b.created_by = v_uid;

  if not found then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_subject is null then
    return 0;
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_current in
    select i.id, i.working, i.duplicate_decision, i.linked_question_id
    from public.import_batch_items i
    where i.batch_id = p_batch_id
    for update
  loop
    v_matches := '[]'::jsonb;
    v_key := v_subject::text || '::'
      || public.import_normalize_text(v_current.working ->> 'questionText') || '::'
      || public.import_option_signature(v_current.working -> 'options');

    for v_bank in
      select q.id,
             q.question_text,
             coalesce(
               jsonb_agg(jsonb_build_object('label', o.option_label, 'text', o.option_text)
                 order by o.display_order) filter (where o.id is not null),
               '[]'::jsonb
             ) as options
      from public.questions q
      left join public.question_options o on o.question_id = q.id
      where q.subject_id = v_subject and q.question_type = 'objective'
      group by q.id, q.question_text
    loop
      if v_subject::text || '::'
         || public.import_normalize_text(v_bank.question_text) || '::'
         || public.import_option_signature(v_bank.options) = v_key then
        v_matches := v_matches || jsonb_build_array(jsonb_build_object(
          'targetType', 'bank_question',
          'questionId', v_bank.id,
          'preview', left(public.import_normalize_text(v_bank.question_text), 120),
          'kind', 'exact'
        ));
      end if;
    end loop;

    for v_peer in
      select i2.id, i2.working
      from public.import_batch_items i2
      where i2.batch_id = p_batch_id and i2.id <> v_current.id
    loop
      if v_subject::text || '::'
         || public.import_normalize_text(v_peer.working ->> 'questionText') || '::'
         || public.import_option_signature(v_peer.working -> 'options') = v_key then
        v_matches := v_matches || jsonb_build_array(jsonb_build_object(
          'targetType', 'import_item',
          'itemId', v_peer.id,
          'preview', left(v_peer.working ->> 'questionText', 120),
          'kind', 'batch_exact'
        ));
      end if;
    end loop;

    update public.import_batch_items
    set
      duplicate_matches = v_matches,
      duplicate_decision = case
        when jsonb_array_length(v_matches) = 0 then null
        when v_current.duplicate_decision = 'link_existing'
          and v_current.linked_question_id is not null
          and exists (
            select 1 from jsonb_array_elements(v_matches) m
            where m ->> 'targetType' = 'bank_question'
              and m ->> 'questionId' = v_current.linked_question_id::text
          ) then v_current.duplicate_decision
        when v_current.duplicate_decision = 'new' and jsonb_array_length(v_matches) > 0 then v_current.duplicate_decision
        else null
      end,
      linked_question_id = case
        when jsonb_array_length(v_matches) = 0 then null
        when v_current.duplicate_decision = 'link_existing'
          and v_current.linked_question_id is not null
          and exists (
            select 1 from jsonb_array_elements(v_matches) m
            where m ->> 'targetType' = 'bank_question'
              and m ->> 'questionId' = v_current.linked_question_id::text
          ) then v_current.linked_question_id
        else null
      end,
      updated_at = now()
    where id = v_current.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.admin_refresh_import_batch_duplicates(uuid) from public, anon;
grant execute on function public.admin_refresh_import_batch_duplicates(uuid) to authenticated;

create or replace function public.admin_update_import_batch_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb,
  p_review_state text,
  p_duplicate_decision text,
  p_linked_question_id uuid,
  p_answer_confirmed boolean,
  p_review_event text default null,
  p_event_ref text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_history jsonb;
  v_next_state text := coalesce(nullif(trim(p_review_state), ''), 'pending');
  v_updated_at timestamptz;
  v_decision text := nullif(trim(p_duplicate_decision), '');
  v_event text := nullif(trim(p_review_event), '');
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_next_state not in ('pending', 'approved', 'excluded') then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_decision is not null and v_decision not in ('new', 'link_existing') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_event is not null and v_event not in (
    'correction', 'answer_confirmed', 'duplicate_decision', 'approved', 'excluded'
  ) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item
  from public.import_batch_items
  where id = p_item_id
  for update;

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
  if v_item.review_state = 'excluded' and v_next_state <> 'excluded' then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = '40001';
  end if;

  if v_decision = 'link_existing' then
    if p_linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from jsonb_array_elements(coalesce(v_item.duplicate_matches, '[]'::jsonb)) m
      where m ->> 'targetType' = 'bank_question'
        and m ->> 'questionId' = p_linked_question_id::text
    ) then
      raise exception 'IMPORT_LINK_TARGET_INVALID' using errcode = '23514';
    end if;
  end if;

  v_history := coalesce(v_item.review_history, '[]'::jsonb);
  if v_event is not null then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', v_event,
      'note', nullif(trim(p_event_ref), '')
    ));
  elsif p_working is distinct from v_item.working then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'correction'
    ));
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    working = p_working,
    review_state = v_next_state,
    duplicate_decision = v_decision,
    linked_question_id = p_linked_question_id,
    answer_confirmed = coalesce(p_answer_confirmed, false),
    answer_confirmed_by = case when coalesce(p_answer_confirmed, false) then v_uid else null end,
    answer_confirmed_at = case when coalesce(p_answer_confirmed, false) then now() else null end,
    review_history = v_history,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  return v_updated_at;
end;
$$;

revoke all on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
) from public, anon;
grant execute on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
) to authenticated;

create or replace function public.admin_resolve_import_item_warning(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_warning_code text,
  p_resolution_note text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text := nullif(trim(p_warning_code), '');
  v_updated_at timestamptz;
  v_found boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or v_code is null then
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
    raise exception 'IMPORT_CONFLICT' using errcode = '40001';
  end if;

  select exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = v_code and w ->> 'severity' = 'error'
  ) into v_found;

  if not v_found then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  if coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then
    return v_item.updated_at;
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    resolved_warnings = coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code),
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'warning_resolved',
      'note', coalesce(nullif(trim(p_resolution_note), ''), v_code)
    )),
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_resolve_warning',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('warningCode', v_code, 'note', nullif(trim(p_resolution_note), ''))
  );

  return v_updated_at;
end;
$$;

revoke all on function public.admin_resolve_import_item_warning(
  uuid, timestamptz, text, text
) from public, anon;
grant execute on function public.admin_resolve_import_item_warning(
  uuid, timestamptz, text, text
) to authenticated;

create or replace function public.admin_bulk_confirm_import_answers(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
  v_row record;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.import_batches where id = p_batch_id and created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  for v_row in
    select i.*
    from public.import_batch_items i
    where i.batch_id = p_batch_id
      and i.review_state not in ('saved', 'excluded')
      and not i.answer_confirmed
      and jsonb_array_length(coalesce(i.extracted -> 'options', '[]'::jsonb)) >= 2
      and public.import_working_matches_extracted_candidate(i.working, i.extracted)
      and not public.import_batch_has_blocking_warnings(
        coalesce(i.warnings, '[]'::jsonb),
        coalesce(i.resolved_warnings, '[]'::jsonb)
      )
    order by i.sequence
    for update
  loop
    update public.import_batch_items
    set
      answer_confirmed = true,
      answer_confirmed_by = v_uid,
      answer_confirmed_at = now(),
      review_state = 'approved',
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object('at', now(), 'by', v_uid, 'kind', 'bulk_confirm')
      ),
      updated_by = v_uid,
      updated_at = now()
    where id = v_row.id
      and updated_at = v_row.updated_at;

    if found then
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.admin_bulk_confirm_import_answers(uuid) from public, anon;
grant execute on function public.admin_bulk_confirm_import_answers(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Save one reviewed item as a draft (idempotent on item id)
-- ---------------------------------------------------------------------------

create or replace function public.admin_save_import_batch_item(p_item_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_working jsonb;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_correct text;
  v_qid uuid;
  v_payload jsonb;
  v_order integer;
  v_i integer := 0;
  v_on_paper boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.exam_paper_id is null then
    raise exception 'IMPORT_PAPER_REQUIRED' using errcode = '23514';
  end if;

  if v_item.saved_question_id is not null then
    return v_item.saved_question_id;
  end if;

  if v_item.review_state <> 'approved' then
    raise exception 'IMPORT_ITEM_NOT_APPROVED' using errcode = '23514';
  end if;
  if not v_item.answer_confirmed then
    raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514';
  end if;

  if public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings) then
    raise exception 'IMPORT_BLOCKING_WARNINGS' using errcode = '23514';
  end if;

  if jsonb_array_length(coalesce(v_item.duplicate_matches, '[]'::jsonb)) > 0 then
    if v_item.duplicate_decision is null then
      raise exception 'IMPORT_DUPLICATE_DECISION_REQUIRED' using errcode = '23514';
    end if;
    if v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
  end if;

  v_working := v_item.working;

  if v_item.duplicate_decision = 'link_existing' then
    v_qid := coalesce(v_item.linked_question_id, v_item.saved_question_id);
    if v_qid is null then raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514'; end if;
  else
    v_correct := nullif(trim(v_working ->> 'correctOptionLabel'), '');
    if v_correct is null then raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514'; end if;

    for v_opt in select * from jsonb_array_elements(coalesce(v_working -> 'options', '[]'::jsonb)) loop
      v_i := v_i + 1;
      v_options := v_options || jsonb_build_array(jsonb_build_object(
        'option_label', v_opt ->> 'label',
        'option_text', v_opt ->> 'text',
        'is_correct', (upper(v_opt ->> 'label') = upper(v_correct)),
        'display_order', v_i
      ));
    end loop;

    v_payload := jsonb_build_object(
      'subject_id', (select subject_id from public.exam_papers where id = v_batch.exam_paper_id),
      'topic_id', nullif(v_working ->> 'topicId', ''),
      'question_type', 'objective',
      'question_text', trim(v_working ->> 'questionText'),
      'year', (select year from public.exam_papers where id = v_batch.exam_paper_id),
      'source', v_batch.source_filename,
      'difficulty', nullif(v_working ->> 'difficulty', ''),
      'explanation', nullif(trim(v_working ->> 'explanation'), ''),
      'status', 'draft',
      'options', v_options
    );

    v_qid := public.admin_save_question(v_payload);
  end if;

  select exists (
    select 1 from public.exam_paper_questions
    where paper_id = v_batch.exam_paper_id and question_id = v_qid
  ) into v_on_paper;

  if not v_on_paper then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions where paper_id = v_batch.exam_paper_id;

    perform public.admin_save_exam_paper_question(jsonb_build_object(
      'paper_id', v_batch.exam_paper_id,
      'question_id', v_qid,
      'source_number', v_item.source_number,
      'source_label', nullif(trim(v_working ->> 'sourceLabel'), ''),
      'display_order', v_order
    ));
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
  where id = p_item_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_save_item',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'batchId', v_batch.id,
      'sourceNumber', v_item.source_number,
      'questionId', v_qid,
      'linked', v_item.duplicate_decision = 'link_existing'
    )
  );

  return v_qid;
exception
  when unique_violation then
    raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_import_batch_item(uuid) from public, anon;
grant execute on function public.admin_save_import_batch_item(uuid) to authenticated;

comment on table public.import_batches is
  'One uploaded DOCX import. Source files live in private bucket question-imports; retention policy is outstanding.';
comment on table public.import_batch_items is
  'Extracted questions awaiting review. extracted is immutable; working holds reviewer edits.';
