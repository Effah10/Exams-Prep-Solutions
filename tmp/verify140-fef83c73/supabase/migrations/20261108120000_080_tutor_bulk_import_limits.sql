-- 080 Tutor bulk import: larger curriculum PDFs, five resource kinds end-to-end,
-- idempotent whole-file staging, and incomplete-extraction approval gates.
-- Self-contained: no manual function patch is required after apply.
-- Do not apply to hosted in this pass.

-- ---------------------------------------------------------------------------
-- Storage bucket and curriculum size (20 MB)
-- ---------------------------------------------------------------------------

update storage.buckets
set file_size_limit = 20000000,
    public = false,
    allowed_mime_types = array['application/pdf']::text[]
where id = 'tutor-curriculum-originals';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'tutor-curriculum-originals',
  'tutor-curriculum-originals',
  false,
  20000000,
  array['application/pdf']::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.tutor_curriculum_files
  drop constraint if exists tutor_curriculum_files_byte_size_check;

alter table public.tutor_curriculum_files
  add constraint tutor_curriculum_files_byte_size_check
  check (byte_size between 1500001 and 20000000);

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
     or p_byte_size is null or p_byte_size < 1500001 or p_byte_size > 20000000 then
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

-- ---------------------------------------------------------------------------
-- Resource kinds (five). Student teaching answers remain teaching_explanation only
-- in application retrieval. Exercises / answer keys / marking schemes are stored
-- kinds for review and later features; they are not auto-marking rubrics.
-- ---------------------------------------------------------------------------

create or replace function public.tutor_resource_kind_allowed(p_kind text)
returns boolean
language sql
immutable
as $fn$
  select p_kind in (
    'syllabus_objective',
    'teaching_explanation',
    'exercise',
    'answer_key',
    'marking_scheme'
  );
$fn$;

revoke all on function public.tutor_resource_kind_allowed(text) from public, anon, authenticated, service_role;

create or replace function public.tutor_extraction_notes_valid(p_notes text[])
returns boolean
language sql
immutable
as $fn$
  select cardinality(coalesce(p_notes, '{}'::text[])) <= 40
    and not exists (
      select 1
      from pg_catalog.unnest(coalesce(p_notes, '{}'::text[])) note
      where note !~ '^(layout|empty:[1-9][0-9]{0,3}|incomplete:[1-9][0-9]{0,3}-[1-9][0-9]{0,3}|page_count:[1-9][0-9]{0,3}|partial_scope)$'
    );
$fn$;

revoke all on function public.tutor_extraction_notes_valid(text[]) from public, anon, authenticated, service_role;

do $constraints$
declare
  r record;
begin
  for r in
    select rel.relname as table_name, con.conname as constraint_name
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class rel on rel.oid = con.conrelid
    join pg_catalog.pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname in ('tutor_knowledge_sources', 'tutor_knowledge_workspaces', 'tutor_section_embeddings')
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) ilike '%resource_kind%'
  loop
    execute format('alter table public.%I drop constraint %I', r.table_name, r.constraint_name);
  end loop;
end;
$constraints$;

alter table public.tutor_knowledge_sources
  add constraint tutor_knowledge_sources_resource_kind_check
  check (public.tutor_resource_kind_allowed(resource_kind));

alter table public.tutor_knowledge_workspaces
  add constraint tutor_knowledge_workspaces_resource_kind_check
  check (resource_kind is null or public.tutor_resource_kind_allowed(resource_kind));

alter table public.tutor_section_embeddings
  add constraint tutor_section_embeddings_resource_kind_check
  check (public.tutor_resource_kind_allowed(resource_kind));

comment on column public.tutor_knowledge_sources.resource_kind is
  'syllabus_objective, teaching_explanation, exercise, answer_key or marking_scheme. Only teaching_explanation supports student teaching answers. Exercise / answer_key / marking_scheme are not automatic theory marking rubrics.';

alter table public.tutor_knowledge_versions
  add column if not exists accepted_partial_extraction boolean not null default false;

comment on column public.tutor_knowledge_versions.accepted_partial_extraction is
  'True when the admin explicitly accepted a labelled partial extraction scope before approval. Required when the linked original has an incomplete:* extraction note.';

-- Whole-file identical uploads share one original row. Curriculum ranges keep their own rows.
create unique index if not exists tutor_knowledge_originals_whole_file_sha_idx
  on public.tutor_knowledge_originals (content_sha256)
  where curriculum_file_id is null and range_start is null and range_end is null;

-- ---------------------------------------------------------------------------
-- Idempotent whole-file PDF staging (lost-response safe)
-- ---------------------------------------------------------------------------

create or replace function public.admin_stage_tutor_pdf_original(
  p_filename text,
  p_bytes_hex text,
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
  v_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  v_hex text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bytes_hex, '')));
  v_text text := pg_catalog.btrim(coalesce(p_extraction_text, ''));
  v_notes text[] := coalesce(p_extraction_notes, '{}'::text[]);
  v_bytes bytea;
  v_sha text;
  v_id uuid;
  v_existing public.tutor_knowledge_originals%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  v_name := pg_catalog.regexp_replace(v_name, '^.*[/\\]', '');
  if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 180 or v_name !~* '\.pdf$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_hex !~ '^[0-9a-f]+$' or pg_catalog.length(v_hex) % 2 <> 0 or pg_catalog.length(v_hex) > 3000000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 320000
     or not public.tutor_extraction_notes_valid(v_notes) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  begin
    v_bytes := pg_catalog.decode(v_hex, 'hex');
  exception
    when invalid_text_representation then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end;
  if pg_catalog.octet_length(v_bytes) < 1 or pg_catalog.octet_length(v_bytes) > 1500000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.convert_from(pg_catalog.substring(v_bytes, 1, 5), 'UTF8') is distinct from '%PDF-' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_sha := pg_catalog.encode(pg_catalog.sha256(v_bytes), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_sha, 1));
  perform public.tutor_pdf_extraction_matches(v_sha, v_text, v_notes, p_seal);

  select * into v_existing
  from public.tutor_knowledge_originals
  where content_sha256 = v_sha
    and curriculum_file_id is null
    and range_start is null
    and range_end is null
  order by created_at, id
  limit 1
  for update;
  if found then
    if v_existing.extraction_text is distinct from v_text
       or v_existing.extraction_notes is distinct from v_notes
       or v_existing.byte_size is distinct from pg_catalog.octet_length(v_bytes) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object(
      'originalId', v_existing.id,
      'filename', v_existing.filename,
      'mimeType', 'application/pdf',
      'byteSize', v_existing.byte_size,
      'contentSha256', v_existing.content_sha256,
      'sourceId', v_existing.source_id,
      'reused', true
    );
  end if;

  begin
    insert into public.tutor_knowledge_originals (
      created_by, filename, mime_type, byte_size, content_sha256, original_bytes, extraction_text, extraction_notes
    ) values (
      v_actor, v_name, 'application/pdf', pg_catalog.octet_length(v_bytes), v_sha, v_bytes, v_text, v_notes
    )
    returning id into v_id;
  exception
    when unique_violation then
      select * into v_existing
      from public.tutor_knowledge_originals
      where content_sha256 = v_sha
        and curriculum_file_id is null
        and range_start is null
        and range_end is null
      order by created_at, id
      limit 1;
      if not found then
        raise exception 'TUTOR_BUSY' using errcode = 'P0001';
      end if;
      return pg_catalog.jsonb_build_object(
        'originalId', v_existing.id,
        'filename', v_existing.filename,
        'mimeType', 'application/pdf',
        'byteSize', v_existing.byte_size,
        'contentSha256', v_existing.content_sha256,
        'sourceId', v_existing.source_id,
        'reused', true
      );
  end;

  perform public.admin_write_audit(
    v_actor,
    'stage_tutor_knowledge_original',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'filename', v_name,
      'byteSize', pg_catalog.octet_length(v_bytes),
      'contentSha256', v_sha,
      'mimeType', 'application/pdf',
      'noteCount', cardinality(v_notes),
      'reused', false
    )
  );

  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_name,
    'mimeType', 'application/pdf',
    'byteSize', pg_catalog.octet_length(v_bytes),
    'contentSha256', v_sha,
    'sourceId', null,
    'reused', false
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

-- ---------------------------------------------------------------------------
-- Curriculum range notes: allow incomplete / page_count markers
-- ---------------------------------------------------------------------------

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
     or not public.tutor_extraction_notes_valid(v_notes) then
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

-- ---------------------------------------------------------------------------
-- Save workspace / draft with five resource kinds
-- ---------------------------------------------------------------------------

create or replace function public.admin_save_tutor_workspace(
  p_original_id uuid,
  p_document_title text,
  p_subject_id uuid,
  p_resource_kind text,
  p_country_code text,
  p_curriculum_code text,
  p_level_code text,
  p_language_code text,
  p_provenance_label text,
  p_provenance_note text,
  p_source_uri text,
  p_sections jsonb,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_workspace public.tutor_knowledge_workspaces%rowtype;
  v_title text := pg_catalog.btrim(coalesce(p_document_title, ''));
  v_kind text := nullif(pg_catalog.btrim(coalesce(p_resource_kind, '')), '');
  v_country text := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, ''))), '');
  v_curriculum text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, ''))), '');
  v_level text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, ''))), '');
  v_language text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, ''))), '');
  v_provenance text := nullif(pg_catalog.btrim(coalesce(p_provenance_label, '')), '');
  v_note text := nullif(pg_catalog.btrim(coalesce(p_provenance_note, '')), '');
  v_uri text := nullif(pg_catalog.btrim(coalesce(p_source_uri, '')), '');
  v_expected text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_expected_revision, ''))), '');
  v_sections jsonb;
  v_hash text;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200
     or (v_kind is not null and not public.tutor_resource_kind_allowed(v_kind))
     or (v_country is not null and v_country !~ '^[A-Z]{2}$')
     or (v_curriculum is not null and v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$')
     or (v_level is not null and v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$')
     or (v_language is not null and v_language not in ('en', 'fr', 'it'))
     or (v_provenance is not null and pg_catalog.char_length(v_provenance) > 300)
     or (v_note is not null and pg_catalog.char_length(v_note) > 500)
     or (v_uri is not null and (pg_catalog.char_length(v_uri) > 300 or v_uri !~ '^https://\S+$'))
     or (v_expected is not null and v_expected !~ '^[a-f0-9]{64}$')
     or (p_subject_id is not null and not exists (select 1 from public.subjects where id = p_subject_id)) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_sections := public.tutor_workspace_sections(coalesce(p_sections, '[]'::jsonb));
  v_hash := public.tutor_workspace_hash(
    v_title, p_subject_id, v_kind, v_country, v_curriculum, v_level, v_language,
    v_provenance, v_note, v_uri, v_sections, true
  );

  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.source_id is not null then
    raise exception 'TUTOR_LINKED' using errcode = 'P0001';
  end if;

  select * into v_workspace
  from public.tutor_knowledge_workspaces
  where original_id = v_original.id
  for update;
  if found then
    if v_expected is null or v_workspace.content_sha256 is distinct from v_expected then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    update public.tutor_knowledge_workspaces
    set document_title = v_title,
        subject_id = p_subject_id,
        resource_kind = v_kind,
        country_code = v_country,
        curriculum_code = v_curriculum,
        level_code = v_level,
        language_code = v_language,
        provenance_label = v_provenance,
        provenance_note = v_note,
        source_uri = v_uri,
        sections = v_sections,
        extraction_reviewed = true,
        content_sha256 = v_hash,
        updated_at = pg_catalog.now()
    where id = v_workspace.id
    returning * into v_workspace;
  else
    if v_expected is not null then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    insert into public.tutor_knowledge_workspaces (
      original_id, created_by, document_title, subject_id, resource_kind,
      country_code, curriculum_code, level_code, language_code,
      provenance_label, provenance_note, source_uri, sections, extraction_reviewed, content_sha256
    ) values (
      v_original.id, v_actor, v_title, p_subject_id, v_kind,
      v_country, v_curriculum, v_level, v_language,
      v_provenance, v_note, v_uri, v_sections, true, v_hash
    )
    returning * into v_workspace;
  end if;

  perform public.admin_write_audit(
    v_actor,
    'save_tutor_workspace',
    'tutor_knowledge_workspace',
    v_workspace.id,
    pg_catalog.jsonb_build_object(
      'originalId', v_original.id,
      'documentTitle', v_title,
      'contentSha256', v_hash,
      'outcome', 'saved'
    )
  );

  return pg_catalog.jsonb_build_object(
    'workspaceId', v_workspace.id,
    'contentSha256', v_hash,
    'stored', 'workspace'
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_save_tutor_knowledge_draft(
  p_source_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_document_title text,
  p_resource_kind text,
  p_provenance_label text,
  p_provenance_note text,
  p_source_uri text,
  p_sections jsonb,
  p_expected_revision text,
  p_accepted_partial_extraction boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_country text := pg_catalog.upper(btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(btrim(coalesce(p_language_code, '')));
  v_title text := btrim(coalesce(p_document_title, ''));
  v_kind text := btrim(coalesce(p_resource_kind, ''));
  v_provenance text := btrim(coalesce(p_provenance_label, ''));
  v_note text := nullif(btrim(coalesce(p_provenance_note, '')), '');
  v_uri text := nullif(btrim(coalesce(p_source_uri, '')), '');
  v_expected text := case
    when p_expected_revision is null then null
    else pg_catalog.lower(btrim(p_expected_revision))
  end;
  v_clean jsonb;
  v_hash text;
  v_source public.tutor_knowledge_sources%rowtype;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_number integer;
  v_section jsonb;
  v_row record;
  v_partial boolean := coalesce(p_accepted_partial_extraction, false);
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');

  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or pg_catalog.char_length(v_title) < 1
     or pg_catalog.char_length(v_title) > 200
     or not public.tutor_resource_kind_allowed(v_kind)
     or pg_catalog.char_length(v_provenance) < 2
     or pg_catalog.char_length(v_provenance) > 300
     or (v_note is not null and pg_catalog.char_length(v_note) > 500)
     or (v_uri is not null and (pg_catalog.char_length(v_uri) > 300 or v_uri !~ '^https://\S+$'))
     or (v_expected is not null and v_expected !~ '^[a-f0-9]{64}$')
     or not exists (select 1 from public.subjects where id = p_subject_id) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_clean := public.tutor_knowledge_clean_sections(p_sections);
  v_hash := public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, v_clean);

  if p_source_id is not null then
    select * into v_source
    from public.tutor_knowledge_sources
    where id = p_source_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
    if v_source.country_code is distinct from v_country
       or v_source.curriculum_code is distinct from v_curriculum
       or v_source.subject_id is distinct from p_subject_id
       or v_source.level_code is distinct from v_level
       or v_source.language_code is distinct from v_language
       or v_source.document_title is distinct from v_title
       or v_source.resource_kind is distinct from v_kind then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
  else
    select * into v_source
    from public.tutor_knowledge_sources
    where country_code = v_country
      and curriculum_code = v_curriculum
      and subject_id = p_subject_id
      and level_code = v_level
      and language_code = v_language
      and document_title = v_title
      and resource_kind = v_kind
      and curriculum_batch = false
    for update;
    if not found then
      begin
        insert into public.tutor_knowledge_sources (
          country_code, curriculum_code, subject_id, level_code, language_code,
          document_title, resource_kind, created_by
        ) values (
          v_country, v_curriculum, p_subject_id, v_level, v_language,
          v_title, v_kind, v_actor
        )
        returning * into v_source;
      exception
        when unique_violation then
          select * into v_source
          from public.tutor_knowledge_sources
          where country_code = v_country
            and curriculum_code = v_curriculum
            and subject_id = p_subject_id
            and level_code = v_level
            and language_code = v_language
            and document_title = v_title
            and resource_kind = v_kind
            and curriculum_batch = false
          for update;
          if not found then
            raise exception 'TUTOR_BUSY' using errcode = 'P0001';
          end if;
      end;
    end if;
  end if;

  select * into v_draft
  from public.tutor_knowledge_versions
  where source_id = v_source.id and status = 'draft'
  for update;

  if found then
    if v_draft.status is distinct from 'draft'
       or v_expected is null
       or v_draft.content_sha256 is distinct from v_expected
       or public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_expected then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    delete from public.tutor_knowledge_sections where version_id = v_draft.id;
    update public.tutor_knowledge_versions
    set provenance_label = v_provenance,
        provenance_note = v_note,
        source_uri = v_uri,
        content_sha256 = v_hash,
        accepted_partial_extraction = v_partial
    where id = v_draft.id
    returning * into v_draft;
    v_number := v_draft.version_number;
  else
    if v_expected is not null then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    select coalesce(pg_catalog.max(version_number), 0) + 1
      into v_number
    from public.tutor_knowledge_versions
    where source_id = v_source.id;
    insert into public.tutor_knowledge_versions (
      source_id, version_number, status, provenance_label, provenance_note,
      source_uri, acquired_by, content_sha256, created_by, accepted_partial_extraction
    ) values (
      v_source.id, v_number, 'draft', v_provenance, v_note,
      v_uri, 'manual', v_hash, v_actor, v_partial
    )
    returning * into v_draft;
  end if;

  for v_row in
    select value as element
    from jsonb_array_elements(v_clean)
  loop
    v_section := v_row.element;
    insert into public.tutor_knowledge_sections (
      version_id, section_order, section_label, page_start, page_end, body_text
    ) values (
      v_draft.id,
      (v_section ->> 'order')::integer,
      v_section ->> 'label',
      (v_section ->> 'pageStart')::integer,
      (v_section ->> 'pageEnd')::integer,
      v_section ->> 'text'
    );
  end loop;

  if public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_hash then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'save_tutor_knowledge_draft',
    'tutor_knowledge_version',
    v_draft.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_number,
      'resourceKind', v_source.resource_kind,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id,
      'levelCode', v_source.level_code,
      'languageCode', v_source.language_code,
      'contentSha256', v_hash,
      'acceptedPartialExtraction', v_partial
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_draft.id,
    'versionNumber', v_number,
    'status', 'draft',
    'contentSha256', v_hash,
    'acceptedPartialExtraction', v_partial
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

-- Drop the legacy 13-arg overload so null-argument calls stay unambiguous.
-- The 14-arg function above defaults p_accepted_partial_extraction to false.
drop function if exists public.admin_save_tutor_knowledge_draft(
  uuid, text, text, uuid, text, text, text, text, text, text, text, jsonb, text
);

-- ---------------------------------------------------------------------------
-- Approval blocks incomplete extraction unless partial scope was accepted
-- ---------------------------------------------------------------------------

create or replace function public.admin_approve_tutor_knowledge_version(
  p_version_id uuid,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_expected text := pg_catalog.lower(btrim(coalesce(p_expected_revision, '')));
  v_source_id uuid;
  v_live text;
  v_version public.tutor_knowledge_versions%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
  v_incomplete boolean := false;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  if v_expected !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select source_id into v_source_id
  from public.tutor_knowledge_versions
  where id = p_version_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_version
  from public.tutor_knowledge_versions
  where id = p_version_id
  for update;
  if not found or v_version.source_id is distinct from v_source.id then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_live := public.tutor_knowledge_live_hash(v_version.id);
  if v_version.status is distinct from 'draft'
     or v_version.content_sha256 is distinct from v_expected
     or v_live is distinct from v_expected then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status = 'approved'
      and id <> v_version.id
  ) then
    raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.tutor_knowledge_sections where version_id = v_version.id
  ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from public.tutor_knowledge_originals original
    cross join lateral pg_catalog.unnest(original.extraction_notes) note
    where original.source_id = v_source.id
      and note ~ '^incomplete:[1-9][0-9]{0,3}-[1-9][0-9]{0,3}$'
  ) into v_incomplete;

  if v_incomplete and v_version.accepted_partial_extraction is distinct from true then
    raise exception 'TUTOR_INCOMPLETE' using errcode = 'P0001';
  end if;
  if v_incomplete and (
       v_version.provenance_note is null
       or v_version.provenance_note !~* 'partial|incomplete|pages?\s+[0-9]'
     ) then
    raise exception 'TUTOR_INCOMPLETE' using errcode = 'P0001';
  end if;

  update public.tutor_knowledge_versions
  set status = 'approved',
      approved_by = v_actor,
      approved_at = pg_catalog.clock_timestamp()
  where id = v_version.id
    and status = 'draft'
    and content_sha256 = v_expected
  returning * into v_version;
  if not found then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'approve_tutor_knowledge_version',
    'tutor_knowledge_version',
    v_version.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_version.version_number,
      'resourceKind', v_source.resource_kind,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id,
      'contentSha256', v_version.content_sha256,
      'acceptedPartialExtraction', v_version.accepted_partial_extraction
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_version.id,
    'versionNumber', v_version.version_number,
    'status', 'approved',
    'contentSha256', v_version.content_sha256
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when unique_violation then
    raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
end;
$fn$;

-- ---------------------------------------------------------------------------
-- Lookup + import queue revalidation
-- ---------------------------------------------------------------------------

create or replace function public.admin_lookup_tutor_pdf_by_sha(p_sha text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_sha text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_sha, '')));
  v_original public.tutor_knowledge_originals%rowtype;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  if v_sha !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_original
  from public.tutor_knowledge_originals
  where content_sha256 = v_sha
    and curriculum_file_id is null
    and range_start is null
  order by created_at, id
  limit 1;

  if found then
    return pg_catalog.jsonb_build_object(
      'kind', 'original',
      'originalId', v_original.id,
      'curriculumFileId', null,
      'sourceId', v_original.source_id,
      'filename', v_original.filename,
      'byteSize', v_original.byte_size,
      'contentSha256', v_original.content_sha256,
      'rangeStart', v_original.range_start,
      'rangeEnd', v_original.range_end,
      'extractionNotes', to_jsonb(v_original.extraction_notes)
    );
  end if;

  select * into v_file
  from public.tutor_curriculum_files
  where status = 'ready'
    and content_sha256 = v_sha
  order by created_at, id
  limit 1;

  if found then
    return pg_catalog.jsonb_build_object(
      'kind', 'curriculum',
      'originalId', null,
      'curriculumFileId', v_file.id,
      'sourceId', null,
      'filename', v_file.filename,
      'byteSize', v_file.byte_size,
      'contentSha256', v_file.content_sha256,
      'pageCount', v_file.page_count
    );
  end if;

  return pg_catalog.jsonb_build_object('kind', 'absent', 'contentSha256', v_sha);
end;
$fn$;

create or replace function public.admin_revalidate_tutor_import_item(
  p_original_id uuid default null,
  p_curriculum_file_id uuid default null,
  p_content_sha256 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_file public.tutor_curriculum_files%rowtype;
  v_sha text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_content_sha256, '')));
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;

  if p_original_id is not null then
    select * into v_original from public.tutor_knowledge_originals where id = p_original_id;
    if not found then
      return pg_catalog.jsonb_build_object('ok', false, 'code', 'not_found');
    end if;
    if v_sha <> '' and v_original.content_sha256 is distinct from v_sha then
      return pg_catalog.jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'kind', 'original',
      'originalId', v_original.id,
      'curriculumFileId', v_original.curriculum_file_id,
      'sourceId', v_original.source_id,
      'contentSha256', v_original.content_sha256,
      'rangeStart', v_original.range_start,
      'rangeEnd', v_original.range_end,
      'extractionNotes', to_jsonb(v_original.extraction_notes)
    );
  end if;

  if p_curriculum_file_id is not null then
    select * into v_file from public.tutor_curriculum_files where id = p_curriculum_file_id;
    if not found or v_file.status is distinct from 'ready' then
      return pg_catalog.jsonb_build_object('ok', false, 'code', 'not_found');
    end if;
    if v_sha <> '' and v_file.content_sha256 is distinct from v_sha then
      return pg_catalog.jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'kind', 'curriculum',
      'curriculumFileId', v_file.id,
      'contentSha256', v_file.content_sha256,
      'pageCount', v_file.page_count,
      'byteSize', v_file.byte_size,
      'filename', v_file.filename
    );
  end if;

  return pg_catalog.jsonb_build_object('ok', false, 'code', 'invalid');
end;
$fn$;

-- Expose reserved byte_size so the app can validate uploaded bytes before commit.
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
  return pg_catalog.jsonb_build_object(
    'status', v_file.status,
    'byteSize', v_file.byte_size,
    'storagePath', v_file.storage_path
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_lookup_tutor_pdf_by_sha(text) from public, anon, service_role;
grant execute on function public.admin_lookup_tutor_pdf_by_sha(text) to authenticated;

revoke all on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) to authenticated;

revoke all on function public.admin_save_tutor_knowledge_draft(uuid, text, text, uuid, text, text, text, text, text, text, text, jsonb, text, boolean) from public, anon, service_role;
grant execute on function public.admin_save_tutor_knowledge_draft(uuid, text, text, uuid, text, text, text, text, text, text, text, jsonb, text, boolean) to authenticated;

revoke all on function public.admin_read_tutor_curriculum_upload_state(uuid) from public, anon, service_role;
grant execute on function public.admin_read_tutor_curriculum_upload_state(uuid) to authenticated;

-- Embedding index helpers: accept all stored resource kinds. Student teaching
-- answers still filter to teaching_explanation in application code.
-- Fail loudly if the expected text is missing so a no-op replace cannot ship.
do $embed$
declare
  def text;
  next text;
  needle text := 'v_kind not in (''teaching_explanation'', ''syllabus_objective'')';
  replacement text := 'not public.tutor_resource_kind_allowed(v_kind)';
begin
  select pg_catalog.pg_get_functiondef('public.tutor_match_section_embeddings(text, text, uuid, text, text, integer, text, text, double precision[], double precision, integer)'::pg_catalog.regprocedure)
    into def;
  if def is null then
    raise exception '080 embed patch missing tutor_match_section_embeddings';
  end if;
  if position('tutor_resource_kind_allowed' in def) = 0 then
    if position(needle in def) = 0 then
      raise exception '080 embed patch: tutor_match_section_embeddings kind guard text not found';
    end if;
    next := pg_catalog.replace(def, needle, replacement);
    if next is not distinct from def then
      raise exception '080 embed patch: tutor_match_section_embeddings replace was a no-op';
    end if;
    execute next;
  elsif position(replacement in def) = 0 then
    raise exception '080 embed patch: tutor_match_section_embeddings already diverged';
  end if;

  select pg_catalog.pg_get_functiondef('public.tutor_list_approved_embedding_chunks(text, text, uuid, text, text, text, text, integer, uuid, integer, integer)'::pg_catalog.regprocedure)
    into def;
  if def is null then
    raise exception '080 embed patch missing tutor_list_approved_embedding_chunks';
  end if;
  if position('tutor_resource_kind_allowed' in def) = 0 then
    if position(needle in def) = 0 then
      raise exception '080 embed patch: tutor_list_approved_embedding_chunks kind guard text not found';
    end if;
    next := pg_catalog.replace(def, needle, replacement);
    if next is not distinct from def then
      raise exception '080 embed patch: tutor_list_approved_embedding_chunks replace was a no-op';
    end if;
    execute next;
  elsif position(replacement in def) = 0 then
    raise exception '080 embed patch: tutor_list_approved_embedding_chunks already diverged';
  end if;
end;
$embed$;

-- Convert workspace: accept all five stored kinds (curriculum batch path).
-- Fail loudly unless the function already contains the required kind check.
do $convert$
declare
  def text;
  next text;
  anchor text := 'v_sections := public.tutor_workspace_sections(coalesce(p_sections, ''[]''::jsonb));';
  inserted text := 'v_sections := public.tutor_workspace_sections(coalesce(p_sections, ''[]''::jsonb));
  if v_kind is null or not public.tutor_resource_kind_allowed(v_kind) then
    raise exception ''TUTOR_INVALID'' using errcode = ''P0001'';
  end if;';
begin
  select pg_catalog.pg_get_functiondef('public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text)'::pg_catalog.regprocedure)
    into def;
  if def is null then
    raise exception '080 convert patch missing admin_convert_tutor_workspace';
  end if;
  if position('tutor_resource_kind_allowed' in def) > 0 then
    null; -- already patched on a prior attempt of this migration
  else
    if position(anchor in def) = 0 then
      raise exception '080 convert patch: workspace sections anchor not found';
    end if;
    next := pg_catalog.replace(def, anchor, inserted);
    if next is not distinct from def then
      raise exception '080 convert patch: admin_convert_tutor_workspace replace was a no-op';
    end if;
    execute next;
  end if;
end;
$convert$;
