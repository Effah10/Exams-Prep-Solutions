-- 087: Materialize extraction workspaces before repair, refuse incomplete prepare,
-- expand prepared scope, and revalidate import rows with document status.
-- Apply after 086. Does not mutate hosted documents by itself.

-- ---------------------------------------------------------------------------
-- Parse --- pdf-page N --- extraction text into workspace-shaped sections.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_pdf_extraction_sections(p_text text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_lines text[];
  v_line text;
  v_page integer := null;
  v_buf text := '';
  v_sections jsonb := '[]'::jsonb;
  v_order integer := 0;
  v_body text;
  v_label text;
  v_heading text;
  v_marker text[];
begin
  if p_text is null or pg_catalog.btrim(p_text) = '' then
    return '[]'::jsonb;
  end if;
  v_lines := pg_catalog.string_to_array(pg_catalog.replace(p_text, E'\r\n', E'\n'), E'\n');
  foreach v_line in array v_lines loop
    v_marker := pg_catalog.regexp_match(pg_catalog.btrim(v_line), '^--- pdf-page ([1-9][0-9]{0,3}) ---$');
    if v_marker is not null then
      if v_page is not null then
        v_body := pg_catalog.btrim(v_buf);
        if v_body <> '' then
          -- PG `.` matches newlines; keep heading to the first line only.
          -- Emit workspace input keys (sectionLabel/bodyText) for clean_sections.
          v_heading := (pg_catalog.regexp_match(v_body, '^#\s+([^\n]+)'))[1];
          if v_heading is not null then
            v_label := pg_catalog.btrim(v_heading);
            v_body := pg_catalog.btrim(pg_catalog.regexp_replace(v_body, '^#\s+[^\n]+\n?', '', ''));
          else
            v_label := 'PDF page ' || v_page::text;
          end if;
          if v_body = '' then
            v_body := v_label;
          end if;
          if v_body <> '' and pg_catalog.char_length(v_label) >= 1 then
            v_sections := v_sections || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
              'sectionLabel', v_label,
              'pageStart', v_page,
              'pageEnd', v_page,
              'bodyText', v_body
            ));
            v_order := v_order + 1;
          end if;
        end if;
      end if;
      v_page := v_marker[1]::integer;
      v_buf := '';
    else
      if v_page is not null then
        v_buf := v_buf || v_line || E'\n';
      end if;
    end if;
  end loop;
  if v_page is not null then
    v_body := pg_catalog.btrim(v_buf);
    if v_body <> '' then
      -- PG `.` matches newlines; keep heading to the first line only.
      -- Emit workspace input keys (sectionLabel/bodyText) for clean_sections.
      v_heading := (pg_catalog.regexp_match(v_body, '^#\s+([^\n]+)'))[1];
      if v_heading is not null then
        v_label := pg_catalog.btrim(v_heading);
        v_body := pg_catalog.btrim(pg_catalog.regexp_replace(v_body, '^#\s+[^\n]+\n?', '', ''));
      else
        v_label := 'PDF page ' || v_page::text;
      end if;
      if v_body = '' then
        v_body := v_label;
      end if;
      if v_body <> '' and pg_catalog.char_length(v_label) >= 1 then
        v_sections := v_sections || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'sectionLabel', v_label,
          'pageStart', v_page,
          'pageEnd', v_page,
          'bodyText', v_body
        ));
      end if;
    end if;
  end if;
  return v_sections;
end;
$fn$;

revoke all on function public.tutor_pdf_extraction_sections(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Create or refill empty workspaces for unlinked originals that already have
-- extraction_text so repair can merge every pending range.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_materialize_extraction_workspaces(p_curriculum_file_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_row record;
  v_sections jsonb;
  v_hash text;
  v_count integer := 0;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  for v_row in
    select
      o.id as original_id,
      o.extraction_text,
      w.id as workspace_id,
      w.sections as workspace_sections,
      w.document_title,
      w.subject_id,
      w.resource_kind,
      w.country_code,
      w.curriculum_code,
      w.level_code,
      w.language_code,
      w.provenance_label,
      w.provenance_note,
      w.source_uri,
      w.extraction_reviewed,
      w.content_sha256
    from public.tutor_knowledge_originals o
    left join public.tutor_knowledge_workspaces w on w.original_id = o.id
    where o.curriculum_file_id = p_curriculum_file_id
      and o.source_id is null
      and o.extraction_text is not null
      and pg_catalog.btrim(o.extraction_text) <> ''
    for update of o
  loop
    v_sections := public.tutor_pdf_extraction_sections(v_row.extraction_text);
    if pg_catalog.jsonb_array_length(v_sections) < 1 then
      continue;
    end if;
    if v_row.workspace_id is null then
      v_hash := public.tutor_workspace_hash(
        coalesce(v_row.document_title, 'Curriculum extract'),
        v_row.subject_id,
        coalesce(v_row.resource_kind, 'teaching_explanation'),
        coalesce(v_row.country_code, 'GH'),
        coalesce(v_row.curriculum_code, 'wassce'),
        coalesce(v_row.level_code, 'shs'),
        coalesce(v_row.language_code, 'en'),
        coalesce(v_row.provenance_label, 'Client supplied learning material'),
        v_row.provenance_note,
        v_row.source_uri,
        v_sections,
        false
      );
      insert into public.tutor_knowledge_workspaces (
        original_id, created_by, document_title, subject_id, resource_kind,
        country_code, curriculum_code, level_code, language_code,
        provenance_label, provenance_note, source_uri, sections, extraction_reviewed, content_sha256
      ) values (
        v_row.original_id, v_actor,
        coalesce(v_row.document_title, 'Curriculum extract'),
        v_row.subject_id,
        coalesce(v_row.resource_kind, 'teaching_explanation'),
        coalesce(v_row.country_code, 'GH'),
        coalesce(v_row.curriculum_code, 'wassce'),
        coalesce(v_row.level_code, 'shs'),
        coalesce(v_row.language_code, 'en'),
        coalesce(v_row.provenance_label, 'Client supplied learning material'),
        v_row.provenance_note,
        v_row.source_uri,
        v_sections,
        -- Sealed extraction_text is entering the prepare acknowledgement gate.
        true,
        v_hash
      );
      v_count := v_count + 1;
    elsif coalesce(pg_catalog.jsonb_array_length(v_row.workspace_sections), 0) < 1
       or (v_row.workspace_sections -> 0 ->> 'sectionLabel') is null then
      -- Refill empty or legacy label/text workspaces so clean_sections can read them.
      v_hash := public.tutor_workspace_hash(
        coalesce(v_row.document_title, 'Curriculum extract'),
        v_row.subject_id,
        coalesce(v_row.resource_kind, 'teaching_explanation'),
        coalesce(v_row.country_code, 'GH'),
        coalesce(v_row.curriculum_code, 'wassce'),
        coalesce(v_row.level_code, 'shs'),
        coalesce(v_row.language_code, 'en'),
        coalesce(v_row.provenance_label, 'Client supplied learning material'),
        v_row.provenance_note,
        v_row.source_uri,
        v_sections,
        true
      );
      update public.tutor_knowledge_workspaces
      set sections = v_sections,
          extraction_reviewed = true,
          content_sha256 = v_hash
      where id = v_row.workspace_id;
      v_count := v_count + 1;
    elsif v_row.extraction_reviewed is not true then
      update public.tutor_knowledge_workspaces
      set extraction_reviewed = true
      where id = v_row.workspace_id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$fn$;

revoke all on function public.tutor_materialize_extraction_workspaces(uuid) from public, anon, service_role;
grant execute on function public.tutor_materialize_extraction_workspaces(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Prepared scope: actual page set, gaps, prior approved, newly included.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_document_draft_scope(p_version_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_pages integer[] := array[]::integer[];
  v_approved integer[] := array[]::integer[];
  v_extracted integer[] := array[]::integer[];
  v_gaps integer[] := array[]::integer[];
  v_new integer[] := array[]::integer[];
  v_p integer;
  v_rec record;
  v_source uuid;
  v_file uuid;
  v_total integer := null;
  v_start integer := null;
  v_end integer := null;
begin
  if p_version_id is null then
    return null;
  end if;

  select v.source_id into v_source
  from public.tutor_knowledge_versions v
  where v.id = p_version_id;

  for v_rec in
    select s.page_start, coalesce(s.page_end, s.page_start) as page_end
    from public.tutor_knowledge_sections s
    where s.version_id = p_version_id
      and s.page_start is not null
  loop
    for v_p in v_rec.page_start..v_rec.page_end loop
      if not v_p = any (v_pages) then
        v_pages := v_pages || v_p;
      end if;
    end loop;
  end loop;

  if pg_catalog.array_length(v_pages, 1) is not null then
    select min(x), max(x) into v_start, v_end from unnest(v_pages) as x;
  end if;

  select o.curriculum_file_id into v_file
  from public.tutor_knowledge_originals o
  where o.source_id = v_source
    and o.curriculum_file_id is not null
  order by o.created_at, o.id
  limit 1;

  if v_file is not null then
    select f.page_count into v_total
    from public.tutor_curriculum_files f
    where f.id = v_file;

    for v_rec in
      select o.range_start, o.range_end
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file
        and o.range_start is not null
        and o.range_end is not null
    loop
      for v_p in v_rec.range_start..v_rec.range_end loop
        if not v_p = any (v_extracted) then
          v_extracted := v_extracted || v_p;
        end if;
      end loop;
    end loop;

    for v_rec in
      select s.page_start, coalesce(s.page_end, s.page_start) as page_end
      from public.tutor_knowledge_versions av
      join public.tutor_knowledge_originals o
        on o.source_id = av.source_id
       and o.curriculum_file_id = v_file
      join public.tutor_knowledge_sections s on s.version_id = av.id
      where av.status = 'approved'
        and s.page_start is not null
    loop
      for v_p in v_rec.page_start..v_rec.page_end loop
        if not v_p = any (v_approved) then
          v_approved := v_approved || v_p;
        end if;
      end loop;
    end loop;
  end if;

  if pg_catalog.array_length(v_extracted, 1) is not null then
    foreach v_p in array v_extracted loop
      if not v_p = any (v_pages) then
        v_gaps := v_gaps || v_p;
      end if;
    end loop;
    -- Full-document PDF: any page in 1..total missing from prepared is also a gap
    -- when every PDF page was extracted (matches live fragmented complete uploads).
    if v_total is not null and v_total > 0
       and coalesce(pg_catalog.array_length(v_extracted, 1), 0) >= v_total then
      for v_p in 1..v_total loop
        if not v_p = any (v_pages) and not v_p = any (v_gaps) then
          v_gaps := v_gaps || v_p;
        end if;
      end loop;
    end if;
  elsif v_total is not null and v_total > 0 then
    for v_p in 1..v_total loop
      if not v_p = any (v_pages) then
        v_gaps := v_gaps || v_p;
      end if;
    end loop;
  end if;

  if pg_catalog.array_length(v_pages, 1) is not null then
    foreach v_p in array v_pages loop
      if not v_p = any (v_approved) then
        v_new := v_new || v_p;
      end if;
    end loop;
  end if;

  return pg_catalog.jsonb_build_object(
    'sectionCount', coalesce((
      select count(*)::integer from public.tutor_knowledge_sections s where s.version_id = p_version_id
    ), 0),
    'pageStart', v_start,
    'pageEnd', v_end,
    'pages', to_jsonb(coalesce(v_pages, array[]::integer[])),
    'totalPdfPages', v_total,
    'extractedPages', to_jsonb(coalesce(v_extracted, array[]::integer[])),
    'approvedPages', to_jsonb(coalesce(v_approved, array[]::integer[])),
    'newlyIncludedPages', to_jsonb(coalesce(v_new, array[]::integer[])),
    'gapPages', to_jsonb(coalesce(v_gaps, array[]::integer[])),
    'hasUnexplainedGaps', coalesce(pg_catalog.array_length(v_gaps, 1), 0) > 0,
    'completePrepared', coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
      and coalesce(pg_catalog.array_length(v_pages, 1), 0) > 0
  );
end;
$fn$;

revoke all on function public.tutor_document_draft_scope(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Prepare: materialize pending extraction workspaces, then refuse ready when
-- the prepared draft still has unexplained gaps against extracted ranges.
-- ---------------------------------------------------------------------------
create or replace function public.admin_prepare_tutor_document_approval(
  p_source_id uuid default null,
  p_curriculum_file_id uuid default null,
  p_expected_revision text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_source public.tutor_knowledge_sources%rowtype;
  v_file public.tutor_curriculum_files%rowtype;
  v_file_id uuid;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_approved public.tutor_knowledge_versions%rowtype;
  v_expected text := nullif(lower(btrim(coalesce(p_expected_revision, ''))), '');
  v_repair jsonb;
  v_needs_review boolean := false;
  v_conflicts jsonb := '[]'::jsonb;
  v_pending_unlinked boolean := false;
  v_pending_workspace boolean := false;
  v_sibling_draft boolean := false;
  v_coverage_pending boolean := false;
  v_extracted_pages integer[] := array[]::integer[];
  v_approved_pages integer[] := array[]::integer[];
  v_p integer;
  v_rec record;
  v_scope jsonb;
begin
  perform set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  perform v_actor;

  if p_source_id is null and p_curriculum_file_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  if p_curriculum_file_id is not null then
    v_file_id := p_curriculum_file_id;
  else
    select o.curriculum_file_id into v_file_id
    from public.tutor_knowledge_originals o
    where o.source_id = p_source_id
      and o.curriculum_file_id is not null
    order by o.created_at, o.id
    limit 1;
  end if;

  if v_file_id is not null then
    select * into v_file
    from public.tutor_curriculum_files
    where id = v_file_id
    for update;
    if not found or v_file.status is distinct from 'ready' then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
    -- Bring every extracted-but-unlinked range into a workspace before repair.
    -- Materialize also marks sealed workspaces reviewed so repair can link under
    -- the prepare acknowledgement gate (TUTOR_REVIEW otherwise rolls back the merge).
    perform public.tutor_materialize_extraction_workspaces(v_file_id);
  end if;

  if p_source_id is not null then
    select * into v_source
    from public.tutor_knowledge_sources
    where id = p_source_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
  elsif v_file_id is not null then
    select s.* into v_source
    from public.tutor_knowledge_originals o
    join public.tutor_knowledge_sources s on s.id = o.source_id
    where o.curriculum_file_id = v_file_id
      and o.source_id is not null
    order by
      exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = s.id and v.status = 'approved'
      ) desc,
      s.created_at,
      s.id
    limit 1
    for update of s;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
  end if;

  select * into v_draft
  from public.tutor_knowledge_versions
  where source_id = v_source.id
    and status = 'draft'
  for update;

  select * into v_approved
  from public.tutor_knowledge_versions
  where source_id = v_source.id
    and status = 'approved'
  for update;

  if v_file_id is not null then
    select exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.source_id is null
    ) into v_pending_unlinked;

    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_workspaces w on w.original_id = o.id
      where o.curriculum_file_id = v_file_id
        and o.source_id is null
    ) into v_pending_workspace;

    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v on v.source_id = o.source_id and v.status = 'draft'
      where o.curriculum_file_id = v_file_id
        and o.source_id is not null
        and o.source_id is distinct from v_source.id
    ) into v_sibling_draft;

    for v_rec in
      select o.range_start, o.range_end
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.range_start is not null
        and o.range_end is not null
    loop
      for v_p in v_rec.range_start..v_rec.range_end loop
        if not v_p = any (v_extracted_pages) then
          v_extracted_pages := v_extracted_pages || v_p;
        end if;
      end loop;
    end loop;

    if v_approved.id is not null then
      for v_rec in
        select s.page_start, coalesce(s.page_end, s.page_start) as page_end
        from public.tutor_knowledge_sections s
        where s.version_id = v_approved.id
          and s.page_start is not null
      loop
        for v_p in v_rec.page_start..v_rec.page_end loop
          if not v_p = any (v_approved_pages) then
            v_approved_pages := v_approved_pages || v_p;
          end if;
        end loop;
      end loop;
    end if;

    -- Also count approved pages on sibling sources for the same curriculum file.
    for v_rec in
      select s.page_start, coalesce(s.page_end, s.page_start) as page_end
      from public.tutor_knowledge_versions av
      join public.tutor_knowledge_originals o
        on o.source_id = av.source_id
       and o.curriculum_file_id = v_file_id
      join public.tutor_knowledge_sections s on s.version_id = av.id
      where av.status = 'approved'
        and s.page_start is not null
    loop
      for v_p in v_rec.page_start..v_rec.page_end loop
        if not v_p = any (v_approved_pages) then
          v_approved_pages := v_approved_pages || v_p;
        end if;
      end loop;
    end loop;

    if pg_catalog.array_length(v_extracted_pages, 1) is not null then
      foreach v_p in array v_extracted_pages loop
        if not v_p = any (v_approved_pages) then
          v_coverage_pending := true;
          exit;
        end if;
      end loop;
    end if;
    if not v_coverage_pending
       and v_file.page_count is not null
       and v_file.page_count > 0
       and (
         pg_catalog.array_length(v_approved_pages, 1) is null
         or pg_catalog.array_length(v_approved_pages, 1) < v_file.page_count
       ) then
      v_coverage_pending := true;
    end if;
  end if;

  if v_draft.id is null
     and v_approved.id is not null
     and not v_pending_unlinked
     and not v_pending_workspace
     and not v_sibling_draft
     and not v_coverage_pending then
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_approved.id,
      'versionNumber', v_approved.version_number,
      'contentSha256', v_approved.content_sha256,
      'status', 'approved',
      'outcome', 'already_approved',
      'curriculumFileId', v_file_id,
      'prepared', false,
      'scope', public.tutor_document_draft_scope(v_approved.id)
    );
  end if;

  if v_file_id is not null then
    v_repair := public.admin_repair_tutor_curriculum_document(v_file_id, v_source.id);
    v_needs_review := coalesce((v_repair ->> 'needsManualReview')::boolean, false);
    v_conflicts := coalesce(v_repair -> 'conflicts', '[]'::jsonb);
    if v_needs_review or jsonb_array_length(v_conflicts) > 0 then
      return jsonb_build_object(
        'sourceId', v_source.id,
        'curriculumFileId', v_file_id,
        'status', 'blocked',
        'outcome', 'needs_review',
        'needsManualReview', true,
        'conflicts', v_conflicts,
        'repair', v_repair,
        'scope', case
          when (v_repair ->> 'draftVersionId') is not null
            then public.tutor_document_draft_scope((v_repair ->> 'draftVersionId')::uuid)
          else null
        end
      );
    end if;

    select * into v_source
    from public.tutor_knowledge_sources
    where id = v_source.id
    for update;

    select * into v_draft
    from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status = 'draft'
    for update;

    select * into v_approved
    from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status = 'approved'
    for update;

    select exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.source_id is null
    ) into v_pending_unlinked;

    -- Recompute coverage pending after repair using union of approved pages.
    v_approved_pages := array[]::integer[];
    v_extracted_pages := array[]::integer[];
    v_coverage_pending := false;
    for v_rec in
      select o.range_start, o.range_end
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.range_start is not null
        and o.range_end is not null
    loop
      for v_p in v_rec.range_start..v_rec.range_end loop
        if not v_p = any (v_extracted_pages) then
          v_extracted_pages := v_extracted_pages || v_p;
        end if;
      end loop;
    end loop;
    for v_rec in
      select s.page_start, coalesce(s.page_end, s.page_start) as page_end
      from public.tutor_knowledge_versions av
      join public.tutor_knowledge_originals o
        on o.source_id = av.source_id
       and o.curriculum_file_id = v_file_id
      join public.tutor_knowledge_sections s on s.version_id = av.id
      where av.status = 'approved'
        and s.page_start is not null
    loop
      for v_p in v_rec.page_start..v_rec.page_end loop
        if not v_p = any (v_approved_pages) then
          v_approved_pages := v_approved_pages || v_p;
        end if;
      end loop;
    end loop;
    if pg_catalog.array_length(v_extracted_pages, 1) is not null then
      foreach v_p in array v_extracted_pages loop
        if not v_p = any (v_approved_pages) then
          v_coverage_pending := true;
          exit;
        end if;
      end loop;
    end if;

    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v on v.source_id = o.source_id and v.status = 'draft'
      where o.curriculum_file_id = v_file_id
        and o.source_id is not null
        and o.source_id is distinct from v_source.id
    ) into v_sibling_draft;

    if v_draft.id is null
       and v_approved.id is not null
       and not v_pending_unlinked
       and not v_sibling_draft
       and not v_coverage_pending then
      return jsonb_build_object(
        'sourceId', v_source.id,
        'versionId', v_approved.id,
        'versionNumber', v_approved.version_number,
        'contentSha256', v_approved.content_sha256,
        'status', 'approved',
        'outcome', 'already_approved',
        'curriculumFileId', v_file_id,
        'prepared', false,
        'scope', public.tutor_document_draft_scope(v_approved.id)
      );
    end if;
  end if;

  if v_draft.id is null then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_scope := public.tutor_document_draft_scope(v_draft.id);

  -- Do not offer complete-document acknowledgement when prepared content still
  -- omits extracted ranges. Conflicts already returned above.
  if coalesce((v_scope ->> 'hasUnexplainedGaps')::boolean, false) then
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_draft.id,
      'versionNumber', v_draft.version_number,
      'contentSha256', v_draft.content_sha256,
      'status', 'blocked',
      'outcome', 'incomplete_prepare',
      'curriculumFileId', v_file_id,
      'prepared', true,
      'requiresAcknowledgement', false,
      'scope', v_scope,
      'hasApprovedPredecessor', v_approved.id is not null,
      'conflicts', '[]'::jsonb
    );
  end if;

  if v_expected is null
     or (
       v_draft.content_sha256 is distinct from v_expected
       and public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_expected
     ) then
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_draft.id,
      'versionNumber', v_draft.version_number,
      'contentSha256', v_draft.content_sha256,
      'status', 'draft',
      'outcome', 'revision_changed',
      'curriculumFileId', v_file_id,
      'prepared', true,
      'requiresAcknowledgement', true,
      'scope', v_scope,
      'hasApprovedPredecessor', v_approved.id is not null
    );
  end if;

  return jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_draft.id,
    'versionNumber', v_draft.version_number,
    'contentSha256', v_draft.content_sha256,
    'status', 'draft',
    'outcome', 'ready',
    'curriculumFileId', v_file_id,
    'prepared', true,
    'requiresAcknowledgement', false,
    'hasApprovedPredecessor', v_approved.id is not null,
    'scope', v_scope
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_prepare_tutor_document_approval(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.admin_prepare_tutor_document_approval(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Revalidate: include pageCount + documentStatus so the import queue can leave Ready.
-- ---------------------------------------------------------------------------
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
  v_file_id uuid;
  v_source_id uuid;
  v_doc_status text := null;
  v_has_draft boolean := false;
  v_has_approved boolean := false;
  v_pending_unlinked boolean := false;
  v_page_count integer := null;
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
    v_file_id := v_original.curriculum_file_id;
    v_source_id := v_original.source_id;
    if v_file_id is not null then
      select f.page_count into v_page_count from public.tutor_curriculum_files f where f.id = v_file_id;
    end if;
    if v_source_id is not null then
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'draft'
      ) into v_has_draft;
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'approved'
      ) into v_has_approved;
    end if;
    if v_file_id is not null then
      select exists (
        select 1 from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file_id and o.source_id is null
      ) into v_pending_unlinked;
      -- Prefer any linked source on the file when this original is already linked.
      if v_source_id is null then
        select o.source_id into v_source_id
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file_id
          and o.source_id is not null
        order by o.created_at, o.id
        limit 1;
      end if;
    end if;
    if v_source_id is not null and v_has_approved and not v_has_draft and not v_pending_unlinked then
      v_doc_status := 'approved';
    elsif v_source_id is not null and v_has_approved and (v_has_draft or v_pending_unlinked) then
      v_doc_status := 'mixed';
    elsif v_source_id is not null and v_has_draft then
      v_doc_status := 'draft';
    elsif v_source_id is not null then
      v_doc_status := 'linked';
    else
      v_doc_status := 'staged';
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'kind', 'original',
      'originalId', v_original.id,
      'curriculumFileId', v_file_id,
      'sourceId', v_source_id,
      'contentSha256', v_original.content_sha256,
      'rangeStart', v_original.range_start,
      'rangeEnd', v_original.range_end,
      'pageCount', v_page_count,
      'documentStatus', v_doc_status,
      'hasDraft', v_has_draft,
      'hasApproved', v_has_approved,
      'pendingUnlinked', v_pending_unlinked,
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
    select o.source_id into v_source_id
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_file.id
      and o.source_id is not null
    order by o.created_at, o.id
    limit 1;
    select exists (
      select 1 from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file.id and o.source_id is null
    ) into v_pending_unlinked;
    if v_source_id is not null then
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'draft'
      ) into v_has_draft;
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'approved'
      ) into v_has_approved;
    end if;
    if v_source_id is not null and v_has_approved and not v_has_draft and not v_pending_unlinked then
      v_doc_status := 'approved';
    elsif v_source_id is not null and v_has_approved then
      v_doc_status := 'mixed';
    elsif v_source_id is not null then
      v_doc_status := 'draft';
    else
      v_doc_status := 'staged';
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'kind', 'curriculum',
      'curriculumFileId', v_file.id,
      'sourceId', v_source_id,
      'contentSha256', v_file.content_sha256,
      'pageCount', v_file.page_count,
      'byteSize', v_file.byte_size,
      'filename', v_file.filename,
      'documentStatus', v_doc_status,
      'hasDraft', v_has_draft,
      'hasApproved', v_has_approved,
      'pendingUnlinked', v_pending_unlinked
    );
  end if;

  return pg_catalog.jsonb_build_object('ok', false, 'code', 'invalid');
end;
$fn$;

revoke all on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) to authenticated;
