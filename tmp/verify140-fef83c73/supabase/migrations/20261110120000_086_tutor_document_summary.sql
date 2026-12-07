-- 086 Authoritative tutor document coverage and status for list/editor.
-- Requires 085. Forward-only. Does not rewrite 083–085 and does not mutate
-- production document rows. Fixes approved coverage to union every approved
-- version linked to the curriculum PDF (or source), fragment status from
-- actual page coverage, document-wide draft detection, PDF page-count
-- containment for completeness, and retention of manual sources without
-- originals. Helper RPCs stay internal (no authenticated EXECUTE).

-- ---------------------------------------------------------------------------
-- Union of approved section page ranges for one logical document.
-- Internal helper: called only from SECURITY DEFINER admin RPCs.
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
  v_page_count integer;
begin
  if p_curriculum_file_id is not null then
    select f.page_count into v_page_count
    from public.tutor_curriculum_files f
    where f.id = p_curriculum_file_id;

    return public.tutor_knowledge_page_coverage(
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
      v_page_count
    );
  end if;

  if p_source_id is null then
    return pg_catalog.jsonb_build_object(
      'start', null, 'end', null, 'pages', '[]'::jsonb, 'gaps', '[]'::jsonb, 'complete', false
    );
  end if;

  return public.tutor_knowledge_page_coverage(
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
end;
$fn$;

revoke all on function public.tutor_document_approved_coverage(uuid, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- True when every page in the inner coverage is present in the outer coverage.
-- Equal array lengths alone are not enough.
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
      where not (coalesce(p_outer -> 'pages', '[]'::jsonb) @> pg_catalog.to_jsonb(inner_page.value))
    )
  end;
$fn$;

revoke all on function public.tutor_coverage_pages_contain(jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fragment label from coverage of that range (not sibling approval).
-- Internal helper.
-- ---------------------------------------------------------------------------

create or replace function public.tutor_fragment_coverage_status(
  p_range_start integer,
  p_range_end integer,
  p_source_id uuid,
  p_curriculum_file_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_coverage jsonb;
  v_pages jsonb;
  v_start integer;
  v_end integer;
  v_page integer;
  v_covered integer := 0;
  v_total integer := 0;
begin
  if p_source_id is null then
    return 'staged';
  end if;

  v_start := p_range_start;
  v_end := coalesce(p_range_end, p_range_start);
  if v_start is null or v_end is null or v_end < v_start then
    if exists (
      select 1 from public.tutor_knowledge_versions v
      where v.source_id = p_source_id and v.status = 'approved'
    ) then
      return 'approved';
    end if;
    if exists (
      select 1 from public.tutor_knowledge_versions v
      where v.source_id = p_source_id and v.status = 'draft'
    ) then
      return 'draft';
    end if;
    return 'staged';
  end if;

  v_coverage := public.tutor_document_approved_coverage(p_curriculum_file_id, p_source_id);
  v_pages := coalesce(v_coverage -> 'pages', '[]'::jsonb);

  for v_page in v_start..v_end loop
    v_total := v_total + 1;
    if v_pages @> pg_catalog.to_jsonb(v_page) then
      v_covered := v_covered + 1;
    end if;
  end loop;

  if v_total > 0 and v_covered = v_total then
    return 'approved';
  end if;
  if exists (
    select 1 from public.tutor_knowledge_versions v
    where v.source_id = p_source_id and v.status = 'draft'
  ) then
    return 'draft';
  end if;
  if v_covered > 0 then
    return 'draft';
  end if;
  return 'staged';
end;
$fn$;

revoke all on function public.tutor_fragment_coverage_status(integer, integer, uuid, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Document display status: page-set containment + stored PDF page count.
-- Pending drafts are document-wide (any sibling), not lead-source only.
-- Unknown page totals never imply completeness.
-- ---------------------------------------------------------------------------

drop function if exists public.tutor_document_display_status(text, uuid, jsonb, jsonb);

create or replace function public.tutor_document_display_status(
  p_row_status text,
  p_has_pending_draft boolean,
  p_approved_coverage jsonb,
  p_extracted_coverage jsonb,
  p_page_count integer default null
)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select case
    when p_row_status = 'withdrawn' and coalesce(p_has_pending_draft, false) is not true
      and coalesce(pg_catalog.jsonb_array_length(p_approved_coverage -> 'pages'), 0) = 0
      then 'withdrawn'
    when coalesce(pg_catalog.jsonb_array_length(p_approved_coverage -> 'pages'), 0) = 0 then
      case
        -- Approved material without PDF page numbering still counts as approved.
        when p_row_status = 'approved' and coalesce(p_has_pending_draft, false) then 'approved_with_changes'
        when p_row_status = 'approved' then 'approved'
        when coalesce(p_has_pending_draft, false) then 'draft'
        when p_row_status in ('staged', 'draft', 'withdrawn') then p_row_status
        else 'staged'
      end
    -- Known PDF length: approved must cover every stored page, not merely match extracted count.
    when p_page_count is not null
      and p_page_count > 0
      and coalesce(p_approved_coverage ->> 'complete', 'false') is distinct from 'true'
      then 'mixed'
    -- Extracted pages that are not all approved remain partial.
    when coalesce(pg_catalog.jsonb_array_length(p_extracted_coverage -> 'pages'), 0) > 0
      and not public.tutor_coverage_pages_contain(p_approved_coverage, p_extracted_coverage)
      then 'mixed'
    when coalesce(p_has_pending_draft, false) then 'approved_with_changes'
    -- Full PDF coverage (complete=true) or approved material without a stored page total.
    when (
      p_page_count is not null
      and p_page_count > 0
      and coalesce(p_approved_coverage ->> 'complete', 'false') = 'true'
    )
      or (
        p_page_count is null
        and (
          coalesce(pg_catalog.jsonb_array_length(p_extracted_coverage -> 'pages'), 0) = 0
          or public.tutor_coverage_pages_contain(p_approved_coverage, p_extracted_coverage)
        )
      )
      then 'approved'
    else coalesce(nullif(p_row_status, ''), 'draft')
  end;
$fn$;

revoke all on function public.tutor_document_display_status(text, boolean, jsonb, jsonb, integer)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Refresh list RPC with document-wide coverage, draft detection, and filters.
-- ---------------------------------------------------------------------------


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
  p_offset integer default 0,
  p_sort text default 'newest'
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
  v_sort text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_sort, 'newest')));
  v_items jsonb;
  v_total integer;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  if pg_catalog.char_length(v_query) > 120
     or v_status not in ('', 'staged', 'draft', 'approved', 'withdrawn')
     or (v_kind <> '' and not public.tutor_resource_kind_allowed(v_kind))
     or v_sort not in ('newest', 'oldest', 'updated', 'title_asc', 'title_desc')
     or (v_country <> '' and v_country !~ '^[A-Z]{2}$')
     or (v_language <> '' and v_language not in ('en', 'fr', 'it'))
     or v_limit < 1 or v_limit > 100
     or v_offset < 0 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  with file_orig_agg as (
    select
      o.curriculum_file_id,
      pg_catalog.min(o.range_start) as coverage_start,
      pg_catalog.max(o.range_end) as coverage_end,
      count(*)::integer as range_count,
      pg_catalog.min(o.created_at) as uploaded_at
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id is not null
    group by o.curriculum_file_id
  ),
  linked_agg as (
    select
      o.source_id,
      pg_catalog.min(o.range_start) as coverage_start,
      pg_catalog.max(o.range_end) as coverage_end,
      count(*)::integer as range_count,
      pg_catalog.min(o.created_at) as uploaded_at
    from public.tutor_knowledge_originals o
    where o.source_id is not null
    group by o.source_id
  ),
  lead_original as (
    select distinct on (o.source_id)
      o.source_id,
      o.id as original_id,
      o.filename as original_filename,
      o.content_sha256 as original_sha,
      o.byte_size as original_bytes,
      o.range_start,
      o.range_end,
      o.curriculum_file_id
    from public.tutor_knowledge_originals o
    where o.source_id is not null
    order by o.source_id, o.range_start nulls last, o.id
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
      draft.created_at as draft_created_at,
      approved.id as approved_version_id,
      approved.version_number as approved_number,
      approved.approved_at as approved_at,
      lead.original_id,
      lead.original_filename,
      lead.original_sha,
      lead.original_bytes,
      case
        when draft.id is not null then 'draft'
        when approved.id is not null then 'approved'
        else 'withdrawn'
      end as status,
      coalesce(file_orig_agg.coverage_start, linked_agg.coverage_start, lead.range_start) as range_start,
      coalesce(file_orig_agg.coverage_end, linked_agg.coverage_end, lead.range_end) as range_end,
      lead.curriculum_file_id,
      coalesce(file_orig_agg.uploaded_at, linked_agg.uploaded_at, source.created_at) as uploaded_at,
      coalesce(file_orig_agg.range_count, linked_agg.range_count, 1) as range_count,
      'saved'::text as details,
      'source'::text as row_kind,
      false as mixed_metadata
    from public.tutor_knowledge_sources source
    left join public.tutor_knowledge_versions draft
      on draft.source_id = source.id and draft.status = 'draft'
    left join public.tutor_knowledge_versions approved
      on approved.source_id = source.id and approved.status = 'approved'
    left join linked_agg on linked_agg.source_id = source.id
    left join lead_original lead on lead.source_id = source.id
    left join file_orig_agg on file_orig_agg.curriculum_file_id = lead.curriculum_file_id
    where (
      exists (
        select 1 from public.tutor_knowledge_originals o where o.source_id = source.id
      )
      or exists (
        select 1 from public.tutor_knowledge_versions v
        where v.source_id = source.id
          and v.status in ('draft', 'approved')
      )
    )
    and not exists (
      select 1
      from public.tutor_knowledge_originals o1
      join public.tutor_knowledge_originals o2
        on o2.curriculum_file_id = o1.curriculum_file_id
       and o2.source_id is not null
       and o2.source_id is distinct from o1.source_id
      join public.tutor_knowledge_sources s2 on s2.id = o2.source_id
      left join public.tutor_knowledge_versions ap2
        on ap2.source_id = s2.id and ap2.status = 'approved'
      left join public.tutor_knowledge_versions dr2
        on dr2.source_id = s2.id and dr2.status = 'draft'
      left join public.tutor_knowledge_versions ap1
        on ap1.source_id = source.id and ap1.status = 'approved'
      left join public.tutor_knowledge_versions dr1
        on dr1.source_id = source.id and dr1.status = 'draft'
      where o1.source_id = source.id
        and o1.curriculum_file_id is not null
        and (
          (ap2.id is not null and ap1.id is null)
          or (
            ap2.id is not null and ap1.id is not null
            and (s2.created_at, s2.id) < (source.created_at, source.id)
          )
          or (
            ap2.id is null and ap1.id is null
            and dr2.id is not null and dr1.id is null
          )
          or (
            ap2.id is null and ap1.id is null
            and dr2.id is not null and dr1.id is not null
            and (s2.created_at, s2.id) < (source.created_at, source.id)
          )
          or (
            ap2.id is null and ap1.id is null
            and dr2.id is null and dr1.id is null
            and (s2.created_at, s2.id) < (source.created_at, source.id)
          )
        )
    )
  ),
  staged_lead_workspace as (
    select distinct on (o.curriculum_file_id)
      o.curriculum_file_id,
      o.id as lead_original_id,
      o.filename as lead_filename,
      o.content_sha256 as lead_sha,
      o.byte_size as lead_bytes,
      w.document_title as lead_document_title,
      w.country_code as lead_country_code,
      w.curriculum_code as lead_curriculum_code,
      w.subject_id as lead_subject_id,
      w.level_code as lead_level_code,
      w.language_code as lead_language_code,
      w.resource_kind as lead_resource_kind
    from public.tutor_knowledge_originals o
    left join public.tutor_knowledge_workspaces w on w.original_id = o.id
    where o.source_id is null
      and o.curriculum_file_id is not null
    order by o.curriculum_file_id, o.range_start nulls last, o.id
  ),
  staged_meta as (
    select
      o.curriculum_file_id,
      pg_catalog.bool_or(
        w.document_title is not null
        and w.document_title is distinct from lead.lead_document_title
      ) as mixed_title,
      pg_catalog.bool_or(
        w.country_code is not null and w.country_code is distinct from lead.lead_country_code
      ) as mixed_country,
      pg_catalog.bool_or(
        w.curriculum_code is not null and w.curriculum_code is distinct from lead.lead_curriculum_code
      ) as mixed_curriculum,
      pg_catalog.bool_or(
        w.subject_id is not null and w.subject_id is distinct from lead.lead_subject_id
      ) as mixed_subject,
      pg_catalog.bool_or(
        w.level_code is not null and w.level_code is distinct from lead.lead_level_code
      ) as mixed_level,
      pg_catalog.bool_or(
        w.language_code is not null and w.language_code is distinct from lead.lead_language_code
      ) as mixed_language,
      pg_catalog.bool_or(
        w.resource_kind is not null and w.resource_kind is distinct from lead.lead_resource_kind
      ) as mixed_kind
    from public.tutor_knowledge_originals o
    left join public.tutor_knowledge_workspaces w on w.original_id = o.id
    join staged_lead_workspace lead on lead.curriculum_file_id = o.curriculum_file_id
    where o.source_id is null
    group by
      o.curriculum_file_id,
      lead.lead_document_title,
      lead.lead_country_code,
      lead.lead_curriculum_code,
      lead.lead_subject_id,
      lead.lead_level_code,
      lead.lead_language_code,
      lead.lead_resource_kind
  ),
  staged_curriculum as (
    select
      null::uuid as source_id,
      case when meta.mixed_title then null else lead.lead_document_title end as document_title,
      case when meta.mixed_country then null else lead.lead_country_code end as country_code,
      case when meta.mixed_curriculum then null else lead.lead_curriculum_code end as curriculum_code,
      case when meta.mixed_subject then null else lead.lead_subject_id end as subject_id,
      case when meta.mixed_level then null else lead.lead_level_code end as level_code,
      case when meta.mixed_language then null else lead.lead_language_code end as language_code,
      case when meta.mixed_kind then null else lead.lead_resource_kind end as resource_kind,
      null::uuid as draft_version_id,
      null::integer as draft_number,
      null::text as draft_sha,
      null::timestamptz as draft_created_at,
      null::uuid as approved_version_id,
      null::integer as approved_number,
      null::timestamptz as approved_at,
      lead.lead_original_id as original_id,
      lead.lead_filename as original_filename,
      lead.lead_sha as original_sha,
      lead.lead_bytes as original_bytes,
      'staged'::text as status,
      pg_catalog.min(original.range_start) as range_start,
      pg_catalog.max(original.range_end) as range_end,
      original.curriculum_file_id,
      pg_catalog.min(least(original.created_at, file.created_at)) as uploaded_at,
      count(*)::integer as range_count,
      case
        when pg_catalog.bool_or(workspace.extraction_reviewed) then 'saved'
        when pg_catalog.bool_or(workspace.id is not null) then 'unsaved'
        else 'none'
      end as details,
      'batch'::text as row_kind,
      (
        meta.mixed_title or meta.mixed_country or meta.mixed_curriculum or meta.mixed_subject
        or meta.mixed_level or meta.mixed_language or meta.mixed_kind
      ) as mixed_metadata
    from public.tutor_knowledge_originals original
    left join public.tutor_knowledge_workspaces workspace on workspace.original_id = original.id
    join staged_lead_workspace lead on lead.curriculum_file_id = original.curriculum_file_id
    join staged_meta meta on meta.curriculum_file_id = original.curriculum_file_id
    join public.tutor_curriculum_files file on file.id = original.curriculum_file_id
    where original.source_id is null
      and original.curriculum_file_id is not null
      -- One logical document: if any range is already linked, surface the source row
      -- (with fragments/mixedStatus) instead of a second staged batch row.
      and not exists (
        select 1
        from public.tutor_knowledge_originals linked
        where linked.curriculum_file_id = original.curriculum_file_id
          and linked.source_id is not null
      )
    group by
      original.curriculum_file_id,
      lead.lead_original_id,
      lead.lead_filename,
      lead.lead_sha,
      lead.lead_bytes,
      lead.lead_document_title,
      lead.lead_country_code,
      lead.lead_curriculum_code,
      lead.lead_subject_id,
      lead.lead_level_code,
      lead.lead_language_code,
      lead.lead_resource_kind,
      meta.mixed_title,
      meta.mixed_country,
      meta.mixed_curriculum,
      meta.mixed_subject,
      meta.mixed_level,
      meta.mixed_language,
      meta.mixed_kind
  ),
  staged_other as (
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
      null::timestamptz as draft_created_at,
      null::uuid as approved_version_id,
      null::integer as approved_number,
      null::timestamptz as approved_at,
      original.id as original_id,
      original.filename as original_filename,
      original.content_sha256 as original_sha,
      original.byte_size as original_bytes,
      'staged'::text as status,
      original.range_start,
      original.range_end,
      original.curriculum_file_id,
      original.created_at as uploaded_at,
      1 as range_count,
      case
        when workspace.extraction_reviewed then 'saved'
        when workspace.id is not null then 'unsaved'
        else 'none'
      end as details,
      'batch'::text as row_kind,
      false as mixed_metadata
    from public.tutor_knowledge_originals original
    left join public.tutor_knowledge_workspaces workspace on workspace.original_id = original.id
    where original.source_id is null
      and original.curriculum_file_id is null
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
      null::timestamptz as draft_created_at,
      null::uuid as approved_version_id,
      null::integer as approved_number,
      null::timestamptz as approved_at,
      null::uuid as original_id,
      file.filename as original_filename,
      file.content_sha256 as original_sha,
      file.byte_size as original_bytes,
      'staged'::text as status,
      null::integer as range_start,
      null::integer as range_end,
      file.id as curriculum_file_id,
      file.created_at as uploaded_at,
      0 as range_count,
      'none'::text as details,
      'unused'::text as row_kind,
      false as mixed_metadata
    from public.tutor_curriculum_files file
    where file.status in ('ready', 'deleting')
      and not exists (
        select 1
        from public.tutor_knowledge_originals original
        where original.curriculum_file_id = file.id
      )
  ),
  combined as (
    select * from sources
    union all
    select * from staged_curriculum
    union all
    select * from staged_other
    union all
    select * from unused
  ),
  enriched as (
    select
      c.*,
      coalesce(c.document_title, c.original_filename) as sort_title,
      coalesce(c.source_id, c.original_id, c.curriculum_file_id) as sort_id,
      coalesce(c.approved_at, c.draft_created_at, c.uploaded_at) as updated_at,
      coalesce((
        select public.tutor_knowledge_page_coverage(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'start', o.range_start,
              'end', coalesce(o.range_end, o.range_start)
            )
          ),
          max(f.page_count)
        )
        from public.tutor_knowledge_originals o
        left join public.tutor_curriculum_files f on f.id = o.curriculum_file_id
        where c.curriculum_file_id is not null
          and o.curriculum_file_id = c.curriculum_file_id
      ), coalesce((
        select public.tutor_knowledge_page_coverage(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'start', o.range_start,
              'end', coalesce(o.range_end, o.range_start)
            )
          ),
          null::integer
        )
        from public.tutor_knowledge_originals o
        where c.source_id is not null
          and o.source_id = c.source_id
      ), pg_catalog.jsonb_build_object(
        'start', null, 'end', null, 'pages', '[]'::jsonb, 'gaps', '[]'::jsonb, 'complete', false
      ))) as extracted_coverage,
      (
        select public.tutor_knowledge_page_coverage(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'start', s.page_start,
              'end', coalesce(s.page_end, s.page_start)
            )
          ),
          max(cf.page_count)
        )
        from public.tutor_knowledge_sections s
        left join public.tutor_curriculum_files cf on cf.id = c.curriculum_file_id
        where c.draft_version_id is not null
          and s.version_id = c.draft_version_id
      ) as draft_coverage,
      (
        c.draft_version_id is not null
        or (
          c.curriculum_file_id is not null
          and exists (
            select 1
            from public.tutor_knowledge_originals od
            join public.tutor_knowledge_versions vd
              on vd.source_id = od.source_id
             and vd.status = 'draft'
            where od.curriculum_file_id = c.curriculum_file_id
          )
        )
      ) as document_has_draft,
      (
        select f.page_count
        from public.tutor_curriculum_files f
        where f.id = c.curriculum_file_id
      ) as pdf_page_count,
      public.tutor_document_approved_coverage(c.curriculum_file_id, c.source_id) as approved_coverage,
      coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'originalId', o.id,
            'sourceId', o.source_id,
            'rangeStart', o.range_start,
            'rangeEnd', o.range_end,
            'status', public.tutor_fragment_coverage_status(
              o.range_start,
              o.range_end,
              o.source_id,
              c.curriculum_file_id
            ),
            'details', case
              when o.source_id is not null then 'saved'
              when w.extraction_reviewed then 'saved'
              when w.id is not null then 'unsaved'
              else 'none'
            end
          )
          order by o.range_start nulls last, o.id
        )
        from public.tutor_knowledge_originals o
        left join public.tutor_knowledge_workspaces w on w.original_id = o.id
        where c.curriculum_file_id is not null
          and o.curriculum_file_id = c.curriculum_file_id
      ), case when c.source_id is not null then (
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'originalId', o.id,
            'sourceId', o.source_id,
            'rangeStart', o.range_start,
            'rangeEnd', o.range_end,
            'status', public.tutor_fragment_coverage_status(
              o.range_start,
              o.range_end,
              o.source_id,
              c.curriculum_file_id
            ),
            'details', 'saved'
          )
          order by o.range_start nulls last, o.id
        )
        from public.tutor_knowledge_originals o
        where o.source_id = c.source_id
      ) else '[]'::jsonb end, '[]'::jsonb) as fragments
    from combined c
  ),
  scored as (
    select
      e.*,
      coalesce((
        select count(distinct elem ->> 'status') > 1
        from pg_catalog.jsonb_array_elements(coalesce(e.fragments, '[]'::jsonb)) elem
      ), false) as mixed_status,
      public.tutor_document_display_status(
        e.status,
        e.document_has_draft,
        e.approved_coverage,
        e.extracted_coverage,
        e.pdf_page_count
      ) as document_status
    from enriched e
  ),
  filtered as (
    select s.*
    from scored s
    where (v_country = '' or s.country_code = v_country)
      and (v_curriculum = '' or s.curriculum_code = v_curriculum)
      and (p_subject_id is null or s.subject_id = p_subject_id)
      and (v_level = '' or s.level_code = v_level)
      and (v_language = '' or s.language_code = v_language)
      and (v_kind = '' or s.resource_kind = v_kind)
      and (
        v_status = ''
        or (v_status = 'approved' and s.document_status = 'approved')
        or (v_status = 'draft' and s.document_status in ('draft', 'approved_with_changes', 'mixed'))
        or (v_status = 'staged' and s.document_status = 'staged')
        or (v_status = 'withdrawn' and s.document_status = 'withdrawn')
      )
      and (
        v_query = ''
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(s.document_title, ''))) > 0
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(s.original_filename, ''))) > 0
      )
  ),
  ordered as (
    select
      f.*,
      pg_catalog.to_char(f.uploaded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as uploaded_at_text,
      f.range_start as coverage_start,
      f.range_end as coverage_end
    from filtered f
    order by
      case when v_sort = 'newest' then f.uploaded_at end desc nulls last,
      case when v_sort = 'oldest' then f.uploaded_at end asc nulls last,
      case when v_sort = 'updated' then f.updated_at end desc nulls last,
      case when v_sort = 'title_asc' then f.sort_title end asc nulls last,
      case when v_sort = 'title_desc' then f.sort_title end desc nulls last,
      f.sort_id asc
  )
  select
    (select count(*) from filtered),
    coalesce((
      select pg_catalog.jsonb_agg(payload)
      from (
        select pg_catalog.jsonb_build_object(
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
          'uploadedAt', uploaded_at_text,
          'coverageStart', coverage_start,
          'coverageEnd', coverage_end,
          'rangeCount', range_count,
          'details', details,
          'rowKind', row_kind,
          'extractedCoverage', extracted_coverage,
          'draftCoverage', draft_coverage,
          'approvedCoverage', approved_coverage,
          'fragments', coalesce(fragments, '[]'::jsonb),
          'mixedStatus', mixed_status,
          'mixedMetadata', mixed_metadata,
          'documentStatus', document_status,

          'approvedPageCount', coalesce(pg_catalog.jsonb_array_length(approved_coverage -> 'pages'), 0),
          'extractedPageCount', coalesce(pg_catalog.jsonb_array_length(extracted_coverage -> 'pages'), 0)
        ) as payload
        from ordered
        offset v_offset
        limit v_limit
      ) page
    ), '[]'::jsonb)
  into v_total, v_items;

  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end;
$fn$;


revoke all on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer, text) from public, anon, service_role;
grant execute on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer, text) to authenticated;
