-- 058 Curriculum PDFs in private storage. Requires 057. Does not edit 053–057.
--
-- A small original still lives in original_bytes. A curriculum PDF larger than
-- that cap is stored as a private object. The database row records its checksum,
-- size and page count. An admin then extracts one contiguous page range. The
-- extracted pages keep their PDF page positions. Approved text is not replaced.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'tutor-curriculum-originals',
  'tutor-curriculum-originals',
  false,
  10000000,
  array['application/pdf']::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- No policy is created on storage.objects for this bucket.
-- Existing policies that name another bucket do not grant access here.
-- Object cleanup uses the Storage API. This migration does not delete storage.objects.

create table public.tutor_curriculum_files (
  id uuid primary key,
  created_by uuid not null references public.profiles (id),
  filename text not null check (char_length(btrim(filename)) between 1 and 180),
  byte_size integer check (byte_size between 1500001 and 10000000),
  page_count integer check (page_count between 1 and 400),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$'),
  storage_path text not null,
  status text not null default 'pending' check (status in ('pending', 'ready')),
  created_at timestamptz not null default now(),
  constraint tutor_curriculum_files_path_check check (storage_path = id::text || '/original.pdf'),
  constraint tutor_curriculum_files_ready_check check (
    status = 'pending'
    or (
      byte_size is not null
      and page_count is not null
      and content_sha256 is not null
    )
  )
);

comment on table public.tutor_curriculum_files is
  'Private storage object for one complete curriculum PDF. Bytes are not in this row.';

revoke all on table public.tutor_curriculum_files from public, anon, authenticated, service_role;

alter table public.tutor_curriculum_files enable row level security;

create or replace function public.tutor_curriculum_files_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'DELETE' then
    if old.status is distinct from 'pending' then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'ready' then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE'
     and (
       new.id is distinct from old.id
       or new.created_by is distinct from old.created_by
       or new.filename is distinct from old.filename
       or new.storage_path is distinct from old.storage_path
       or new.created_at is distinct from old.created_at
       or new.byte_size is distinct from old.byte_size
     ) then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$fn$;

create trigger tutor_curriculum_files_guard
  before update or delete on public.tutor_curriculum_files
  for each row execute function public.tutor_curriculum_files_guard();

revoke all on function public.tutor_curriculum_files_guard() from public, anon, authenticated, service_role;

alter table public.tutor_knowledge_originals
  add column curriculum_file_id uuid references public.tutor_curriculum_files (id),
  add column range_start integer,
  add column range_end integer;

alter table public.tutor_knowledge_originals
  alter column original_bytes drop not null;

alter table public.tutor_knowledge_originals
  drop constraint tutor_knowledge_originals_bytes_match;

alter table public.tutor_knowledge_originals
  add constraint tutor_knowledge_originals_bytes_match
  check (
    (original_bytes is not null and pg_catalog.octet_length(original_bytes) = byte_size and curriculum_file_id is null)
    or (
      original_bytes is null
      and curriculum_file_id is not null
      and range_start is not null
      and range_end is not null
    )
  );

alter table public.tutor_knowledge_originals
  add constraint tutor_knowledge_originals_range_check
  check (
    (range_start is null and range_end is null and curriculum_file_id is null)
    or (
      range_start between 1 and 400
      and range_end between range_start and 400
      and range_end - range_start + 1 between 1 and 40
      and curriculum_file_id is not null
    )
  );

create unique index tutor_knowledge_originals_curriculum_range_key
  on public.tutor_knowledge_originals (curriculum_file_id, range_start, range_end)
  where curriculum_file_id is not null;

create or replace function public.tutor_knowledge_originals_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('eps.tutor_original_delete', true) is distinct from '1' then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.original_bytes is distinct from old.original_bytes
       or new.content_sha256 is distinct from old.content_sha256
       or new.filename is distinct from old.filename
       or new.byte_size is distinct from old.byte_size
       or new.mime_type is distinct from old.mime_type
       or new.extraction_text is distinct from old.extraction_text
       or new.extraction_notes is distinct from old.extraction_notes
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.id is distinct from old.id
       or new.curriculum_file_id is distinct from old.curriculum_file_id
       or new.range_start is distinct from old.range_start
       or new.range_end is distinct from old.range_end then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    if old.source_id is not null and new.source_id is distinct from old.source_id then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    if new.mime_type = 'application/pdf'
       and old.source_id is null
       and new.source_id is not null
       and not exists (
         select 1
         from public.tutor_knowledge_workspaces
         where original_id = old.id
           and extraction_reviewed
       ) then
      raise exception 'TUTOR_REVIEW' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$fn$;

create or replace function public.tutor_curriculum_seal_matches(p_message text, p_seal text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_secret text;
  v_expected text;
begin
  select secret into v_secret
  from public.tutor_pdf_extraction_seal
  where id is true;
  if v_secret is null then
    raise exception 'TUTOR_UNAVAILABLE' using errcode = 'P0001';
  end if;
  v_expected := encode(extensions.hmac(p_message, v_secret, 'sha256'), 'hex');
  if pg_catalog.char_length(coalesce(p_seal, '')) <> 64
     or v_expected is distinct from pg_catalog.lower(pg_catalog.btrim(p_seal)) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
end;
$fn$;

revoke all on function public.tutor_curriculum_seal_matches(text, text) from public, anon, authenticated, service_role;

create or replace function public.admin_reserve_tutor_curriculum_file(
  p_filename text,
  p_byte_size integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_name text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_filename, '')), '^.*[/\\]', '');
  v_id uuid := pg_catalog.gen_random_uuid();
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 180 or v_name !~* '\.pdf$'
     or p_byte_size is null or p_byte_size < 1500001 or p_byte_size > 10000000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_curriculum_files (id, created_by, filename, byte_size, storage_path, status)
  values (v_id, v_actor, v_name, p_byte_size, v_id::text || '/original.pdf', 'pending');
  return pg_catalog.jsonb_build_object(
    'fileId', v_id,
    'storagePath', v_id::text || '/original.pdf',
    'filename', v_name,
    'byteSize', p_byte_size
  );
end;
$fn$;

create or replace function public.admin_abort_tutor_curriculum_file(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found or v_file.created_by is distinct from v_actor or v_file.status is distinct from 'pending' then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.tutor_curriculum_files where id = p_file_id;
  return pg_catalog.jsonb_build_object('fileId', p_file_id, 'status', 'aborted');
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_commit_tutor_curriculum_file(
  p_file_id uuid,
  p_sha text,
  p_page_count integer,
  p_byte_size integer,
  p_seal text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found or v_file.created_by is distinct from v_actor then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  if v_file.status = 'ready' then
    if v_file.content_sha256 is distinct from pg_catalog.lower(pg_catalog.btrim(coalesce(p_sha, '')))
       or v_file.page_count is distinct from p_page_count then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object(
      'fileId', v_file.id,
      'filename', v_file.filename,
      'byteSize', v_file.byte_size,
      'pageCount', v_file.page_count,
      'contentSha256', v_file.content_sha256,
      'status', 'ready'
    );
  end if;
  if p_page_count is null or p_page_count < 1 or p_page_count > 400
     or p_byte_size is distinct from v_file.byte_size
     or pg_catalog.lower(pg_catalog.btrim(coalesce(p_sha, ''))) !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  perform public.tutor_curriculum_seal_matches(
    'curriculum' || E'\n' || pg_catalog.lower(pg_catalog.btrim(p_sha)) || E'\n' || v_file.byte_size::text || E'\n' || p_page_count::text || E'\n' || v_file.storage_path,
    p_seal
  );
  update public.tutor_curriculum_files
  set content_sha256 = pg_catalog.lower(pg_catalog.btrim(p_sha)),
      page_count = p_page_count,
      status = 'ready'
  where id = p_file_id;
  perform public.admin_write_audit(
    v_actor,
    'store_tutor_curriculum_file',
    'tutor_curriculum_file',
    p_file_id,
    pg_catalog.jsonb_build_object(
      'filename', v_file.filename,
      'byteSize', v_file.byte_size,
      'pageCount', p_page_count,
      'contentSha256', pg_catalog.lower(pg_catalog.btrim(p_sha))
    )
  );
  return pg_catalog.jsonb_build_object(
    'fileId', p_file_id,
    'filename', v_file.filename,
    'byteSize', v_file.byte_size,
    'pageCount', p_page_count,
    'contentSha256', pg_catalog.lower(pg_catalog.btrim(p_sha)),
    'status', 'ready'
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_read_tutor_curriculum_file(p_file_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_file from public.tutor_curriculum_files where id = p_file_id;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  return pg_catalog.jsonb_build_object(
    'fileId', v_file.id,
    'filename', v_file.filename,
    'byteSize', v_file.byte_size,
    'pageCount', v_file.page_count,
    'contentSha256', v_file.content_sha256,
    'createdBy', v_file.created_by
  );
end;
$fn$;

create or replace function public.admin_stage_tutor_curriculum_range(
  p_file_id uuid,
  p_page_start integer,
  p_page_end integer,
  p_extraction_text text,
  p_extraction_notes text[],
  p_seal text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
  v_existing public.tutor_knowledge_originals%rowtype;
  v_text text := pg_catalog.btrim(coalesce(p_extraction_text, ''));
  v_notes text[] := coalesce(p_extraction_notes, '{}'::text[]);
  v_id uuid;
  v_bytes integer;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_page_start is null or p_page_end is null or p_page_start < 1 or p_page_end < p_page_start
     or p_page_end > v_file.page_count or p_page_end - p_page_start + 1 > 40
     or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 320000
     or cardinality(v_notes) > 40
     or exists (
       select 1 from pg_catalog.unnest(v_notes) note
       where note !~ '^(layout|empty:[1-9][0-9]{0,3})$'
     ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  perform public.tutor_curriculum_seal_matches(
    'range' || E'\n' || v_file.content_sha256 || E'\n' || p_page_start::text || E'\n' || p_page_end::text || E'\n' || v_text || E'\n' || coalesce(pg_catalog.array_to_string(v_notes, E'\n'), ''),
    p_seal
  );
  select * into v_existing
  from public.tutor_knowledge_originals
  where curriculum_file_id = p_file_id
    and pg_catalog.int4range(range_start, range_end, '[]') && pg_catalog.int4range(p_page_start, p_page_end, '[]')
  order by range_start
  limit 1
  for update;
  if found then
    if v_existing.range_start = p_page_start and v_existing.range_end = p_page_end then
      return pg_catalog.jsonb_build_object(
        'originalId', v_existing.id,
        'filename', v_existing.filename,
        'pageStart', v_existing.range_start,
        'pageEnd', v_existing.range_end,
        'retry', true
      );
    end if;
    raise exception 'TUTOR_DUPLICATE' using errcode = 'P0001';
  end if;
  v_bytes := pg_catalog.octet_length(pg_catalog.convert_to(v_text, 'UTF8'));
  if v_bytes < 1 or v_bytes > 1500000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  insert into public.tutor_knowledge_originals (
    created_by, filename, mime_type, byte_size, content_sha256, original_bytes,
    extraction_text, extraction_notes, curriculum_file_id, range_start, range_end
  ) values (
    v_actor, v_file.filename, 'application/pdf', v_bytes, v_file.content_sha256, null,
    v_text, v_notes, p_file_id, p_page_start, p_page_end
  )
  returning id into v_id;
  perform public.admin_write_audit(
    v_actor,
    'stage_tutor_curriculum_range',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'fileId', p_file_id,
      'filename', v_file.filename,
      'pageStart', p_page_start,
      'pageEnd', p_page_end,
      'contentSha256', v_file.content_sha256,
      'noteCount', cardinality(v_notes)
    )
  );
  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_file.filename,
    'pageStart', p_page_start,
    'pageEnd', p_page_end,
    'retry', false
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_read_tutor_curriculum_upload_state(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'absent');
  end if;
  if v_file.created_by is distinct from v_actor then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object('status', v_file.status);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_reserve_tutor_curriculum_file(text, integer) from public, anon, service_role;
revoke all on function public.admin_abort_tutor_curriculum_file(uuid) from public, anon, service_role;
revoke all on function public.admin_commit_tutor_curriculum_file(uuid, text, integer, integer, text) from public, anon, service_role;
revoke all on function public.admin_read_tutor_curriculum_file(uuid) from public, anon, service_role;
revoke all on function public.admin_stage_tutor_curriculum_range(uuid, integer, integer, text, text[], text) from public, anon, service_role;
revoke all on function public.admin_read_tutor_curriculum_upload_state(uuid) from public, anon, service_role;
grant execute on function public.admin_reserve_tutor_curriculum_file(text, integer) to authenticated;
grant execute on function public.admin_abort_tutor_curriculum_file(uuid) to authenticated;
grant execute on function public.admin_commit_tutor_curriculum_file(uuid, text, integer, integer, text) to authenticated;
grant execute on function public.admin_read_tutor_curriculum_file(uuid) to authenticated;
grant execute on function public.admin_stage_tutor_curriculum_range(uuid, integer, integer, text, text[], text) to authenticated;
grant execute on function public.admin_read_tutor_curriculum_upload_state(uuid) to authenticated;
