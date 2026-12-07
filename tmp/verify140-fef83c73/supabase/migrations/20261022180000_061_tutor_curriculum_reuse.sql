-- 061 Separate curriculum batches, reuse an identical stored PDF, and delete an unused file.
-- Requires 060. Does not edit 053–060 and does not delete storage.objects.
-- Existing ready files and their ranges stay. A matching title does not merge them.

alter table public.tutor_curriculum_files drop constraint tutor_curriculum_files_status_check;
alter table public.tutor_curriculum_files add constraint tutor_curriculum_files_status_check
  check (status in ('pending', 'ready', 'deleting'));

-- The 053 identity constraint covers every source. Curriculum page ranges need
-- their own source rows, including when the title and scope match an earlier
-- batch. Ordinary text and small-PDF sources keep one row for that identity.
-- No ON CONFLICT statement targets tutor_knowledge_sources. The draft save
-- catches unique_violation, so the replacement below must still raise it.
do $identity$
declare
  v_name text;
  v_count integer;
begin
  select count(*)::integer, min(con.conname)
    into v_count, v_name
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class rel on rel.oid = con.conrelid
  join pg_catalog.pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'tutor_knowledge_sources'
    and con.contype = 'u'
    and (
      select pg_catalog.string_agg(att.attname, ',' order by cols.ordinality)
      from pg_catalog.unnest(con.conkey) with ordinality as cols(attnum, ordinality)
      join pg_catalog.pg_attribute att
        on att.attrelid = rel.oid
       and att.attnum = cols.attnum
    ) = 'country_code,curriculum_code,subject_id,level_code,language_code,document_title,resource_kind';
  if v_count is distinct from 1 then
    raise exception 'TUTOR_INVALID source identity constraint was not found exactly once'
      using errcode = 'P0001';
  end if;
  execute format('alter table public.tutor_knowledge_sources drop constraint %I', v_name);
end
$identity$;

alter table public.tutor_knowledge_sources
  add column curriculum_batch boolean not null default false;

comment on column public.tutor_knowledge_sources.curriculum_batch is
  'True only for one page-range batch of a stored curriculum PDF. Text and small-PDF sources stay false and keep a single identity.';

create unique index tutor_knowledge_sources_ordinary_identity_idx
  on public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind
  )
  where curriculum_batch = false;

create index if not exists tutor_curriculum_files_ready_sha_idx
  on public.tutor_curriculum_files (content_sha256, created_at, id)
  where status = 'ready';

create or replace function public.tutor_knowledge_sources_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'UPDATE' and (
    new.id is distinct from old.id
    or new.country_code is distinct from old.country_code
    or new.curriculum_code is distinct from old.curriculum_code
    or new.subject_id is distinct from old.subject_id
    or new.level_code is distinct from old.level_code
    or new.language_code is distinct from old.language_code
    or new.document_title is distinct from old.document_title
    or new.resource_kind is distinct from old.resource_kind
    or new.curriculum_batch is distinct from old.curriculum_batch
    or new.created_at is distinct from old.created_at
    or (new.created_by is distinct from old.created_by and new.created_by is not null)
  ) then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$fn$;

create or replace function public.tutor_curriculum_files_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'DELETE' then
    if old.status is distinct from 'pending' and old.status is distinct from 'deleting' then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'ready' then
    if new.status is distinct from 'deleting'
       or new.id is distinct from old.id
       or new.created_by is distinct from old.created_by
       or new.filename is distinct from old.filename
       or new.storage_path is distinct from old.storage_path
       or new.created_at is distinct from old.created_at
       or new.byte_size is distinct from old.byte_size
       or new.page_count is distinct from old.page_count
       or new.content_sha256 is distinct from old.content_sha256 then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'deleting' then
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

-- Same draft save as 053, except a null source id matches only an ordinary source.
-- A curriculum batch with the same title stays a separate row. unique_violation
-- still resolves the ordinary row that won the insert race.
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
  p_expected_revision text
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
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');

  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or pg_catalog.char_length(v_title) < 1
     or pg_catalog.char_length(v_title) > 200
     or v_kind not in ('syllabus_objective', 'teaching_explanation')
     or pg_catalog.char_length(v_provenance) < 8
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
        content_sha256 = v_hash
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
      source_uri, acquired_by, content_sha256, created_by
    ) values (
      v_source.id, v_number, 'draft', v_provenance, v_note,
      v_uri, 'manual', v_hash, v_actor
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
      'contentSha256', v_hash
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_draft.id,
    'versionNumber', v_number,
    'status', 'draft',
    'contentSha256', v_hash
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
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
  v_clean jsonb;
  v_hash text;
  v_version uuid;
  v_section jsonb;
  v_row record;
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

  if v_original.curriculum_file_id is not null then
    v_clean := public.tutor_knowledge_clean_sections(coalesce(p_sections, '[]'::jsonb));
    v_hash := public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, v_clean);
    insert into public.tutor_knowledge_sources (
      country_code, curriculum_code, subject_id, level_code, language_code,
      document_title, resource_kind, curriculum_batch, created_by
    ) values (
      v_country, v_curriculum, p_subject_id, v_level, v_language,
      v_title, v_kind, true, v_actor
    )
    returning id into v_source;
    insert into public.tutor_knowledge_versions (
      source_id, version_number, status, provenance_label, provenance_note,
      source_uri, acquired_by, content_sha256, created_by
    ) values (
      v_source, 1, 'draft', v_provenance, v_note, v_uri, 'manual', v_hash, v_actor
    )
    returning id into v_version;
    for v_row in select value as element from pg_catalog.jsonb_array_elements(v_clean) loop
      v_section := v_row.element;
      insert into public.tutor_knowledge_sections (
        version_id, section_order, section_label, page_start, page_end, body_text
      ) values (
        v_version,
        (v_section ->> 'order')::integer,
        v_section ->> 'label',
        (v_section ->> 'pageStart')::integer,
        (v_section ->> 'pageEnd')::integer,
        v_section ->> 'text'
      );
    end loop;
    if public.tutor_knowledge_live_hash(v_version) is distinct from v_hash then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_saved := pg_catalog.jsonb_build_object(
      'sourceId', v_source,
      'versionId', v_version,
      'versionNumber', 1,
      'status', 'draft',
      'contentSha256', v_hash
    );
  else
    v_saved := public.admin_save_tutor_knowledge_draft(
      null, v_country, v_curriculum, p_subject_id, v_level, v_language,
      v_title, v_kind, v_provenance, v_note, v_uri, coalesce(p_sections, '[]'::jsonb), null
    );
    v_source := (v_saved ->> 'sourceId')::uuid;
  end if;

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
    v_actor, 'convert_tutor_workspace', 'tutor_knowledge_source', v_source,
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

create or replace function public.admin_list_tutor_knowledge(
  p_country text default '',
  p_curriculum text default '',
  p_subject_id uuid default null,
  p_level text default '',
  p_language text default '',
  p_kind text default '',
  p_status text default '',
  p_query text default '',
  p_limit integer default 20,
  p_offset integer default 0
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
  v_limit integer := coalesce(p_limit, 20);
  v_offset integer := coalesce(p_offset, 0);
  v_items jsonb;
  v_total integer;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  if pg_catalog.char_length(v_query) > 120
     or v_status not in ('', 'staged', 'draft', 'approved', 'withdrawn')
     or v_kind not in ('', 'syllabus_objective', 'teaching_explanation')
     or (v_country <> '' and v_country !~ '^[A-Z]{2}$')
     or (v_language <> '' and v_language not in ('en', 'fr', 'it'))
     or v_limit < 1 or v_limit > 100
     or v_offset < 0 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  with originals as (
    select distinct on (source_id)
      id, source_id, filename, content_sha256, byte_size, range_start, range_end, curriculum_file_id
    from public.tutor_knowledge_originals
    where source_id is not null
    order by source_id, created_at desc, id desc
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
      end as status,
      original.range_start,
      original.range_end,
      original.curriculum_file_id,
      'saved'::text as details,
      'source'::text as row_kind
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
      workspace.document_title,
      workspace.country_code,
      workspace.curriculum_code,
      workspace.subject_id,
      workspace.level_code,
      workspace.language_code,
      workspace.resource_kind,
      null::uuid as draft_version_id,
      null::integer as draft_number,
      null::text as draft_sha,
      null::uuid as approved_version_id,
      null::integer as approved_number,
      original.id as original_id,
      original.filename as original_filename,
      original.content_sha256 as original_sha,
      original.byte_size as original_bytes,
      'staged'::text as status,
      original.range_start,
      original.range_end,
      original.curriculum_file_id,
      case
        when workspace.extraction_reviewed then 'saved'
        when workspace.id is not null then 'unsaved'
        else 'none'
      end as details,
      'batch'::text as row_kind
    from public.tutor_knowledge_originals original
    left join public.tutor_knowledge_workspaces workspace on workspace.original_id = original.id
    where original.source_id is null
  ),
  unused as (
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
      null::uuid as original_id,
      file.filename as original_filename,
      file.content_sha256 as original_sha,
      file.byte_size as original_bytes,
      'staged'::text as status,
      null::integer as range_start,
      null::integer as range_end,
      file.id as curriculum_file_id,
      'none'::text as details,
      'unused'::text as row_kind
    from public.tutor_curriculum_files file
    where file.status in ('ready', 'deleting')
      and not exists (
        select 1 from public.tutor_knowledge_originals original
        where original.curriculum_file_id = file.id
      )
  ),
  combined as (
    select * from sources
    union all
    select * from staged
    union all
    select * from unused
  ),
  filtered as (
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
  )
  select
    (select count(*) from filtered),
    coalesce((
      select pg_catalog.jsonb_agg(page.payload order by page.sort_title, page.sort_id)
      from (
        select
          coalesce(document_title, original_filename) as sort_title,
          coalesce(source_id, original_id, curriculum_file_id) as sort_id,
          pg_catalog.jsonb_build_object(
            'sourceId', source_id,
            'documentTitle', document_title,
            'countryCode', country_code,
            'curriculumCode', curriculum_code,
            'subjectId', subject_id,
            'levelCode', level_code,
            'languageCode', language_code,
            'resourceKind', resource_kind,
            'status', status,
            'draftVersionId', draft_version_id,
            'draftNumber', draft_number,
            'draftSha', draft_sha,
            'approvedVersionId', approved_version_id,
            'approvedNumber', approved_number,
            'originalId', original_id,
            'originalFilename', original_filename,
            'originalSha256', original_sha,
            'originalByteSize', original_bytes,
            'rangeStart', range_start,
            'rangeEnd', range_end,
            'curriculumFileId', curriculum_file_id,
            'details', details,
            'rowKind', row_kind
          ) as payload
        from filtered
        order by coalesce(document_title, original_filename), coalesce(source_id, original_id, curriculum_file_id)
        offset v_offset
        limit v_limit
      ) page
    ), '[]'::jsonb)
  into v_total, v_items;

  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end;
$fn$;

create or replace function public.admin_reuse_tutor_curriculum_file(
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
  v_sha text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_sha, '')));
  v_pending public.tutor_curriculum_files%rowtype;
  v_existing public.tutor_curriculum_files%rowtype;
  v_committed jsonb;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  if v_sha !~ '^[a-f0-9]{64}$'
     or p_page_count is null or p_page_count < 1 or p_page_count > 400
     or p_byte_size is null or p_byte_size < 1 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_sha, 0));
  select * into v_pending
  from public.tutor_curriculum_files
  where id = p_file_id
  for update;
  if not found or v_pending.created_by is distinct from v_actor then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  if v_pending.status not in ('pending', 'ready')
     or p_byte_size is distinct from v_pending.byte_size then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  perform public.tutor_curriculum_seal_matches(
    'curriculum' || E'\n' || v_sha || E'\n' || v_pending.byte_size::text || E'\n' || p_page_count::text || E'\n' || v_pending.storage_path,
    p_seal
  );
  select * into v_existing
  from public.tutor_curriculum_files
  where status = 'ready'
    and content_sha256 = v_sha
    and byte_size = p_byte_size
    and page_count = p_page_count
    and id is distinct from p_file_id
  order by created_at, id
  limit 1
  for update;
  if found then
    return pg_catalog.jsonb_build_object(
      'fileId', v_existing.id,
      'storagePath', v_existing.storage_path,
      'pageCount', v_existing.page_count,
      'contentSha256', v_existing.content_sha256,
      'reused', true
    );
  end if;
  v_committed := public.admin_commit_tutor_curriculum_file(p_file_id, v_sha, p_page_count, p_byte_size, p_seal);
  return v_committed || pg_catalog.jsonb_build_object('reused', false, 'storagePath', p_file_id::text || '/original.pdf');
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_begin_tutor_curriculum_deletion(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('fileId', p_file_id, 'outcome', 'already_removed');
  end if;
  if v_file.status = 'pending' then
    raise exception 'TUTOR_HELD' using errcode = 'P0001';
  end if;
  if exists (
    select 1
    from public.tutor_knowledge_originals original
    join public.tutor_knowledge_sources source on source.id = original.source_id
    join public.tutor_knowledge_versions version on version.source_id = source.id
    where original.curriculum_file_id = v_file.id
      and version.status in ('approved', 'withdrawn')
  ) or exists (
    select 1 from public.tutor_knowledge_originals original
    where original.curriculum_file_id = v_file.id
  ) then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;
  if v_file.status = 'deleting' then
    return pg_catalog.jsonb_build_object(
      'fileId', v_file.id,
      'storagePath', v_file.storage_path,
      'contentSha256', v_file.content_sha256,
      'outcome', 'deleting'
    );
  end if;
  if v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  update public.tutor_curriculum_files set status = 'deleting' where id = v_file.id;
  perform public.admin_write_audit(
    v_actor, 'begin_delete_tutor_curriculum_file', 'tutor_curriculum_file', v_file.id,
    pg_catalog.jsonb_build_object(
      'filename', v_file.filename,
      'contentSha256', v_file.content_sha256,
      'byteSize', v_file.byte_size,
      'outcome', 'deleting'
    )
  );
  return pg_catalog.jsonb_build_object(
    'fileId', v_file.id,
    'storagePath', v_file.storage_path,
    'contentSha256', v_file.content_sha256,
    'outcome', 'deleting'
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_finish_tutor_curriculum_deletion(p_file_id uuid, p_removal_seal text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  select * into v_file from public.tutor_curriculum_files where id = p_file_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('fileId', p_file_id, 'outcome', 'already_removed');
  end if;
  if v_file.status is distinct from 'deleting' then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  perform public.tutor_curriculum_seal_matches(
    'removed' || E'\n' || v_file.id::text || E'\n' || v_file.content_sha256 || E'\n' || v_file.storage_path,
    p_removal_seal
  );
  if exists (
    select 1 from public.tutor_knowledge_originals original
    where original.curriculum_file_id = v_file.id
  ) then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;
  delete from public.tutor_curriculum_files where id = v_file.id;
  perform public.admin_write_audit(
    v_actor, 'delete_tutor_curriculum_file', 'tutor_curriculum_file', v_file.id,
    pg_catalog.jsonb_build_object(
      'filename', v_file.filename,
      'contentSha256', v_file.content_sha256,
      'byteSize', v_file.byte_size,
      'outcome', 'deleted'
    )
  );
  return pg_catalog.jsonb_build_object('fileId', v_file.id, 'outcome', 'deleted');
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_reuse_tutor_curriculum_file(uuid, text, integer, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_begin_tutor_curriculum_deletion(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_finish_tutor_curriculum_deletion(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_reuse_tutor_curriculum_file(uuid, text, integer, integer, text) to authenticated;
grant execute on function public.admin_begin_tutor_curriculum_deletion(uuid) to authenticated;
grant execute on function public.admin_finish_tutor_curriculum_deletion(uuid, text) to authenticated;
