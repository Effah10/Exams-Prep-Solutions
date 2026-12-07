-- 056 Incomplete tutor drafts and safe deletion.
-- Requires 053 and the applied 054. Does not edit those files.
-- Does not invent country, curriculum, provenance or page numbers.
--
-- An unfinished draft is stored beside the staged file. It is not a
-- tutor_knowledge_sources row, so approval and retrieval cannot see it.
-- Replacing the file keeps the typed metadata and clears the extraction.
-- The old revision cannot be converted or approved. Reload uses the new
-- file's text until that extraction is saved. Conversion then checks that
-- reviewed revision and links the file in the same transaction.
-- Permanent deletion is only for an unlinked staged file, or a draft source
-- that has never been approved. The originals guard still rejects every
-- other delete. This migration allows a delete only while the deletion
-- function has set a transaction-local marker. Browser roles have no table
-- grant, so setting the marker themselves does not let them delete a row.

create table public.tutor_knowledge_workspaces (
  id uuid primary key default gen_random_uuid(),
  original_id uuid not null unique references public.tutor_knowledge_originals (id) on delete restrict,
  created_by uuid references public.profiles (id) on delete set null,
  document_title text not null check (char_length(btrim(document_title)) between 1 and 200),
  subject_id uuid references public.subjects (id) on delete restrict,
  resource_kind text check (resource_kind is null or resource_kind in ('syllabus_objective', 'teaching_explanation')),
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  curriculum_code text check (curriculum_code is null or curriculum_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  level_code text check (level_code is null or level_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  language_code text check (language_code is null or language_code in ('en', 'fr', 'it')),
  provenance_label text check (provenance_label is null or char_length(btrim(provenance_label)) between 1 and 300),
  provenance_note text check (provenance_note is null or char_length(btrim(provenance_note)) between 1 and 500),
  source_uri text check (source_uri is null or (char_length(source_uri) <= 300 and source_uri ~ '^https://\S+$')),
  sections jsonb not null default '[]'::jsonb,
  extraction_reviewed boolean not null default false,
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.tutor_knowledge_workspaces is
  'Incomplete admin draft for one staged file. Null scope fields are unset, not defaults. Retrieval ignores this table.';

alter table public.tutor_knowledge_workspaces enable row level security;
revoke all on table public.tutor_knowledge_workspaces from public, anon, authenticated, service_role;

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
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.id is distinct from old.id then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    if old.source_id is not null and new.source_id is distinct from old.source_id then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$fn$;

revoke all on function public.tutor_knowledge_originals_guard() from public, anon, authenticated, service_role;

create or replace function public.tutor_workspace_sections(p_sections jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_row record;
  v_label text;
  v_body text;
  v_start integer;
  v_end integer;
  v_clean jsonb := '[]'::jsonb;
  v_count integer;
begin
  if pg_catalog.jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_count := pg_catalog.jsonb_array_length(p_sections);
  if v_count > 40 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  for v_row in select value as element from pg_catalog.jsonb_array_elements(p_sections) loop
    if pg_catalog.jsonb_typeof(v_row.element) is distinct from 'object' then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_label := pg_catalog.btrim(coalesce(v_row.element ->> 'sectionLabel', ''));
    v_body := pg_catalog.btrim(coalesce(v_row.element ->> 'bodyText', ''));
    if pg_catalog.char_length(v_label) > 120 or pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 8000 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if v_row.element -> 'pageStart' is null or v_row.element ->> 'pageStart' is null then
      v_start := null;
    elsif (v_row.element ->> 'pageStart') ~ '^[0-9]+$' then
      v_start := (v_row.element ->> 'pageStart')::integer;
    else
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if v_row.element -> 'pageEnd' is null or v_row.element ->> 'pageEnd' is null then
      v_end := null;
    elsif (v_row.element ->> 'pageEnd') ~ '^[0-9]+$' then
      v_end := (v_row.element ->> 'pageEnd')::integer;
    else
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if (v_start is null) <> (v_end is null)
       or (v_start is not null and (v_start < 1 or v_start > 9999 or v_end < v_start or v_end > 9999)) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_clean := v_clean || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sectionLabel', v_label,
      'pageStart', v_start,
      'pageEnd', v_end,
      'bodyText', v_body
    ));
  end loop;
  return v_clean;
end;
$fn$;

revoke all on function public.tutor_workspace_sections(jsonb) from public, anon, authenticated, service_role;

create or replace function public.tutor_workspace_hash(
  p_title text,
  p_subject uuid,
  p_kind text,
  p_country text,
  p_curriculum text,
  p_level text,
  p_language text,
  p_provenance text,
  p_note text,
  p_uri text,
  p_sections jsonb,
  p_reviewed boolean
)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'title', p_title,
    'subject', p_subject,
    'kind', p_kind,
    'country', p_country,
    'curriculum', p_curriculum,
    'level', p_level,
    'language', p_language,
    'provenance', p_provenance,
    'note', p_note,
    'uri', p_uri,
    'sections', p_sections,
    'reviewed', p_reviewed
  )::text, 'UTF8')), 'hex');
$fn$;

revoke all on function public.tutor_workspace_hash(text, uuid, text, text, text, text, text, text, text, text, jsonb, boolean) from public, anon, authenticated, service_role;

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
     or (v_kind is not null and v_kind not in ('syllabus_objective', 'teaching_explanation'))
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

create or replace function public.admin_read_tutor_workspace(p_original_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_workspace public.tutor_knowledge_workspaces%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_workspace
  from public.tutor_knowledge_workspaces
  where original_id = p_original_id;
  if not found then
    return 'null'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object(
    'workspaceId', v_workspace.id,
    'documentTitle', v_workspace.document_title,
    'subjectId', v_workspace.subject_id,
    'resourceKind', v_workspace.resource_kind,
    'countryCode', v_workspace.country_code,
    'curriculumCode', v_workspace.curriculum_code,
    'levelCode', v_workspace.level_code,
    'languageCode', v_workspace.language_code,
    'provenanceLabel', v_workspace.provenance_label,
    'provenanceNote', v_workspace.provenance_note,
    'sourceUri', v_workspace.source_uri,
    'sections', v_workspace.sections,
    'extractionReviewed', v_workspace.extraction_reviewed,
    'contentSha256', v_workspace.content_sha256
  );
end;
$fn$;

create or replace function public.admin_convert_tutor_workspace(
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
  v_had_workspace boolean := false;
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
  v_saved jsonb;
  v_source uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  v_sections := public.tutor_workspace_sections(coalesce(p_sections, '[]'::jsonb));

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
  v_had_workspace := found;
  if v_had_workspace then
    if v_expected is null or v_workspace.content_sha256 is distinct from v_expected then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    if v_workspace.extraction_reviewed is distinct from true then
      raise exception 'TUTOR_REVIEW' using errcode = 'P0001';
    end if;
    if v_workspace.document_title is distinct from v_title
       or v_workspace.subject_id is distinct from p_subject_id
       or v_workspace.resource_kind is distinct from v_kind
       or v_workspace.country_code is distinct from v_country
       or v_workspace.curriculum_code is distinct from v_curriculum
       or v_workspace.level_code is distinct from v_level
       or v_workspace.language_code is distinct from v_language
       or v_workspace.provenance_label is distinct from v_provenance
       or v_workspace.provenance_note is distinct from v_note
       or v_workspace.source_uri is distinct from v_uri
       or v_workspace.sections is distinct from v_sections then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
  elsif v_expected is not null then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  v_saved := public.admin_save_tutor_knowledge_draft(
    null,
    v_country,
    v_curriculum,
    p_subject_id,
    v_level,
    v_language,
    v_title,
    v_kind,
    v_provenance,
    v_note,
    v_uri,
    coalesce(p_sections, '[]'::jsonb),
    null
  );
  v_source := (v_saved ->> 'sourceId')::uuid;
  perform public.admin_link_tutor_original(v_original.id, v_source);

  if v_had_workspace then
    delete from public.tutor_knowledge_workspaces
    where id = v_workspace.id
      and content_sha256 = v_expected;
    if not found then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
  end if;

  perform public.admin_write_audit(
    v_actor,
    'convert_tutor_workspace',
    'tutor_knowledge_source',
    v_source,
    pg_catalog.jsonb_build_object(
      'originalId', v_original.id,
      'sourceId', v_source,
      'documentTitle', v_title,
      'contentSha256', v_saved ->> 'contentSha256',
      'outcome', 'converted'
    )
  );
  return v_saved || pg_catalog.jsonb_build_object('linked', true);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.tutor_delete_original(p_original_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform pg_catalog.set_config('eps.tutor_original_delete', '1', true);
  delete from public.tutor_knowledge_originals where id = p_original_id;
  perform pg_catalog.set_config('eps.tutor_original_delete', '', true);
end;
$fn$;

revoke all on function public.tutor_delete_original(uuid) from public, anon, authenticated, service_role;

create or replace function public.admin_delete_unlinked_tutor_original(p_original_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'already_removed');
  end if;
  if v_original.source_id is not null then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;
  delete from public.tutor_knowledge_workspaces where original_id = v_original.id;
  perform public.tutor_delete_original(v_original.id);
  perform public.admin_write_audit(
    v_actor,
    'delete_tutor_original',
    'tutor_knowledge_original',
    v_original.id,
    pg_catalog.jsonb_build_object(
      'filename', v_original.filename,
      'contentSha256', v_original.content_sha256,
      'byteSize', v_original.byte_size,
      'outcome', 'deleted'
    )
  );
  return pg_catalog.jsonb_build_object('outcome', 'deleted', 'filename', v_original.filename);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_delete_tutor_draft_source(p_source_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_source public.tutor_knowledge_sources%rowtype;
  v_original uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  select * into v_source
  from public.tutor_knowledge_sources
  where id = p_source_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'already_removed');
  end if;
  if exists (
    select 1 from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status in ('approved', 'withdrawn')
  ) then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;

  delete from public.tutor_knowledge_sections section
  using public.tutor_knowledge_versions version
  where section.version_id = version.id
    and version.source_id = v_source.id
    and version.status = 'draft';
  delete from public.tutor_knowledge_versions
  where source_id = v_source.id
    and status = 'draft';

  for v_original in
    select id from public.tutor_knowledge_originals
    where source_id = v_source.id
    for update
  loop
    delete from public.tutor_knowledge_workspaces where original_id = v_original;
    perform public.tutor_delete_original(v_original);
  end loop;

  delete from public.tutor_knowledge_sources where id = v_source.id;
  perform public.admin_write_audit(
    v_actor,
    'delete_tutor_draft_source',
    'tutor_knowledge_source',
    v_source.id,
    pg_catalog.jsonb_build_object(
      'documentTitle', v_source.document_title,
      'subjectId', v_source.subject_id,
      'outcome', 'deleted'
    )
  );
  return pg_catalog.jsonb_build_object('outcome', 'deleted', 'documentTitle', v_source.document_title);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_replace_unlinked_tutor_original(
  p_original_id uuid,
  p_filename text,
  p_bytes_hex text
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
  v_had_workspace boolean := false;
  v_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  v_hex text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bytes_hex, '')));
  v_bytes bytea;
  v_sha text;
  v_mime text;
  v_id uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  v_name := pg_catalog.regexp_replace(v_name, '^.*[/\\]', '');
  if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 180 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_name ~* '\.txt$' then
    v_mime := 'text/plain';
  elsif v_name ~* '\.md$' then
    v_mime := 'text/markdown';
  else
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_hex !~ '^[0-9a-f]+$' or pg_catalog.length(v_hex) % 2 <> 0 or pg_catalog.length(v_hex) > 3000000 then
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
  begin
    perform pg_catalog.convert_from(v_bytes, 'UTF8');
  exception
    when character_not_in_repertoire or invalid_parameter_value then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end;
  v_sha := pg_catalog.encode(pg_catalog.sha256(v_bytes), 'hex');

  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.source_id is not null then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;
  select * into v_workspace
  from public.tutor_knowledge_workspaces
  where original_id = v_original.id
  for update;
  v_had_workspace := found;

  insert into public.tutor_knowledge_originals (
    created_by, filename, mime_type, byte_size, content_sha256, original_bytes
  ) values (
    v_actor, v_name, v_mime, pg_catalog.octet_length(v_bytes), v_sha, v_bytes
  )
  returning id into v_id;

  if v_had_workspace then
    update public.tutor_knowledge_workspaces
    set original_id = v_id,
        sections = '[]'::jsonb,
        extraction_reviewed = false,
        content_sha256 = public.tutor_workspace_hash(
          v_workspace.document_title,
          v_workspace.subject_id,
          v_workspace.resource_kind,
          v_workspace.country_code,
          v_workspace.curriculum_code,
          v_workspace.level_code,
          v_workspace.language_code,
          v_workspace.provenance_label,
          v_workspace.provenance_note,
          v_workspace.source_uri,
          '[]'::jsonb,
          false
        ),
        updated_at = pg_catalog.now()
    where id = v_workspace.id;
  end if;
  perform public.tutor_delete_original(v_original.id);

  perform public.admin_write_audit(
    v_actor,
    'replace_tutor_original',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'replacedOriginalId', v_original.id,
      'filename', v_name,
      'byteSize', pg_catalog.octet_length(v_bytes),
      'contentSha256', v_sha,
      'extractionInvalidated', v_had_workspace,
      'outcome', 'replaced'
    )
  );
  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_name,
    'byteSize', pg_catalog.octet_length(v_bytes),
    'contentSha256', v_sha
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_save_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) from public, anon, service_role;
revoke all on function public.admin_read_tutor_workspace(uuid) from public, anon, service_role;
revoke all on function public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) from public, anon, service_role;
revoke all on function public.admin_delete_unlinked_tutor_original(uuid) from public, anon, service_role;
revoke all on function public.admin_delete_tutor_draft_source(uuid) from public, anon, service_role;
revoke all on function public.admin_replace_unlinked_tutor_original(uuid, text, text) from public, anon, service_role;

grant execute on function public.admin_save_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) to authenticated;
grant execute on function public.admin_read_tutor_workspace(uuid) to authenticated;
grant execute on function public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) to authenticated;
grant execute on function public.admin_delete_unlinked_tutor_original(uuid) to authenticated;
grant execute on function public.admin_delete_tutor_draft_source(uuid) to authenticated;
grant execute on function public.admin_replace_unlinked_tutor_original(uuid, text, text) to authenticated;
