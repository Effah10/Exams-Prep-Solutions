-- 062 Accept short publisher names such as NaCCA and WAEC.
-- Requires 061. Does not edit 053-061.
-- A required publisher is trimmed, then 2 to 300 characters. Blank stays invalid.
-- Incomplete drafts may still omit the publisher. Approved text stays frozen.

do $prov$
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
    and rel.relname = 'tutor_knowledge_versions'
    and con.contype = 'c'
    and pg_catalog.pg_get_constraintdef(con.oid) like '%provenance_label%'
    and pg_catalog.pg_get_constraintdef(con.oid) like '%8%'
    and pg_catalog.pg_get_constraintdef(con.oid) like '%300%';
  if v_count is distinct from 1 then
    raise exception 'TUTOR_INVALID provenance length constraint was not found exactly once'
      using errcode = 'P0001';
  end if;
  execute format('alter table public.tutor_knowledge_versions drop constraint %I', v_name);
end
$prov$;

alter table public.tutor_knowledge_versions
  add constraint tutor_knowledge_versions_provenance_label_check
  check (char_length(btrim(provenance_label)) between 2 and 300);

-- Same draft save as 061. The only change is the trimmed publisher length.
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
