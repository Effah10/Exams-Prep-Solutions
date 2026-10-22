-- 054 Tutor source desk. Requires 053. Do not edit 001–053.
--
-- Stores the original uploaded file privately and lets an admin list sources.
-- Section text, approval and withdrawal stay in the 053 functions. This file
-- does not overwrite an approved version and does not call a model.
--
-- original_bytes has no table grant. Only security-definer functions read it,
-- and the list payload never includes the bytes. Students cannot stage or read files.

-- ---------------------------------------------------------------------------
-- Private original
-- ---------------------------------------------------------------------------

create table public.tutor_knowledge_originals (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references public.profiles (id) on delete set null,
  source_id uuid references public.tutor_knowledge_sources (id) on delete restrict,
  filename text not null check (char_length(btrim(filename)) between 1 and 180),
  mime_type text not null check (mime_type in ('text/plain', 'text/markdown')),
  byte_size integer not null check (byte_size between 1 and 1500000),
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  original_bytes bytea not null,
  created_at timestamptz not null default now(),
  constraint tutor_knowledge_originals_bytes_match check (octet_length(original_bytes) = byte_size)
);

create index tutor_knowledge_originals_source_idx
  on public.tutor_knowledge_originals (source_id, created_at desc)
  where source_id is not null;

comment on table public.tutor_knowledge_originals is
  'Private original file for a tutor source. Bytes are not granted to browser roles. Page numbers are not stored here.';

create or replace function public.tutor_knowledge_originals_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'DELETE' then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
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

create trigger tutor_knowledge_originals_guard
  before update or delete on public.tutor_knowledge_originals
  for each row execute function public.tutor_knowledge_originals_guard();

alter table public.tutor_knowledge_originals enable row level security;
revoke all on table public.tutor_knowledge_originals from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_originals_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Stage, link, list, read. Permission checks reuse 053.
-- ---------------------------------------------------------------------------

create or replace function public.admin_stage_tutor_original(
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
  v_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  v_hex text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bytes_hex, '')));
  v_bytes bytea;
  v_text text;
  v_sha text;
  v_mime text;
  v_id uuid;
begin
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
    v_text := pg_catalog.convert_from(v_bytes, 'UTF8');
  exception
    when character_not_in_repertoire or invalid_parameter_value then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end;

  v_sha := pg_catalog.encode(pg_catalog.sha256(v_bytes), 'hex');
  insert into public.tutor_knowledge_originals (
    created_by, filename, mime_type, byte_size, content_sha256, original_bytes
  ) values (
    v_actor, v_name, v_mime, pg_catalog.octet_length(v_bytes), v_sha, v_bytes
  )
  returning id into v_id;

  perform public.admin_write_audit(
    v_actor,
    'stage_tutor_knowledge_original',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'filename', v_name,
      'byteSize', pg_catalog.octet_length(v_bytes),
      'contentSha256', v_sha,
      'mimeType', v_mime
    )
  );

  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_name,
    'mimeType', v_mime,
    'byteSize', pg_catalog.octet_length(v_bytes),
    'contentSha256', v_sha
  );
end;
$fn$;

create or replace function public.admin_link_tutor_original(p_original_id uuid, p_source_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_source_id uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');

  select id into v_source_id
  from public.tutor_knowledge_sources
  where id = p_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.source_id is not null and v_original.source_id is distinct from v_source_id then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  update public.tutor_knowledge_originals
  set source_id = v_source_id
  where id = v_original.id
    and (source_id is null or source_id = v_source_id);

  perform public.admin_write_audit(
    v_actor,
    'link_tutor_knowledge_original',
    'tutor_knowledge_original',
    v_original.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source_id,
      'filename', v_original.filename,
      'contentSha256', v_original.content_sha256,
      'byteSize', v_original.byte_size
    )
  );

  return pg_catalog.jsonb_build_object(
    'originalId', v_original.id,
    'sourceId', v_source_id,
    'contentSha256', v_original.content_sha256
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_read_tutor_original(p_original_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  return pg_catalog.jsonb_build_object(
    'originalId', v_original.id,
    'sourceId', v_original.source_id,
    'filename', v_original.filename,
    'mimeType', v_original.mime_type,
    'byteSize', v_original.byte_size,
    'contentSha256', v_original.content_sha256,
    'text', pg_catalog.convert_from(v_original.original_bytes, 'UTF8')
  );
end;
$fn$;

create or replace function public.admin_list_tutor_knowledge(
  p_country text default '',
  p_curriculum text default '',
  p_subject_id uuid default null,
  p_level text default '',
  p_language text default '',
  p_kind text default '',
  p_status text default '',
  p_query text default ''
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language, '')));
  v_kind text := pg_catalog.btrim(coalesce(p_kind, ''));
  v_status text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_status, '')));
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_items jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  if pg_catalog.char_length(v_query) > 120
     or v_status not in ('', 'staged', 'draft', 'approved', 'withdrawn')
     or v_kind not in ('', 'syllabus_objective', 'teaching_explanation')
     or (v_country <> '' and v_country !~ '^[A-Z]{2}$')
     or (v_language <> '' and v_language not in ('en', 'fr', 'it')) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  with originals as (
    select distinct on (source_id)
      id, source_id, filename, content_sha256, byte_size
    from public.tutor_knowledge_originals
    where source_id is not null
    order by source_id, created_at desc
  ),
  sources as (
    select
      source.id as source_id,
      source.document_title,
      source.country_code,
      source.curriculum_code,
      source.subject_id,
      source.level_code,
      source.language_code,
      source.resource_kind,
      draft.id as draft_version_id,
      draft.version_number as draft_number,
      draft.content_sha256 as draft_sha,
      approved.id as approved_version_id,
      approved.version_number as approved_number,
      original.id as original_id,
      original.filename as original_filename,
      original.content_sha256 as original_sha,
      original.byte_size as original_bytes,
      case
        when draft.id is not null then 'draft'
        when approved.id is not null then 'approved'
        else 'withdrawn'
      end as status
    from public.tutor_knowledge_sources source
    left join public.tutor_knowledge_versions draft
      on draft.source_id = source.id and draft.status = 'draft'
    left join public.tutor_knowledge_versions approved
      on approved.source_id = source.id and approved.status = 'approved'
    left join originals original on original.source_id = source.id
  ),
  staged as (
    select
      null::uuid as source_id,
      null::text as document_title,
      null::text as country_code,
      null::text as curriculum_code,
      null::uuid as subject_id,
      null::text as level_code,
      null::text as language_code,
      null::text as resource_kind,
      null::uuid as draft_version_id,
      null::integer as draft_number,
      null::text as draft_sha,
      null::uuid as approved_version_id,
      null::integer as approved_number,
      original.id as original_id,
      original.filename as original_filename,
      original.content_sha256 as original_sha,
      original.byte_size as original_bytes,
      'staged'::text as status
    from public.tutor_knowledge_originals original
    where original.source_id is null
  ),
  combined as (
    select * from sources
    union all
    select * from staged
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sourceId', listed.source_id,
    'documentTitle', listed.document_title,
    'countryCode', listed.country_code,
    'curriculumCode', listed.curriculum_code,
    'subjectId', listed.subject_id,
    'levelCode', listed.level_code,
    'languageCode', listed.language_code,
    'resourceKind', listed.resource_kind,
    'status', listed.status,
    'draftVersionId', listed.draft_version_id,
    'draftNumber', listed.draft_number,
    'draftSha', listed.draft_sha,
    'approvedVersionId', listed.approved_version_id,
    'approvedNumber', listed.approved_number,
    'originalId', listed.original_id,
    'originalFilename', listed.original_filename,
    'originalSha256', listed.original_sha,
    'originalByteSize', listed.original_bytes
  ) order by coalesce(listed.document_title, listed.original_filename)), '[]'::jsonb)
  into v_items
  from (
    select *
    from combined
    where (v_country = '' or country_code = v_country)
      and (v_curriculum = '' or curriculum_code = v_curriculum)
      and (p_subject_id is null or subject_id = p_subject_id)
      and (v_level = '' or level_code = v_level)
      and (v_language = '' or language_code = v_language)
      and (v_kind = '' or resource_kind = v_kind)
      and (v_status = '' or status = v_status)
      and (
        v_query = ''
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(document_title, ''))) > 0
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(original_filename, ''))) > 0
      )
    order by coalesce(document_title, original_filename)
    limit 100
  ) listed;

  return pg_catalog.jsonb_build_object('items', v_items);
end;
$fn$;

create or replace function public.admin_list_approved_tutor_sections(
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_total integer;
  v_sections jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select count(*) into v_total
  from public.tutor_knowledge_sections section
  join public.tutor_knowledge_versions version on version.id = section.version_id
  join public.tutor_knowledge_sources source on source.id = version.source_id
  where version.status = 'approved'
    and source.country_code = v_country
    and source.curriculum_code = v_curriculum
    and source.subject_id = p_subject_id
    and source.level_code = v_level
    and source.language_code = v_language;

  select coalesce(pg_catalog.jsonb_agg(item.payload), '[]'::jsonb)
  into v_sections
  from (
    select pg_catalog.jsonb_build_object(
      'versionId', version.id,
      'sectionId', section.id,
      'sourceId', source.id,
      'documentTitle', source.document_title,
      'resourceKind', source.resource_kind,
      'sectionLabel', section.section_label,
      'sectionOrder', section.section_order,
      'pageStart', section.page_start,
      'pageEnd', section.page_end,
      'countryCode', source.country_code,
      'curriculumCode', source.curriculum_code,
      'subjectId', source.subject_id,
      'levelCode', source.level_code,
      'languageCode', source.language_code,
      'versionNumber', version.version_number,
      'provenanceLabel', version.provenance_label,
      'status', version.status,
      'bodyText', section.body_text
    ) as payload
    from public.tutor_knowledge_sections section
    join public.tutor_knowledge_versions version on version.id = section.version_id
    join public.tutor_knowledge_sources source on source.id = version.source_id
    where version.status = 'approved'
      and source.country_code = v_country
      and source.curriculum_code = v_curriculum
      and source.subject_id = p_subject_id
      and source.level_code = v_level
      and source.language_code = v_language
    order by source.document_title, version.version_number, section.section_order
    limit 40
  ) item;

  return pg_catalog.jsonb_build_object(
    'sections', v_sections,
    'omitted', v_total > 40
  );
end;
$fn$;

create or replace function public.admin_find_tutor_source(p_source_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_source public.tutor_knowledge_sources%rowtype;
  v_draft_id uuid;
  v_draft_number integer;
  v_approved_id uuid;
  v_approved_number integer;
  v_withdrawn_id uuid;
  v_original_id uuid;
  v_filename text;
  v_sha text;
  v_bytes integer;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_source from public.tutor_knowledge_sources where id = p_source_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  select id, version_number into v_draft_id, v_draft_number
  from public.tutor_knowledge_versions
  where source_id = v_source.id and status = 'draft';
  select id, version_number into v_approved_id, v_approved_number
  from public.tutor_knowledge_versions
  where source_id = v_source.id and status = 'approved';
  select id into v_withdrawn_id
  from public.tutor_knowledge_versions
  where source_id = v_source.id and status = 'withdrawn'
  order by version_number desc
  limit 1;
  select id, filename, content_sha256, byte_size
    into v_original_id, v_filename, v_sha, v_bytes
  from public.tutor_knowledge_originals
  where source_id = v_source.id
  order by created_at desc
  limit 1;
  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'draftVersionId', v_draft_id,
    'draftNumber', v_draft_number,
    'approvedVersionId', v_approved_id,
    'approvedNumber', v_approved_number,
    'withdrawnVersionId', v_withdrawn_id,
    'originalId', v_original_id,
    'originalFilename', v_filename,
    'originalSha256', v_sha,
    'originalByteSize', v_bytes
  );
end;
$fn$;

revoke all on function public.admin_stage_tutor_original(text, text) from public, anon, service_role;
revoke all on function public.admin_link_tutor_original(uuid, uuid) from public, anon, service_role;
revoke all on function public.admin_read_tutor_original(uuid) from public, anon, service_role;
revoke all on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text) from public, anon, service_role;
revoke all on function public.admin_list_approved_tutor_sections(text, text, uuid, text, text) from public, anon, service_role;

grant execute on function public.admin_stage_tutor_original(text, text) to authenticated;
grant execute on function public.admin_link_tutor_original(uuid, uuid) to authenticated;
grant execute on function public.admin_read_tutor_original(uuid) to authenticated;
grant execute on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text) to authenticated;
grant execute on function public.admin_list_approved_tutor_sections(text, text, uuid, text, text) to authenticated;
revoke all on function public.admin_find_tutor_source(uuid) from public, anon, service_role;
grant execute on function public.admin_find_tutor_source(uuid) to authenticated;
