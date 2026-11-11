-- 089: Prepare completeness counts content that remains live after approval.
-- Sibling approved pages stay on their sources (not superseded) and are not gaps.
-- Genuinely blank extracted pages (empty:N notes) are not unexplained gaps.
-- Apply after 088. Does not mutate hosted documents.

create or replace function public.tutor_document_draft_scope(p_version_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_pages integer[] := array[]::integer[];
  v_approved integer[] := array[]::integer[];
  v_sibling_live integer[] := array[]::integer[];
  v_empty integer[] := array[]::integer[];
  v_extracted integer[] := array[]::integer[];
  v_gaps integer[] := array[]::integer[];
  v_new integer[] := array[]::integer[];
  v_p integer;
  v_rec record;
  v_note text;
  v_empty_page integer;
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
      select o.range_start, o.range_end, o.extraction_notes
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
      if v_rec.extraction_notes is not null then
        foreach v_note in array v_rec.extraction_notes loop
          if v_note ~ '^empty:[0-9]+$' then
            v_empty_page := substring(v_note from 7)::integer;
            if v_empty_page is not null and not v_empty_page = any (v_empty) then
              v_empty := v_empty || v_empty_page;
            end if;
          end if;
        end loop;
      end if;
    end loop;

    -- All approved pages on this PDF (display / previously-approved counts).
    for v_rec in
      select s.page_start, coalesce(s.page_end, s.page_start) as page_end, av.source_id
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
        -- Sibling approved sources are not superseded by this draft approval.
        if v_rec.source_id is distinct from v_source and not v_p = any (v_sibling_live) then
          v_sibling_live := v_sibling_live || v_p;
        end if;
      end loop;
    end loop;
  end if;

  -- Unexplained gaps: extracted pages that would disappear after approval.
  -- Covered when present in the prepared draft, retained on a sibling approved
  -- source, or recorded as a genuinely blank PDF page (empty:N).
  if pg_catalog.array_length(v_extracted, 1) is not null then
    foreach v_p in array v_extracted loop
      if not v_p = any (v_pages)
         and not v_p = any (v_sibling_live)
         and not v_p = any (v_empty) then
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
    'siblingLivePages', to_jsonb(coalesce(v_sibling_live, array[]::integer[])),
    'emptyPages', to_jsonb(coalesce(v_empty, array[]::integer[])),
    'newlyIncludedPages', to_jsonb(coalesce(v_new, array[]::integer[])),
    'gapPages', to_jsonb(coalesce(v_gaps, array[]::integer[])),
    'hasUnexplainedGaps', coalesce(pg_catalog.array_length(v_gaps, 1), 0) > 0,
    'extractedPreparedComplete', coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
      and (
        coalesce(pg_catalog.array_length(v_pages, 1), 0) > 0
        or coalesce(pg_catalog.array_length(v_sibling_live, 1), 0) > 0
      )
      and coalesce(pg_catalog.array_length(v_extracted, 1), 0) > 0,
    'completePrepared', v_total is not null
      and v_total > 0
      and coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
      and (
        select count(distinct p)::integer
        from unnest(
          coalesce(v_pages, array[]::integer[])
          || coalesce(v_sibling_live, array[]::integer[])
          || coalesce(v_empty, array[]::integer[])
        ) as p
      ) >= v_total
  );
end;
$fn$;

revoke all on function public.tutor_document_draft_scope(uuid) from public, anon, authenticated, service_role;
