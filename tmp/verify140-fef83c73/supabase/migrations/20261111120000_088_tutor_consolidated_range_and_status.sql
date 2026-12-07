-- 088: Document-level extracted coverage for consolidated curriculum drafts,
-- and 086 document status on admin_find_tutor_source for the editor.
-- Apply after 087. Does not mutate hosted documents.

-- ---------------------------------------------------------------------------
-- Extend find so the editor can show the same document status as the list.
-- ---------------------------------------------------------------------------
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
  v_file_id uuid;
  v_page_count integer := null;
  v_approved_coverage jsonb;
  v_extracted_coverage jsonb;
  v_has_draft boolean := false;
  v_row_status text := 'staged';
  v_document_status text;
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
  select id, filename, content_sha256, byte_size, curriculum_file_id
    into v_original_id, v_filename, v_sha, v_bytes, v_file_id
  from public.tutor_knowledge_originals
  where source_id = v_source.id
  order by created_at desc
  limit 1;

  if v_file_id is null then
    select o.curriculum_file_id into v_file_id
    from public.tutor_knowledge_originals o
    where o.source_id = v_source.id
      and o.curriculum_file_id is not null
    order by o.created_at, o.id
    limit 1;
  end if;

  if v_file_id is not null then
    select f.page_count into v_page_count
    from public.tutor_curriculum_files f
    where f.id = v_file_id;
    -- Document-wide draft: any sibling on this PDF, not lead source only.
    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v
        on v.source_id = o.source_id
       and v.status = 'draft'
      where o.curriculum_file_id = v_file_id
        and o.source_id is not null
    ) into v_has_draft;
    v_extracted_coverage := public.tutor_knowledge_page_coverage(
      (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'start', o.range_start,
            'end', coalesce(o.range_end, o.range_start)
          )
        ), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file_id
          and o.range_start is not null
      ),
      v_page_count
    );
  else
    v_has_draft := v_draft_id is not null;
    v_extracted_coverage := public.tutor_knowledge_page_coverage(
      (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'start', o.range_start,
            'end', coalesce(o.range_end, o.range_start)
          )
        ), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        where o.source_id = v_source.id
          and o.range_start is not null
      ),
      null::integer
    );
  end if;

  v_has_draft := v_has_draft or v_draft_id is not null
    or exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.source_id is null
    );
  v_approved_coverage := public.tutor_document_approved_coverage(v_file_id, v_source.id);
  if v_approved_id is not null then
    v_row_status := 'approved';
  elsif v_draft_id is not null then
    v_row_status := 'draft';
  elsif v_withdrawn_id is not null then
    v_row_status := 'withdrawn';
  else
    v_row_status := 'staged';
  end if;
  v_document_status := public.tutor_document_display_status(
    v_row_status,
    v_has_draft,
    v_approved_coverage,
    v_extracted_coverage,
    v_page_count
  );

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
    'originalByteSize', v_bytes,
    'curriculumFileId', v_file_id,
    'pageCount', v_page_count,
    'documentStatus', v_document_status,
    'approvedCoverage', v_approved_coverage,
    'extractedCoverage', v_extracted_coverage,
    'approvedPageCount', coalesce(pg_catalog.jsonb_array_length(v_approved_coverage -> 'pages'), 0),
    'extractedPageCount', coalesce(pg_catalog.jsonb_array_length(v_extracted_coverage -> 'pages'), 0)
  );
end;
$fn$;

revoke all on function public.admin_find_tutor_source(uuid) from public, anon, service_role;
grant execute on function public.admin_find_tutor_source(uuid) to authenticated;
