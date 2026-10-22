-- 055 Tutor source list pages. Requires the applied 054.
--
-- Replaces the eight-argument admin_list_tutor_knowledge with one function
-- that accepts a page size and offset and returns the real total. Existing
-- rows are not changed. Other desk functions and their grants stay as 054
-- left them.
--
-- The eight-argument function is dropped before the new one is created.
-- Leaving both in place would make an eight-argument call ambiguous, because
-- the two new arguments have defaults.
--
-- Pages are ordered by title or filename, then by source id, or by original
-- id when the file is not linked yet. The same order is used to choose the
-- page and to build the JSON array. The latest linked file is the newest
-- created_at, then the greatest id.

drop function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text);

create function public.admin_list_tutor_knowledge(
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
      id, source_id, filename, content_sha256, byte_size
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
          coalesce(source_id, original_id) as sort_id,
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
            'originalByteSize', original_bytes
          ) as payload
        from filtered
        order by coalesce(document_title, original_filename), coalesce(source_id, original_id)
        offset v_offset
        limit v_limit
      ) page
    ), '[]'::jsonb)
  into v_total, v_items;

  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end;
$fn$;

revoke all on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer) from public, anon, service_role;
grant execute on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer) to authenticated;
