-- 089: Prepare/status completeness by per-page live coverage.
-- For every PDF page 1..totalPdfPages, coverage is prepared draft text,
-- retained sibling approved text, or a visually confirmed blank page.
-- Do not use distinct-count >= total.
--
-- empty:N (pdf-extract.ts) means “no selectable text” only. It does not clear gaps.
-- Staff must record a visual blank confirmation, or recover text (extract/OCR) into
-- prepared/approved sections. Fully scanned PDFs fail as "scanned" and never emit empty notes.
-- Apply after 088. Does not mutate hosted documents.

-- ---------------------------------------------------------------------------
-- Recorded visual blank confirmations (not empty:N).
-- ---------------------------------------------------------------------------
create table if not exists public.tutor_curriculum_blank_confirmations (
  curriculum_file_id uuid not null references public.tutor_curriculum_files (id) on delete cascade,
  page integer not null check (page >= 1),
  original_id uuid references public.tutor_knowledge_originals (id) on delete set null,
  confirmed_by uuid not null references auth.users (id),
  confirmed_at timestamptz not null default now(),
  primary key (curriculum_file_id, page)
);

create index if not exists tutor_curriculum_blank_confirmations_file_idx
  on public.tutor_curriculum_blank_confirmations (curriculum_file_id);

alter table public.tutor_curriculum_blank_confirmations enable row level security;

revoke all on table public.tutor_curriculum_blank_confirmations from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Containment treats verified blankPages as covering (not approved text).
-- ---------------------------------------------------------------------------
create or replace function public.tutor_coverage_pages_contain(
  p_outer jsonb,
  p_inner jsonb
)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select case
    when p_inner is null or pg_catalog.jsonb_typeof(p_inner -> 'pages') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p_inner -> 'pages') = 0
      then true
    when p_outer is null or pg_catalog.jsonb_typeof(p_outer -> 'pages') is distinct from 'array'
      then false
    else not exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_inner -> 'pages') as inner_page(value)
      where not (
        coalesce(p_outer -> 'pages', '[]'::jsonb) @> pg_catalog.to_jsonb(inner_page.value)
        or coalesce(p_outer -> 'blankPages', '[]'::jsonb) @> pg_catalog.to_jsonb(inner_page.value)
        or coalesce(p_inner -> 'blankPages', '[]'::jsonb) @> pg_catalog.to_jsonb(inner_page.value)
      )
    )
  end;
$fn$;

revoke all on function public.tutor_coverage_pages_contain(jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Pages with validated empty:N (no selectable text). Still unresolved gaps
-- until visually confirmed or content is recovered.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_document_empty_text_pages(
  p_curriculum_file_id uuid
)
returns integer[]
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_total integer := null;
  v_empty integer[] := array[]::integer[];
  v_rec record;
  v_note text;
  v_page integer;
begin
  if p_curriculum_file_id is null then
    return array[]::integer[];
  end if;

  select f.page_count into v_total
  from public.tutor_curriculum_files f
  where f.id = p_curriculum_file_id;

  if v_total is null or v_total < 1 then
    return array[]::integer[];
  end if;

  for v_rec in
    select o.range_start, o.range_end, o.extraction_notes
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = p_curriculum_file_id
      and o.range_start is not null
      and o.range_end is not null
      and o.extraction_notes is not null
  loop
    foreach v_note in array v_rec.extraction_notes loop
      if v_note ~ '^empty:[0-9]+$' then
        v_page := substring(v_note from 7)::integer;
        if v_page is not null
           and v_page >= 1
           and v_page <= v_total
           and v_page >= v_rec.range_start
           and v_page <= v_rec.range_end
           and not v_page = any (v_empty) then
          v_empty := v_empty || v_page;
        end if;
      end if;
    end loop;
  end loop;

  return v_empty;
end;
$fn$;

revoke all on function public.tutor_document_empty_text_pages(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Visually confirmed blank pages (recorded confirmations only).
-- ---------------------------------------------------------------------------
create or replace function public.tutor_document_verified_blank_pages(
  p_curriculum_file_id uuid
)
returns integer[]
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_total integer := null;
  v_empty integer[] := array[]::integer[];
  v_blank integer[] := array[]::integer[];
  v_page integer;
begin
  if p_curriculum_file_id is null then
    return array[]::integer[];
  end if;

  select f.page_count into v_total
  from public.tutor_curriculum_files f
  where f.id = p_curriculum_file_id;

  if v_total is null or v_total < 1 then
    return array[]::integer[];
  end if;

  v_empty := public.tutor_document_empty_text_pages(p_curriculum_file_id);

  for v_page in
    select c.page
    from public.tutor_curriculum_blank_confirmations c
    where c.curriculum_file_id = p_curriculum_file_id
    order by c.page
  loop
    -- Confirmation only counts when extraction recorded no selectable text for that page.
    if v_page = any (v_empty) and not v_page = any (v_blank) then
      v_blank := v_blank || v_page;
    end if;
  end loop;

  return v_blank;
end;
$fn$;

revoke all on function public.tutor_document_verified_blank_pages(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Staff records a visual blank confirmation for an empty:N page.
-- ---------------------------------------------------------------------------
create or replace function public.admin_confirm_tutor_pdf_blank_page(
  p_curriculum_file_id uuid,
  p_page integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_total integer;
  v_empty integer[];
  v_original uuid;
begin
  v_actor := public.tutor_knowledge_require('content.edit');

  if p_curriculum_file_id is null or p_page is null or p_page < 1 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select f.page_count into v_total
  from public.tutor_curriculum_files f
  where f.id = p_curriculum_file_id
  for share;

  if v_total is null then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_page > v_total then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_empty := public.tutor_document_empty_text_pages(p_curriculum_file_id);
  if not p_page = any (v_empty) then
    -- Only pages with recorded empty:N (no selectable text) can be confirmed blank.
    raise exception 'TUTOR_REVIEW' using errcode = 'P0001';
  end if;

  select o.id into v_original
  from public.tutor_knowledge_originals o
  where o.curriculum_file_id = p_curriculum_file_id
    and o.range_start is not null
    and o.range_end is not null
    and p_page between o.range_start and o.range_end
    and o.extraction_notes is not null
    and ('empty:' || p_page::text) = any (o.extraction_notes)
  order by o.created_at, o.id
  limit 1;

  insert into public.tutor_curriculum_blank_confirmations (
    curriculum_file_id, page, original_id, confirmed_by, confirmed_at
  ) values (
    p_curriculum_file_id, p_page, v_original, v_actor, now()
  )
  on conflict (curriculum_file_id, page) do update
    set confirmed_by = excluded.confirmed_by,
        confirmed_at = excluded.confirmed_at,
        original_id = coalesce(excluded.original_id, public.tutor_curriculum_blank_confirmations.original_id);

  return pg_catalog.jsonb_build_object(
    'curriculumFileId', p_curriculum_file_id,
    'page', p_page,
    'blankPages', to_jsonb(public.tutor_document_verified_blank_pages(p_curriculum_file_id)),
    'emptyPages', to_jsonb(v_empty)
  );
end;
$fn$;

revoke all on function public.admin_confirm_tutor_pdf_blank_page(uuid, integer)
  from public, anon, service_role;
grant execute on function public.admin_confirm_tutor_pdf_blank_page(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Approved coverage: text pages stay in pages[]; confirmed blanks separate.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_document_approved_coverage(
  p_curriculum_file_id uuid,
  p_source_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_page_count integer := null;
  v_base jsonb;
  v_blank integer[] := array[]::integer[];
  v_pages integer[] := array[]::integer[];
  v_blank_out integer[] := array[]::integer[];
  v_gaps integer[] := array[]::integer[];
  v_gap_json jsonb := '[]'::jsonb;
  v_p integer;
  v_gap_start integer := null;
  v_start integer := null;
  v_end integer := null;
  v_complete boolean := false;
begin
  if p_curriculum_file_id is not null then
    select f.page_count into v_page_count
    from public.tutor_curriculum_files f
    where f.id = p_curriculum_file_id;

    v_base := public.tutor_knowledge_page_coverage(
      (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'start', s.page_start,
            'end', coalesce(s.page_end, s.page_start)
          )
        ), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        join public.tutor_knowledge_versions v
          on v.source_id = o.source_id
         and v.status = 'approved'
        join public.tutor_knowledge_sections s
          on s.version_id = v.id
        where o.curriculum_file_id = p_curriculum_file_id
          and o.source_id is not null
      ),
      null::integer
    );
    v_blank := public.tutor_document_verified_blank_pages(p_curriculum_file_id);
  elsif p_source_id is null then
    return pg_catalog.jsonb_build_object(
      'start', null, 'end', null, 'pages', '[]'::jsonb, 'blankPages', '[]'::jsonb,
      'gaps', '[]'::jsonb, 'complete', false
    );
  else
    v_base := public.tutor_knowledge_page_coverage(
      (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'start', s.page_start,
            'end', coalesce(s.page_end, s.page_start)
          )
        ), '[]'::jsonb)
        from public.tutor_knowledge_versions v
        join public.tutor_knowledge_sections s on s.version_id = v.id
        where v.source_id = p_source_id
          and v.status = 'approved'
      ),
      null::integer
    );
  end if;

  select coalesce(array_agg((value)::integer order by (value)::integer), array[]::integer[])
    into v_pages
  from pg_catalog.jsonb_array_elements_text(coalesce(v_base -> 'pages', '[]'::jsonb)) as t(value);

  foreach v_p in array coalesce(v_blank, array[]::integer[]) loop
    if not v_p = any (v_pages) then
      v_blank_out := v_blank_out || v_p;
    end if;
  end loop;

  if v_page_count is not null and v_page_count > 0 then
    for v_p in 1..v_page_count loop
      if v_p = any (v_pages) or v_p = any (v_blank_out) then
        if v_gap_start is not null then
          v_gap_json := v_gap_json || pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('start', v_gap_start, 'end', v_p - 1)
          );
          v_gap_start := null;
        end if;
      else
        v_gaps := v_gaps || v_p;
        if v_gap_start is null then
          v_gap_start := v_p;
        end if;
      end if;
    end loop;
    if v_gap_start is not null then
      v_gap_json := v_gap_json || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('start', v_gap_start, 'end', v_page_count)
      );
    end if;
    v_complete := coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
      and (
        coalesce(pg_catalog.array_length(v_pages, 1), 0) > 0
        or coalesce(pg_catalog.array_length(v_blank_out, 1), 0) > 0
      );
  else
    v_gap_json := coalesce(v_base -> 'gaps', '[]'::jsonb);
    v_complete := coalesce((v_base ->> 'complete')::boolean, false);
  end if;

  if pg_catalog.array_length(v_pages, 1) is not null then
    select min(x), max(x) into v_start, v_end from unnest(v_pages) as x;
  end if;

  return pg_catalog.jsonb_build_object(
    'start', v_start,
    'end', v_end,
    'pages', to_jsonb(coalesce(v_pages, array[]::integer[])),
    'blankPages', to_jsonb(coalesce(v_blank_out, array[]::integer[])),
    'gaps', v_gap_json,
    'complete', v_complete
  );
end;
$fn$;

revoke all on function public.tutor_document_approved_coverage(uuid, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Prepared draft scope with per-page completeness (no count >= total).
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
  v_sibling_live integer[] := array[]::integer[];
  v_blank integer[] := array[]::integer[];
  v_empty integer[] := array[]::integer[];
  v_empty_open integer[] := array[]::integer[];
  v_extracted integer[] := array[]::integer[];
  v_gaps integer[] := array[]::integer[];
  v_new integer[] := array[]::integer[];
  v_unresolved_empty integer[] := array[]::integer[];
  v_p integer;
  v_rec record;
  v_note text;
  v_empty_page integer;
  v_source uuid;
  v_file uuid;
  v_total integer := null;
  v_start integer := null;
  v_end integer := null;
  v_extracted_complete boolean := false;
  v_complete_prepared boolean := false;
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
            if v_empty_page is null then
              continue;
            end if;
            if v_total is null
               or v_empty_page < 1
               or v_empty_page > v_total
               or v_empty_page < v_rec.range_start
               or v_empty_page > v_rec.range_end then
              if not v_empty_page = any (v_unresolved_empty) then
                v_unresolved_empty := v_unresolved_empty || v_empty_page;
              end if;
            end if;
          end if;
        end loop;
      end if;
    end loop;

    v_empty := public.tutor_document_empty_text_pages(v_file);
    v_blank := public.tutor_document_verified_blank_pages(v_file);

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
        if v_rec.source_id is distinct from v_source and not v_p = any (v_sibling_live) then
          v_sibling_live := v_sibling_live || v_p;
        end if;
      end loop;
    end loop;

    foreach v_p in array coalesce(v_empty, array[]::integer[]) loop
      if not v_p = any (v_blank)
         and not v_p = any (v_pages)
         and not v_p = any (v_sibling_live)
         and not v_p = any (v_empty_open) then
        v_empty_open := v_empty_open || v_p;
      end if;
    end loop;
  end if;

  -- Gaps: extracted pages not covered by prepared text, sibling live, or confirmed blank.
  -- empty:N alone does not clear a gap.
  if pg_catalog.array_length(v_extracted, 1) is not null then
    foreach v_p in array v_extracted loop
      if not v_p = any (v_pages)
         and not v_p = any (v_sibling_live)
         and not v_p = any (v_blank) then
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

  v_extracted_complete := coalesce(pg_catalog.array_length(v_gaps, 1), 0) = 0
    and (
      coalesce(pg_catalog.array_length(v_pages, 1), 0) > 0
      or coalesce(pg_catalog.array_length(v_sibling_live, 1), 0) > 0
      or coalesce(pg_catalog.array_length(v_blank, 1), 0) > 0
    )
    and coalesce(pg_catalog.array_length(v_extracted, 1), 0) > 0;

  if v_total is not null and v_total > 0 then
    v_complete_prepared := true;
    for v_p in 1..v_total loop
      if not v_p = any (v_pages)
         and not v_p = any (v_sibling_live)
         and not v_p = any (v_blank) then
        v_complete_prepared := false;
        exit;
      end if;
    end loop;
    if coalesce(pg_catalog.array_length(v_pages, 1), 0) = 0
       and coalesce(pg_catalog.array_length(v_sibling_live, 1), 0) = 0 then
      v_complete_prepared := false;
    end if;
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
    -- emptyPages: no selectable text, still needing confirm or OCR (not verified blanks).
    'emptyPages', to_jsonb(coalesce(v_empty_open, array[]::integer[])),
    'blankPages', to_jsonb(coalesce(v_blank, array[]::integer[])),
    'unresolvedEmptyNotes', to_jsonb(coalesce(v_unresolved_empty, array[]::integer[])),
    'newlyIncludedPages', to_jsonb(coalesce(v_new, array[]::integer[])),
    'gapPages', to_jsonb(coalesce(v_gaps, array[]::integer[])),
    'hasUnexplainedGaps', coalesce(pg_catalog.array_length(v_gaps, 1), 0) > 0,
    'extractedPreparedComplete', v_extracted_complete,
    'completePrepared', v_complete_prepared
  );
end;
$fn$;

revoke all on function public.tutor_document_draft_scope(uuid) from public, anon, authenticated, service_role;
