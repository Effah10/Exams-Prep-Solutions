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
-- Convert legacy label/text workspace keys to sectionLabel/bodyText without
-- replacing edited body content. Passes through already-normalized sections.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_workspace_sections_normalize(p_sections jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_row record;
  v_out jsonb := '[]'::jsonb;
  v_label text;
  v_body text;
  v_start integer;
  v_end integer;
begin
  if p_sections is null or pg_catalog.jsonb_typeof(p_sections) is distinct from 'array' then
    return '[]'::jsonb;
  end if;
  for v_row in
    select value as element, ordinality - 1 as idx
    from pg_catalog.jsonb_array_elements(p_sections) with ordinality
  loop
    if pg_catalog.jsonb_typeof(v_row.element) is distinct from 'object' then
      continue;
    end if;
    v_label := pg_catalog.btrim(coalesce(
      nullif(v_row.element ->> 'sectionLabel', ''),
      nullif(v_row.element ->> 'label', ''),
      ''
    ));
    v_body := pg_catalog.btrim(coalesce(
      nullif(v_row.element ->> 'bodyText', ''),
      nullif(v_row.element ->> 'text', ''),
      ''
    ));
    if v_label = '' or v_body = '' then
      continue;
    end if;
    v_start := nullif(v_row.element ->> 'pageStart', '')::integer;
    v_end := nullif(coalesce(v_row.element ->> 'pageEnd', v_row.element ->> 'pageStart'), '')::integer;
    v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sectionLabel', v_label,
      'pageStart', v_start,
      'pageEnd', v_end,
      'bodyText', v_body
    ));
  end loop;
  return v_out;
end;
$fn$;

revoke all on function public.tutor_workspace_sections_normalize(jsonb)
  from public, anon, authenticated, service_role;

-- Keep existing section bodies; append parsed pages that are not already covered.
create or replace function public.tutor_workspace_sections_top_up(p_existing jsonb, p_parsed jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_existing jsonb := public.tutor_workspace_sections_normalize(p_existing);
  v_parsed jsonb := public.tutor_workspace_sections_normalize(p_parsed);
  v_out jsonb := coalesce(v_existing, '[]'::jsonb);
  v_row record;
  v_cover record;
  v_start integer;
  v_end integer;
  v_p integer;
  v_hit boolean;
begin
  if v_parsed is null or pg_catalog.jsonb_array_length(v_parsed) < 1 then
    return v_out;
  end if;
  for v_row in
    select value as element
    from pg_catalog.jsonb_array_elements(v_parsed)
  loop
    v_start := nullif(v_row.element ->> 'pageStart', '')::integer;
    v_end := nullif(coalesce(v_row.element ->> 'pageEnd', v_row.element ->> 'pageStart'), '')::integer;
    if v_start is null then
      continue;
    end if;
    v_end := coalesce(v_end, v_start);
    v_hit := false;
    for v_p in v_start..v_end loop
      for v_cover in
        select
          nullif(value ->> 'pageStart', '')::integer as rs,
          nullif(coalesce(value ->> 'pageEnd', value ->> 'pageStart'), '')::integer as re
        from pg_catalog.jsonb_array_elements(v_out)
      loop
        if v_cover.rs is not null
           and v_p between v_cover.rs and coalesce(v_cover.re, v_cover.rs) then
          v_hit := true;
          exit;
        end if;
      end loop;
      if v_hit then
        exit;
      end if;
    end loop;
    if not v_hit then
      v_out := v_out || pg_catalog.jsonb_build_array(v_row.element);
    end if;
  end loop;
  return v_out;
end;
$fn$;

revoke all on function public.tutor_workspace_sections_top_up(jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Create empty workspaces or normalize legacy keys. Never forges
-- extraction_reviewed; stored hash always matches the persisted review flag.
-- Existing edited content is preserved (key conversion + top-up only).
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
  v_parsed jsonb;
  v_sections jsonb;
  v_hash text;
  v_reviewed boolean;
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
    -- Lock the workspace row before any normalize/update (LEFT JOIN cannot FOR UPDATE OF w).
    if v_row.workspace_id is not null then
      perform 1
      from public.tutor_knowledge_workspaces w
      where w.id = v_row.workspace_id
      for update;
    end if;
    v_parsed := public.tutor_pdf_extraction_sections(v_row.extraction_text);
    if v_row.workspace_id is null then
      if pg_catalog.jsonb_array_length(v_parsed) < 1 then
        continue;
      end if;
      -- New workspace from sealed extraction: review stays explicit (false).
      v_reviewed := false;
      v_hash := public.tutor_workspace_hash(
        'Curriculum extract',
        null::uuid,
        'teaching_explanation',
        'GH',
        'wassce',
        'shs',
        'en',
        'Client supplied learning material',
        null::text,
        null::text,
        v_parsed,
        v_reviewed
      );
      insert into public.tutor_knowledge_workspaces (
        original_id, created_by, document_title, subject_id, resource_kind,
        country_code, curriculum_code, level_code, language_code,
        provenance_label, provenance_note, source_uri, sections, extraction_reviewed, content_sha256
      ) values (
        v_row.original_id, v_actor,
        'Curriculum extract',
        null,
        'teaching_explanation',
        'GH',
        'wassce',
        'shs',
        'en',
        'Client supplied learning material',
        null,
        null,
        v_parsed,
        v_reviewed,
        v_hash
      );
      v_count := v_count + 1;
      continue;
    end if;

    -- Existing workspace: lock already held. Never replace edited content with
    -- raw extraction merely for legacy keys.
    if coalesce(pg_catalog.jsonb_array_length(v_row.workspace_sections), 0) < 1 then
      if pg_catalog.jsonb_array_length(v_parsed) < 1 then
        continue;
      end if;
      v_sections := v_parsed;
      v_reviewed := coalesce(v_row.extraction_reviewed, false);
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
        v_reviewed
      );
      update public.tutor_knowledge_workspaces
      set sections = v_sections,
          content_sha256 = v_hash
      where id = v_row.workspace_id
        and (
          sections is distinct from v_sections
          or content_sha256 is distinct from v_hash
        );
      if found then
        v_count := v_count + 1;
      end if;
      continue;
    end if;

    -- Normalize legacy keys and top up missing extraction pages without
    -- overwriting any page that already has workspace content.
    v_sections := public.tutor_workspace_sections_top_up(v_row.workspace_sections, v_parsed);
    if pg_catalog.jsonb_array_length(v_sections) < 1 then
      continue;
    end if;
    v_reviewed := coalesce(v_row.extraction_reviewed, false);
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
      v_reviewed
    );
    update public.tutor_knowledge_workspaces
    set sections = v_sections,
        content_sha256 = v_hash
    where id = v_row.workspace_id
      and (
        sections is distinct from v_sections
        or content_sha256 is distinct from v_hash
      );
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$fn$;

revoke all on function public.tutor_materialize_extraction_workspaces(uuid) from public, anon, service_role;
grant execute on function public.tutor_materialize_extraction_workspaces(uuid) to authenticated;

-- Repair may link under eps.tutor_original_relink without forging extraction_reviewed.
-- Ordinary promote still requires an explicit reviewed workspace.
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
      if pg_catalog.current_setting('eps.tutor_original_relink', true) is distinct from '1' then
        raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
      end if;
    end if;
    if new.mime_type = 'application/pdf'
       and old.source_id is null
       and new.source_id is not null
       and pg_catalog.current_setting('eps.tutor_original_relink', true) is distinct from '1'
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

  -- Gaps are missing extracted pages only (dropped content). Full-PDF completeness
  -- is tracked separately so explicitly accepted partial scope stays visible.
  if pg_catalog.array_length(v_extracted, 1) is not null then
    foreach v_p in array v_extracted loop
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
    -- All extracted pages are present in the prepared draft (partial scope OK).
    'extractedPreparedComplete', coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
      and coalesce(pg_catalog.array_length(v_pages, 1), 0) > 0
      and coalesce(pg_catalog.array_length(v_extracted, 1), 0) > 0,
    -- Full document completeness requires every stored PDF page. Unknown totals
    -- never imply completeness (matches 086 display rules).
    'completePrepared', v_total is not null
      and v_total > 0
      and coalesce(pg_catalog.array_length(v_pages, 1), 0) = v_total
      and coalesce(v_start, 0) = 1
      and coalesce(v_end, 0) = v_total
      and coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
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
    -- Materialize keeps extraction_reviewed explicit; repair links under
    -- eps.tutor_original_relink without forging that flag.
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
-- Revalidate: reuse 086 coverage + display status (sibling drafts, full PDF).
-- A lead source with only 40 of N pages approved must not report approved.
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
  v_row_status text := 'staged';
  v_doc_status text := null;
  v_has_draft boolean := false;
  v_has_approved boolean := false;
  v_pending_unlinked boolean := false;
  v_page_count integer := null;
  v_approved_coverage jsonb;
  v_extracted_coverage jsonb;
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
      if v_source_id is null then
        select o.source_id into v_source_id
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file_id
          and o.source_id is not null
        order by o.created_at, o.id
        limit 1;
      end if;
      select exists (
        select 1 from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file_id and o.source_id is null
      ) into v_pending_unlinked;
      -- Document-wide drafts: any sibling source on this PDF, not lead only.
      select exists (
        select 1
        from public.tutor_knowledge_originals o
        join public.tutor_knowledge_versions v
          on v.source_id = o.source_id
         and v.status = 'draft'
        where o.curriculum_file_id = v_file_id
          and o.source_id is not null
      ) into v_has_draft;
      select exists (
        select 1
        from public.tutor_knowledge_originals o
        join public.tutor_knowledge_versions v
          on v.source_id = o.source_id
         and v.status = 'approved'
        where o.curriculum_file_id = v_file_id
          and o.source_id is not null
      ) into v_has_approved;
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
    elsif v_source_id is not null then
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'draft'
      ) into v_has_draft;
      select exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = v_source_id and v.status = 'approved'
      ) into v_has_approved;
      v_extracted_coverage := public.tutor_knowledge_page_coverage(
        (
          select coalesce(pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'start', o.range_start,
              'end', coalesce(o.range_end, o.range_start)
            )
          ), '[]'::jsonb)
          from public.tutor_knowledge_originals o
          where o.source_id = v_source_id
            and o.range_start is not null
        ),
        null::integer
      );
    else
      v_extracted_coverage := pg_catalog.jsonb_build_object(
        'start', null, 'end', null, 'pages', '[]'::jsonb, 'gaps', '[]'::jsonb, 'complete', false
      );
    end if;

    v_approved_coverage := public.tutor_document_approved_coverage(v_file_id, v_source_id);
    v_has_draft := v_has_draft or v_pending_unlinked;
    if v_has_approved then
      v_row_status := 'approved';
    elsif v_has_draft then
      v_row_status := 'draft';
    elsif v_source_id is not null then
      v_row_status := 'draft';
    else
      v_row_status := 'staged';
    end if;
    v_doc_status := public.tutor_document_display_status(
      v_row_status,
      v_has_draft,
      v_approved_coverage,
      v_extracted_coverage,
      v_page_count
    );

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
      'approvedCoverage', v_approved_coverage,
      'extractedCoverage', v_extracted_coverage,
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
    v_file_id := v_file.id;
    v_page_count := v_file.page_count;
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
    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v
        on v.source_id = o.source_id
       and v.status = 'draft'
      where o.curriculum_file_id = v_file.id
        and o.source_id is not null
    ) into v_has_draft;
    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v
        on v.source_id = o.source_id
       and v.status = 'approved'
      where o.curriculum_file_id = v_file.id
        and o.source_id is not null
    ) into v_has_approved;
    v_extracted_coverage := public.tutor_knowledge_page_coverage(
      (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'start', o.range_start,
            'end', coalesce(o.range_end, o.range_start)
          )
        ), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file.id
          and o.range_start is not null
      ),
      v_page_count
    );
    v_approved_coverage := public.tutor_document_approved_coverage(v_file_id, v_source_id);
    v_has_draft := v_has_draft or v_pending_unlinked;
    if v_has_approved then
      v_row_status := 'approved';
    elsif v_has_draft then
      v_row_status := 'draft';
    else
      v_row_status := 'staged';
    end if;
    v_doc_status := public.tutor_document_display_status(
      v_row_status,
      v_has_draft,
      v_approved_coverage,
      v_extracted_coverage,
      v_page_count
    );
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
      'pendingUnlinked', v_pending_unlinked,
      'approvedCoverage', v_approved_coverage,
      'extractedCoverage', v_extracted_coverage
    );
  end if;

  return pg_catalog.jsonb_build_object('ok', false, 'code', 'invalid');
end;
$fn$;

revoke all on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.admin_revalidate_tutor_import_item(uuid, uuid, text) to authenticated;
