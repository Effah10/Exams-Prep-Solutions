-- 083 One logical curriculum document per stored PDF.
-- Requires 082. Forward-only. Does not edit prior migrations and does not delete
-- production rows. Consolidates page-range batches onto one source at convert time,
-- lists one row per document, and exposes repair and duplicate reports.
-- Upload dedupe: admin_reserve_tutor_curriculum_file / admin_lookup_tutor_pdf_by_sha
-- take pg_advisory_xact_lock(hashtextextended(sha)) in 061/080; convert locks the
-- curriculum file row for update before sibling merge (same family as repair).

-- ---------------------------------------------------------------------------
-- Coverage helper: merge page intervals and compute gaps.
-- ---------------------------------------------------------------------------

create or replace function public.tutor_knowledge_page_coverage(
  p_ranges jsonb,
  p_page_count integer default null
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_rec record;
  v_start integer;
  v_end integer;
  v_min integer;
  v_max integer;
  v_pages jsonb := '[]'::jsonb;
  v_gaps jsonb := '[]'::jsonb;
  v_gap_start integer;
  v_p integer;
  v_covered boolean;
  v_complete boolean := false;
  v_seen integer[] := array[]::integer[];
begin
  if p_ranges is null or pg_catalog.jsonb_typeof(p_ranges) is distinct from 'array' then
    return pg_catalog.jsonb_build_object(
      'start', null, 'end', null, 'pages', '[]'::jsonb, 'gaps', '[]'::jsonb, 'complete', false
    );
  end if;

  for v_rec in
    select
      nullif(elem ->> 'start', '')::integer as rs,
      nullif(coalesce(elem ->> 'end', elem ->> 'start'), '')::integer as re
    from pg_catalog.jsonb_array_elements(p_ranges) as elem
    where nullif(elem ->> 'start', '') is not null
  loop
    v_start := v_rec.rs;
    v_end := coalesce(v_rec.re, v_rec.rs);
    if v_start is null or v_end is null or v_start < 1 or v_end < v_start then
      continue;
    end if;
  for v_p in v_start..v_end loop
      if not v_p = any (v_seen) then
        v_seen := v_seen || v_p;
      end if;
    end loop;
  end loop;

  if pg_catalog.array_length(v_seen, 1) is null then
    return pg_catalog.jsonb_build_object(
      'start', null, 'end', null, 'pages', '[]'::jsonb, 'gaps', '[]'::jsonb, 'complete', false
    );
  end if;

  select pg_catalog.min(x), pg_catalog.max(x) into v_min, v_max from pg_catalog.unnest(v_seen) x;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x), '[]'::jsonb)
    into v_pages
  from pg_catalog.unnest(v_seen) x;

  v_gap_start := null;
  for v_p in v_min..v_max loop
    v_covered := v_p = any (v_seen);
    if not v_covered then
      if v_gap_start is null then
        v_gap_start := v_p;
      end if;
    elsif v_gap_start is not null then
      v_gaps := v_gaps || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('start', v_gap_start, 'end', v_p - 1));
      v_gap_start := null;
    end if;
  end loop;
  if v_gap_start is not null then
    v_gaps := v_gaps || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('start', v_gap_start, 'end', v_max));
  end if;

  v_complete := pg_catalog.jsonb_array_length(v_gaps) = 0;
  if p_page_count is not null and p_page_count > 0 then
    v_complete := v_complete and v_min = 1 and v_max = p_page_count
      and pg_catalog.array_length(v_seen, 1) = p_page_count;
  end if;

  return pg_catalog.jsonb_build_object(
    'start', v_min,
    'end', v_max,
    'pages', v_pages,
    'gaps', v_gaps,
    'complete', v_complete
  );
end;
$fn$;

revoke all on function public.tutor_knowledge_page_coverage(jsonb, integer) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- originals guard: allow controlled source re-link during curriculum repair
-- ---------------------------------------------------------------------------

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

revoke all on function public.tutor_knowledge_originals_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- admin_convert_tutor_workspace
-- ---------------------------------------------------------------------------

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
  v_curriculum_file_id uuid;
  v_file public.tutor_curriculum_files%rowtype;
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
  v_sibling_source uuid;
  v_source_row public.tutor_knowledge_sources%rowtype;
  v_clean jsonb;
  v_new_clean jsonb;
  v_merged jsonb;
  v_hash text;
  v_version uuid;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_approved public.tutor_knowledge_versions%rowtype;
  v_number integer;
  v_section jsonb;
  v_row record;
  v_order integer := 0;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  v_sections := public.tutor_workspace_sections(coalesce(p_sections, '[]'::jsonb));
  if v_kind is null or not public.tutor_resource_kind_allowed(v_kind) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select o.curriculum_file_id
    into v_curriculum_file_id
  from public.tutor_knowledge_originals o
  where o.id = p_original_id;

  if v_curriculum_file_id is not null then
    select * into v_file
    from public.tutor_curriculum_files
    where id = v_curriculum_file_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
  end if;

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
    v_new_clean := public.tutor_knowledge_clean_sections(coalesce(p_sections, '[]'::jsonb));

    select o.source_id
      into v_sibling_source
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_original.curriculum_file_id
      and o.source_id is not null
      and o.id is distinct from v_original.id
    order by o.created_at, o.id
    limit 1;

    if v_sibling_source is not null then
      select * into v_source_row
      from public.tutor_knowledge_sources
      where id = v_sibling_source
      for update;
      if not found then
        raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
      end if;
      if v_source_row.country_code is distinct from v_country
         or v_source_row.curriculum_code is distinct from v_curriculum
         or v_source_row.subject_id is distinct from p_subject_id
         or v_source_row.level_code is distinct from v_level
         or v_source_row.language_code is distinct from v_language
         or v_source_row.document_title is distinct from v_title
         or v_source_row.resource_kind is distinct from v_kind then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
      v_source := v_source_row.id;

      select * into v_draft
      from public.tutor_knowledge_versions
      where source_id = v_source
        and status = 'draft'
      for update;

      if not found then
        select * into v_approved
        from public.tutor_knowledge_versions
        where source_id = v_source
          and status = 'approved'
        for update;
        select coalesce(pg_catalog.max(version_number), 0) + 1
          into v_number
        from public.tutor_knowledge_versions
        where source_id = v_source;
        if v_approved.id is not null then
          insert into public.tutor_knowledge_versions (
            source_id, version_number, status, provenance_label, provenance_note,
            source_uri, acquired_by, content_sha256, created_by
          ) values (
            v_source, v_number, 'draft', v_provenance, v_note, v_uri, 'manual',
            v_approved.content_sha256, v_actor
          )
          returning * into v_draft;
          insert into public.tutor_knowledge_sections (
            version_id, section_order, section_label, page_start, page_end, body_text
          )
          select
            v_draft.id,
            s.section_order,
            s.section_label,
            s.page_start,
            s.page_end,
            s.body_text
          from public.tutor_knowledge_sections s
          where s.version_id = v_approved.id
          order by s.section_order;
        else
          insert into public.tutor_knowledge_versions (
            source_id, version_number, status, provenance_label, provenance_note,
            source_uri, acquired_by, content_sha256, created_by
          ) values (
            v_source, v_number, 'draft', v_provenance, v_note, v_uri, 'manual',
            public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, '[]'::jsonb),
            v_actor
          )
          returning * into v_draft;
        end if;
      else
        v_number := v_draft.version_number;
      end if;

      select coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'order', s.section_order,
              'label', s.section_label,
              'pageStart', s.page_start,
              'pageEnd', s.page_end,
              'text', s.body_text
            )
            order by s.page_start nulls last, s.page_end nulls last, s.section_order
          )
          from public.tutor_knowledge_sections s
          where s.version_id = v_draft.id
        ),
        '[]'::jsonb
      ) into v_merged;

      select coalesce(v_merged, '[]'::jsonb) || v_new_clean into v_merged;

      select coalesce(
        (
          select pg_catalog.jsonb_agg(elem order by (elem ->> 'pageStart')::integer nulls last, (elem ->> 'pageEnd')::integer nulls last, ordinality)
          from pg_catalog.jsonb_array_elements(v_merged) with ordinality as t(elem, ordinality)
        ),
        '[]'::jsonb
      ) into v_merged;

      v_clean := '[]'::jsonb;
      v_order := 0;
      for v_row in
        select value as element
        from jsonb_array_elements(v_merged)
      loop
        v_section := v_row.element;
        -- Keep pageStart/pageEnd as JSON numbers so content_hash matches live_hash.
        v_clean := v_clean || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'order', v_order,
            'label', v_section ->> 'label',
            'pageStart', nullif(v_section ->> 'pageStart', '')::integer,
            'pageEnd', nullif(v_section ->> 'pageEnd', '')::integer,
            'text', v_section ->> 'text'
          )
        );
        v_order := v_order + 1;
      end loop;

      v_hash := public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, v_clean);

      delete from public.tutor_knowledge_sections where version_id = v_draft.id;
      update public.tutor_knowledge_versions
      set provenance_label = v_provenance,
          provenance_note = v_note,
          source_uri = v_uri,
          content_sha256 = v_hash
      where id = v_draft.id
      returning * into v_draft;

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
          nullif(v_section ->> 'pageStart', '')::integer,
          nullif(v_section ->> 'pageEnd', '')::integer,
          v_section ->> 'text'
        );
      end loop;

      if public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_hash then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;

      v_version := v_draft.id;
      v_saved := pg_catalog.jsonb_build_object(
        'sourceId', v_source,
        'versionId', v_version,
        'versionNumber', v_draft.version_number,
        'status', 'draft',
        'contentSha256', v_hash
      );
    else
      v_clean := v_new_clean;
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
      for v_row in
        select value as element
        from jsonb_array_elements(v_clean)
      loop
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
    end if;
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
      'curriculumFileId', v_original.curriculum_file_id,
      'outcome', 'converted'
    )
  );
  return v_saved || pg_catalog.jsonb_build_object('linked', true);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

-- ---------------------------------------------------------------------------
-- admin_list_tutor_knowledge
-- ---------------------------------------------------------------------------

drop function if exists public.admin_list_tutor_knowledge(
  text, text, uuid, text, text, text, text, text, integer, integer
);
drop function if exists public.admin_list_tutor_knowledge(
  text, text, uuid, text, text, text, text, text, integer, integer, text
);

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
    where exists (
      select 1 from public.tutor_knowledge_originals o where o.source_id = source.id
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
        where c.approved_version_id is not null
          and s.version_id = c.approved_version_id
      ) as approved_coverage,
      coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'originalId', o.id,
            'sourceId', o.source_id,
            'rangeStart', o.range_start,
            'rangeEnd', o.range_end,
            'status', case
              when o.source_id is null then 'staged'
              when exists (
                select 1 from public.tutor_knowledge_versions v
                where v.source_id = o.source_id and v.status = 'approved'
              ) then 'approved'
              when exists (
                select 1 from public.tutor_knowledge_versions v
                where v.source_id = o.source_id and v.status = 'draft'
              ) then 'draft'
              else 'staged'
            end,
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
            'status', case
              when exists (
                select 1 from public.tutor_knowledge_versions v
                where v.source_id = o.source_id and v.status = 'approved'
              ) then 'approved'
              when exists (
                select 1 from public.tutor_knowledge_versions v
                where v.source_id = o.source_id and v.status = 'draft'
              ) then 'draft'
              else 'staged'
            end,
            'details', 'saved'
          )
          order by o.range_start nulls last, o.id
        )
        from public.tutor_knowledge_originals o
        where o.source_id = c.source_id
      ) else '[]'::jsonb end, '[]'::jsonb) as fragments
    from combined c
  ),
  filtered as (
    select
      e.*,
      coalesce((
        select count(distinct elem ->> 'status') > 1
        from pg_catalog.jsonb_array_elements(coalesce(e.fragments, '[]'::jsonb)) elem
      ), false) as mixed_status
    from enriched e
    where (v_country = '' or e.country_code = v_country)
      and (v_curriculum = '' or e.curriculum_code = v_curriculum)
      and (p_subject_id is null or e.subject_id = p_subject_id)
      and (v_level = '' or e.level_code = v_level)
      and (v_language = '' or e.language_code = v_language)
      and (v_kind = '' or e.resource_kind = v_kind)
      and (v_status = '' or e.status = v_status)
      and (
        v_query = ''
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(e.document_title, ''))) > 0
        or position(pg_catalog.lower(v_query) in pg_catalog.lower(coalesce(e.original_filename, ''))) > 0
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
          'mixedMetadata', mixed_metadata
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

-- ---------------------------------------------------------------------------
-- admin_report_tutor_duplicate_candidates
-- ---------------------------------------------------------------------------

create or replace function public.admin_report_tutor_duplicate_candidates()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_exact jsonb;
  v_filename jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;

  select coalesce(pg_catalog.jsonb_agg(row.payload order by row.sort_key), '[]'::jsonb)
    into v_exact
  from (
    select
      pg_catalog.jsonb_build_object(
        'kind', 'exact_sha',
        'contentSha256', g.content_sha256,
        'count', g.cnt,
        'files', g.files,
        'originals', g.originals,
        'linkedSources', g.linked_sources
      ) as payload,
      g.content_sha256 as sort_key
    from (
      select
        stats.content_sha256,
        (stats.distinct_files + stats.independent_originals)::integer as cnt,
        coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'fileId', f.id,
            'filename', f.filename,
            'status', f.status,
            'byteSize', f.byte_size,
            'pageCount', f.page_count,
            'createdAt', pg_catalog.to_char(f.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ) order by f.created_at, f.id)
          from public.tutor_curriculum_files f
          where f.status in ('ready', 'deleting')
            and f.content_sha256 = stats.content_sha256
        ), '[]'::jsonb) as files,
        coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'originalId', o.id,
            'filename', o.filename,
            'sourceId', o.source_id,
            'curriculumFileId', o.curriculum_file_id,
            'byteSize', o.byte_size,
            'rangeStart', o.range_start,
            'rangeEnd', o.range_end,
            'createdAt', pg_catalog.to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ) order by o.created_at, o.id)
          from public.tutor_knowledge_originals o
          where o.content_sha256 = stats.content_sha256
        ), '[]'::jsonb) as originals,
        coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'sourceId', s.id,
            'documentTitle', s.document_title,
            'draftVersionId', d.id,
            'approvedVersionId', a.id
          ) order by s.created_at, s.id)
          from public.tutor_knowledge_sources s
          left join public.tutor_knowledge_versions d on d.source_id = s.id and d.status = 'draft'
          left join public.tutor_knowledge_versions a on a.source_id = s.id and a.status = 'approved'
          where exists (
            select 1
            from public.tutor_knowledge_originals o
            where o.source_id = s.id
              and o.content_sha256 = stats.content_sha256
          )
        ), '[]'::jsonb) as linked_sources
      from (
        select
          u.content_sha256,
          count(distinct f.id) filter (where f.id is not null)::integer as distinct_files,
          count(*) filter (
            where o.id is not null
              and o.curriculum_file_id is null
              and o.range_start is null
              and o.range_end is null
          )::integer as independent_originals
        from (
          select f.content_sha256 from public.tutor_curriculum_files f where f.status in ('ready', 'deleting')
          union
          select o.content_sha256 from public.tutor_knowledge_originals o
        ) u
        left join public.tutor_curriculum_files f
          on f.content_sha256 = u.content_sha256 and f.status in ('ready', 'deleting')
        left join public.tutor_knowledge_originals o on o.content_sha256 = u.content_sha256
        group by u.content_sha256
      ) stats
      where stats.distinct_files > 1
         or stats.independent_originals > 1
         or (stats.distinct_files >= 1 and stats.independent_originals >= 1)
    ) g
  ) row;

  select coalesce(pg_catalog.jsonb_agg(row.payload order by row.sort_key), '[]'::jsonb)
    into v_filename
  from (
    select
      pg_catalog.jsonb_build_object(
        'kind', 'filename_conflict',
        'normalizedFilename', g.norm_name,
        'count', g.cnt,
        'files', g.files,
        'originals', g.originals
      ) as payload,
      g.norm_name as sort_key
    from (
      select
        names.norm_name,
        count(distinct names.content_sha256)::integer as cnt,
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'fileId', names.id,
            'filename', names.filename,
            'contentSha256', names.content_sha256,
            'status', names.status,
            'byteSize', names.byte_size,
            'pageCount', names.page_count,
            'createdAt', pg_catalog.to_char(names.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          )
          order by names.created_at, names.id
        ) as files,
        coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'originalId', o.id,
            'filename', o.filename,
            'contentSha256', o.content_sha256,
            'sourceId', o.source_id,
            'byteSize', o.byte_size,
            'rangeStart', o.range_start,
            'rangeEnd', o.range_end,
            'createdAt', pg_catalog.to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ) order by o.created_at, o.id)
          from public.tutor_knowledge_originals o
          where pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(o.filename), '^.*[/\\]', '')) = names.norm_name
        ), '[]'::jsonb) as originals
      from (
        select
          f.id,
          f.filename,
          f.content_sha256,
          f.status,
          f.byte_size,
          f.page_count,
          f.created_at,
          pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(f.filename), '^.*[/\\]', '')) as norm_name
        from public.tutor_curriculum_files f
        where f.status in ('ready', 'deleting')
      ) names
      group by names.norm_name
      having count(distinct names.content_sha256) > 1
    ) g
  ) row;

  return pg_catalog.jsonb_build_object(
    'exactDuplicates', coalesce(v_exact, '[]'::jsonb),
    'filenameConflicts', coalesce(v_filename, '[]'::jsonb)
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- admin_repair_tutor_curriculum_document
-- ---------------------------------------------------------------------------

create or replace function public.admin_repair_tutor_curriculum_document(
  p_curriculum_file_id uuid,
  p_canonical_source_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
  v_canonical uuid;
  v_source public.tutor_knowledge_sources%rowtype;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_approved public.tutor_knowledge_versions%rowtype;
  v_number integer;
  v_hash text;
  v_merged jsonb;
  v_clean jsonb;
  v_order integer;
  v_section jsonb;
  v_row record;
  v_provenance text;
  v_note text;
  v_uri text;
  v_needs_manual boolean := false;
  v_approved_siblings jsonb := '[]'::jsonb;
  v_linked jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_superseded jsonb := '[]'::jsonb;
  v_blocked_originals uuid[] := array[]::uuid[];
  v_candidate record;
  v_existing record;
  v_orig record;
  v_overlap boolean;
  v_same_text boolean;
  v_norm text;
  v_page_hit boolean;
  v_rs integer;
  v_re integer;
  v_crs integer;
  v_cre integer;
  v_accounted boolean;
  v_p integer;
  v_current_hash text;
  v_outcome text := 'repaired';
  v_owner jsonb;
  v_owners jsonb;
  v_would_link boolean;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;

  select * into v_file
  from public.tutor_curriculum_files
  where id = p_curriculum_file_id
  for update;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sourceId', s.id,
    'documentTitle', s.document_title,
    'approvedVersionId', v.id,
    'approvedNumber', v.version_number
  ) order by s.created_at, s.id), '[]'::jsonb)
    into v_approved_siblings
  from public.tutor_knowledge_sources s
  join public.tutor_knowledge_versions v on v.source_id = s.id and v.status = 'approved'
  where exists (
    select 1
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_file.id
      and o.source_id = s.id
  )
  and (p_canonical_source_id is null or s.id is distinct from p_canonical_source_id);

  if pg_catalog.jsonb_array_length(v_approved_siblings) > 0 then
    v_needs_manual := true;
  end if;

  if p_canonical_source_id is not null then
    select * into v_source
    from public.tutor_knowledge_sources
    where id = p_canonical_source_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
    if not exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file.id
        and o.source_id = v_source.id
    ) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_canonical := v_source.id;
  else
    select s.id
      into v_canonical
    from public.tutor_knowledge_sources s
    join public.tutor_knowledge_versions d on d.source_id = s.id and d.status = 'draft'
    where exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file.id
        and o.source_id = s.id
    )
    order by s.created_at, s.id
  limit 1
    for update of s;

    if v_canonical is null then
      select s.id
        into v_canonical
      from public.tutor_knowledge_sources s
      where exists (
        select 1
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = v_file.id
          and o.source_id = s.id
      )
      order by s.created_at, s.id
      limit 1
      for update of s;
    end if;

    if v_canonical is null then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
  end if;

  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_canonical
  for update;

  select * into v_draft
  from public.tutor_knowledge_versions
  where source_id = v_canonical
    and status = 'draft'
  for update;

  if not found then
    select * into v_approved
    from public.tutor_knowledge_versions
    where source_id = v_canonical
      and status = 'approved'
    for update;
    select coalesce(pg_catalog.max(version_number), 0) + 1
      into v_number
    from public.tutor_knowledge_versions
    where source_id = v_canonical;
    v_provenance := coalesce(v_approved.provenance_label, 'Migrated curriculum');
    v_note := v_approved.provenance_note;
    v_uri := v_approved.source_uri;
    if v_approved.id is not null then
      insert into public.tutor_knowledge_versions (
        source_id, version_number, status, provenance_label, provenance_note,
        source_uri, acquired_by, content_sha256, created_by
      ) values (
        v_canonical, v_number, 'draft', v_provenance, v_note, v_uri, 'manual',
        v_approved.content_sha256, v_actor
      )
      returning * into v_draft;
      insert into public.tutor_knowledge_sections (
        version_id, section_order, section_label, page_start, page_end, body_text
      )
      select
        v_draft.id,
        s.section_order,
        s.section_label,
        s.page_start,
        s.page_end,
        s.body_text
      from public.tutor_knowledge_sections s
      where s.version_id = v_approved.id
      order by s.section_order;
    else
      v_provenance := 'Migrated curriculum';
      insert into public.tutor_knowledge_versions (
        source_id, version_number, status, provenance_label, provenance_note,
        source_uri, acquired_by, content_sha256, created_by
      ) values (
        v_canonical, v_number, 'draft', v_provenance, null, null, 'manual',
        public.tutor_knowledge_content_hash(v_provenance, null, null, '[]'::jsonb),
        v_actor
      )
      returning * into v_draft;
    end if;
  else
    v_provenance := v_draft.provenance_label;
    v_note := v_draft.provenance_note;
    v_uri := v_draft.source_uri;
  end if;

  -- Merge candidates with ownership. Canonical draft content is applied first so
  -- conflicting sibling/workspace text cannot displace edited canonical text by
  -- page-boundary ordering alone. Relink later requires this original's content
  -- to appear in v_merged (or match identical text), not merely page coverage.
  v_merged := '[]'::jsonb;
  for v_candidate in
    select *
    from (
      select
        s.section_label as label,
        s.page_start,
        s.page_end,
        s.body_text,
        ver.source_id,
        ver.id as version_id,
        s.section_order,
        o.id as original_id,
        null::uuid as workspace_id,
        (ver.source_id = v_canonical) as is_canonical,
        src.created_at as source_created_at,
        o.created_at as original_created_at
      from public.tutor_knowledge_versions ver
      join public.tutor_knowledge_sources src on src.id = ver.source_id
      join public.tutor_knowledge_sections s on s.version_id = ver.id
      join public.tutor_knowledge_originals o
        on o.curriculum_file_id = v_file.id
       and o.source_id = ver.source_id
       and (
         s.page_start is null
         or o.range_start is null
         or not (
           coalesce(s.page_end, s.page_start) < o.range_start
           or coalesce(o.range_end, o.range_start) < s.page_start
         )
       )
      where ver.status = 'draft'
        and ver.source_id in (
          select distinct ox.source_id
          from public.tutor_knowledge_originals ox
          where ox.curriculum_file_id = v_file.id
            and ox.source_id is not null
            and not exists (
              select 1
              from public.tutor_knowledge_versions av
              where av.source_id = ox.source_id and av.status = 'approved'
            )
          union
          select v_canonical
        )
      union all
      select
        elem ->> 'label',
        nullif(elem ->> 'pageStart', '')::integer,
        nullif(coalesce(elem ->> 'pageEnd', elem ->> 'pageStart'), '')::integer,
        elem ->> 'text',
        null::uuid,
        null::uuid,
        coalesce(nullif(elem ->> 'order', '')::integer, 0),
        o.id,
        w.id,
        false,
        null::timestamptz,
        o.created_at
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_workspaces w on w.original_id = o.id
      cross join lateral pg_catalog.jsonb_array_elements(
        public.tutor_knowledge_clean_sections(w.sections)
      ) elem
      where o.curriculum_file_id = v_file.id
        and o.source_id is null
        and pg_catalog.jsonb_array_length(w.sections) > 0
    ) candidates
    order by
      case when candidates.is_canonical then 0 else 1 end,
      candidates.source_created_at nulls last,
      candidates.source_id nulls last,
      candidates.section_order,
      candidates.original_created_at,
      candidates.original_id,
      candidates.page_start nulls last,
      candidates.page_end nulls last
  loop
    v_crs := v_candidate.page_start;
    v_cre := coalesce(v_candidate.page_end, v_candidate.page_start);
    v_norm := pg_catalog.btrim(coalesce(v_candidate.body_text, ''));
    v_owner := pg_catalog.jsonb_build_object(
      'originalId', v_candidate.original_id,
      'workspaceId', v_candidate.workspace_id,
      'versionId', v_candidate.version_id,
      'sectionOrder', v_candidate.section_order,
      'sourceId', v_candidate.source_id
    );
    v_overlap := false;
    v_same_text := false;
    for v_existing in
      select ordinality - 1 as idx, value as element
      from pg_catalog.jsonb_array_elements(v_merged) with ordinality
    loop
      v_rs := nullif(v_existing.element ->> 'pageStart', '')::integer;
      v_re := nullif(coalesce(v_existing.element ->> 'pageEnd', v_existing.element ->> 'pageStart'), '')::integer;
      if v_crs is not null and v_rs is not null
         and not (coalesce(v_cre, v_crs) < v_rs or coalesce(v_re, v_rs) < v_crs) then
        if pg_catalog.btrim(coalesce(v_existing.element ->> 'text', '')) = v_norm then
          -- Identical text: credit this original without changing preserved content.
          v_owners := coalesce(v_existing.element -> 'owners', '[]'::jsonb);
          if not exists (
            select 1
            from pg_catalog.jsonb_array_elements(v_owners) own
            where (own ->> 'originalId')::uuid is not distinct from v_candidate.original_id
              and (own ->> 'workspaceId')::uuid is not distinct from v_candidate.workspace_id
              and (own ->> 'versionId')::uuid is not distinct from v_candidate.version_id
              and coalesce((own ->> 'sectionOrder')::integer, -1) = coalesce(v_candidate.section_order, -1)
          ) then
            v_merged := pg_catalog.jsonb_set(
              v_merged,
              array[v_existing.idx::text, 'owners'],
              v_owners || pg_catalog.jsonb_build_array(v_owner),
              true
            );
          end if;
          v_same_text := true;
          v_overlap := true;
          exit;
        end if;
        v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'pageStart', least(v_crs, v_rs),
          'pageEnd', greatest(coalesce(v_cre, v_crs), coalesce(v_re, v_rs)),
          'labels', pg_catalog.jsonb_build_array(v_existing.element ->> 'label', v_candidate.label),
          'sourceIds', pg_catalog.jsonb_build_array(v_existing.element ->> 'sourceId', v_candidate.source_id),
          'originalIds', pg_catalog.jsonb_build_array(
            coalesce(v_existing.element -> 'owners' -> 0 ->> 'originalId', v_existing.element ->> 'originalId'),
            v_candidate.original_id
          ),
          'workspaceIds', pg_catalog.jsonb_build_array(
            coalesce(v_existing.element -> 'owners' -> 0 ->> 'workspaceId', null),
            v_candidate.workspace_id
          ),
          'versionIds', pg_catalog.jsonb_build_array(
            coalesce(v_existing.element -> 'owners' -> 0 ->> 'versionId', v_existing.element ->> 'versionId'),
            v_candidate.version_id
          ),
          'texts', pg_catalog.jsonb_build_array(v_existing.element ->> 'text', v_candidate.body_text)
        ));
        v_needs_manual := true;
        if v_candidate.original_id is not null
           and not (v_candidate.original_id = any (v_blocked_originals)) then
          v_blocked_originals := v_blocked_originals || v_candidate.original_id;
        end if;
        -- Keep already-merged (canonical-first) text; do not adopt the conflicting candidate.
        v_overlap := true;
        exit;
      end if;
    end loop;
    if v_same_text then
      continue;
    end if;
    for v_existing in
      select value as element
      from pg_catalog.jsonb_array_elements(v_conflicts)
    loop
      v_rs := (v_existing.element ->> 'pageStart')::integer;
      v_re := (v_existing.element ->> 'pageEnd')::integer;
      if v_crs is not null and v_rs is not null
         and not (coalesce(v_cre, v_crs) < v_rs or v_re < v_crs) then
        v_overlap := true;
        if v_candidate.original_id is not null
           and not (v_candidate.original_id = any (v_blocked_originals)) then
          v_blocked_originals := v_blocked_originals || v_candidate.original_id;
        end if;
        exit;
      end if;
    end loop;
    if not v_overlap then
      v_merged := v_merged || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'label', v_candidate.label,
        'pageStart', v_crs,
        'pageEnd', v_cre,
        'text', v_candidate.body_text,
        'sourceId', v_candidate.source_id,
        'originalId', v_candidate.original_id,
        'workspaceId', v_candidate.workspace_id,
        'versionId', v_candidate.version_id,
        'owners', pg_catalog.jsonb_build_array(v_owner)
      ));
    end if;
  end loop;

  v_clean := '[]'::jsonb;
  v_order := 0;
  for v_row in
    select value as element
    from pg_catalog.jsonb_array_elements(v_merged)
    order by nullif(value ->> 'pageStart', '')::integer nulls last,
             nullif(coalesce(value ->> 'pageEnd', value ->> 'pageStart'), '')::integer nulls last
  loop
    v_section := v_row.element;
    -- Keep pageStart/pageEnd as JSON numbers so content_hash matches live_hash.
    v_clean := v_clean || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'order', v_order,
        'label', v_section ->> 'label',
        'pageStart', nullif(v_section ->> 'pageStart', '')::integer,
        'pageEnd', nullif(v_section ->> 'pageEnd', '')::integer,
        'text', v_section ->> 'text'
      )
    );
    v_order := v_order + 1;
  end loop;

  v_hash := public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, v_clean);
  v_current_hash := public.tutor_knowledge_live_hash(v_draft.id);

  -- Would any non-canonical original be newly linked under ownership rules?
  v_would_link := false;
  for v_orig in
    select o.id as original_id, o.source_id, o.range_start, o.range_end
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_file.id
      and o.source_id is distinct from v_canonical
  loop
    if v_orig.source_id is not null and exists (
      select 1 from public.tutor_knowledge_versions av
      where av.source_id = v_orig.source_id and av.status = 'approved'
    ) then
      continue;
    end if;
    if v_orig.original_id = any (v_blocked_originals) then
      continue;
    end if;
    v_accounted := true;
    if v_orig.range_start is not null then
      for v_p in v_orig.range_start..coalesce(v_orig.range_end, v_orig.range_start) loop
        v_page_hit := false;
        for v_row in select value as element from pg_catalog.jsonb_array_elements(v_merged) loop
          v_rs := nullif(v_row.element ->> 'pageStart', '')::integer;
          v_re := nullif(coalesce(v_row.element ->> 'pageEnd', v_row.element ->> 'pageStart'), '')::integer;
          if v_rs is not null and v_p between v_rs and coalesce(v_re, v_rs)
             and exists (
               select 1
               from pg_catalog.jsonb_array_elements(coalesce(v_row.element -> 'owners', '[]'::jsonb)) own
               where (own ->> 'originalId')::uuid = v_orig.original_id
             ) then
            v_page_hit := true;
            exit;
          end if;
        end loop;
        if not v_page_hit then
          v_accounted := false;
          exit;
        end if;
      end loop;
    else
      v_accounted := exists (
        select 1
        from pg_catalog.jsonb_array_elements(v_merged) m
        where exists (
          select 1
          from pg_catalog.jsonb_array_elements(coalesce(m.value -> 'owners', '[]'::jsonb)) own
          where (own ->> 'originalId')::uuid = v_orig.original_id
        )
      );
    end if;
    if v_accounted then
      v_would_link := true;
      exit;
    end if;
  end loop;

  if v_current_hash = v_hash and not v_would_link then
    return pg_catalog.jsonb_build_object(
      'fileId', v_file.id,
      'canonicalSourceId', v_canonical,
      'draftVersionId', v_draft.id,
      'contentSha256', v_hash,
      'needsManualReview', v_needs_manual or pg_catalog.jsonb_array_length(v_conflicts) > 0,
      'approvedSiblings', v_approved_siblings,
      'linkedOriginals', '[]'::jsonb,
      'conflicts', v_conflicts,
      'blockedOriginalIds', pg_catalog.to_jsonb(v_blocked_originals),
      'supersededDraftSourceIds', '[]'::jsonb,
      'outcome', 'unchanged'
    );
  end if;

  delete from public.tutor_knowledge_sections where version_id = v_draft.id;
  update public.tutor_knowledge_versions
  set content_sha256 = v_hash,
      provenance_label = v_provenance,
      provenance_note = v_note,
      source_uri = v_uri
  where id = v_draft.id
  returning * into v_draft;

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
      nullif(v_section ->> 'pageStart', '')::integer,
      nullif(v_section ->> 'pageEnd', '')::integer,
      v_section ->> 'text'
    );
  end loop;

  if public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_hash then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  perform pg_catalog.set_config('eps.tutor_original_relink', '1', true);
  for v_orig in
    select o.id as original_id, o.source_id, o.range_start, o.range_end
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_file.id
      and o.source_id is distinct from v_canonical
    for update
  loop
    if v_orig.source_id is not null and exists (
      select 1 from public.tutor_knowledge_versions av
      where av.source_id = v_orig.source_id and av.status = 'approved'
    ) then
      continue;
    end if;
    -- Unresolved conflict for this original: never relink; never withdraw its source.
    if v_orig.original_id = any (v_blocked_originals) then
      v_needs_manual := true;
      continue;
    end if;
    v_accounted := true;
    if v_orig.range_start is not null then
      for v_p in v_orig.range_start..coalesce(v_orig.range_end, v_orig.range_start) loop
        v_page_hit := false;
        for v_row in select value as element from pg_catalog.jsonb_array_elements(v_merged) loop
          v_rs := nullif(v_row.element ->> 'pageStart', '')::integer;
          v_re := nullif(coalesce(v_row.element ->> 'pageEnd', v_row.element ->> 'pageStart'), '')::integer;
          -- Page coverage alone is insufficient: this original must own the preserved text.
          if v_rs is not null and v_p between v_rs and coalesce(v_re, v_rs)
             and exists (
               select 1
               from pg_catalog.jsonb_array_elements(coalesce(v_row.element -> 'owners', '[]'::jsonb)) own
               where (own ->> 'originalId')::uuid = v_orig.original_id
             ) then
            v_page_hit := true;
            exit;
          end if;
        end loop;
        if not v_page_hit then
          v_accounted := false;
          exit;
        end if;
      end loop;
    else
      v_accounted := exists (
        select 1
        from pg_catalog.jsonb_array_elements(v_merged) m
        where exists (
          select 1
          from pg_catalog.jsonb_array_elements(coalesce(m.value -> 'owners', '[]'::jsonb)) own
          where (own ->> 'originalId')::uuid = v_orig.original_id
        )
      );
    end if;
    if v_accounted then
      update public.tutor_knowledge_originals
      set source_id = v_canonical
      where id = v_orig.original_id;
      v_linked := v_linked || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'originalId', v_orig.original_id,
        'previousSourceId', v_orig.source_id
      ));
    elsif pg_catalog.jsonb_array_length(v_conflicts) > 0 then
      v_needs_manual := true;
    end if;
  end loop;
  perform pg_catalog.set_config('eps.tutor_original_relink', '', true);

  if pg_catalog.jsonb_array_length(v_conflicts) > 0 then
    v_needs_manual := true;
  end if;

  -- Previous draft sources whose originals were re-linked away must be handled
  -- explicitly so they do not remain as misleading standalone documents.
  -- Never withdraw while any original still belongs to the source, including
  -- blocked conflicting originals that were intentionally left associated.
  for v_row in
    select distinct (elem ->> 'previousSourceId')::uuid as source_id
    from pg_catalog.jsonb_array_elements(v_linked) elem
    where nullif(elem ->> 'previousSourceId', '') is not null
      and (elem ->> 'previousSourceId')::uuid is distinct from v_canonical
  loop
    if exists (
      select 1
      from public.tutor_knowledge_versions av
      where av.source_id = v_row.source_id and av.status = 'approved'
    ) then
      continue;
    end if;
    if exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.source_id = v_row.source_id
    ) then
      continue;
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_linked) linked
      where (linked ->> 'previousSourceId')::uuid is not distinct from v_row.source_id
        and (linked ->> 'originalId')::uuid = any (v_blocked_originals)
    ) then
      continue;
    end if;
    update public.tutor_knowledge_versions
    set status = 'withdrawn',
        withdrawn_at = pg_catalog.clock_timestamp(),
        withdrawn_by = v_actor,
        withdrawal_reason = 'superseded_by_curriculum_repair'
    where source_id = v_row.source_id
      and status = 'draft';
    if found then
      v_superseded := v_superseded || pg_catalog.to_jsonb(v_row.source_id);
    end if;
  end loop;

  perform public.admin_write_audit(
    v_actor,
    'repair_tutor_curriculum_document',
    'tutor_curriculum_file',
    v_file.id,
    pg_catalog.jsonb_build_object(
      'canonicalSourceId', v_canonical,
      'needsManualReview', v_needs_manual,
      'linked', v_linked,
      'approvedSiblings', v_approved_siblings,
      'conflicts', v_conflicts,
      'supersededDraftSourceIds', v_superseded,
      'contentSha256', v_hash,
      'outcome', v_outcome
    )
  );

  return pg_catalog.jsonb_build_object(
    'fileId', v_file.id,
    'canonicalSourceId', v_canonical,
    'draftVersionId', v_draft.id,
    'contentSha256', v_hash,
    'needsManualReview', v_needs_manual,
    'approvedSiblings', v_approved_siblings,
    'linkedOriginals', v_linked,
    'conflicts', v_conflicts,
    'blockedOriginalIds', pg_catalog.to_jsonb(v_blocked_originals),
    'supersededDraftSourceIds', v_superseded,
    'outcome', v_outcome
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

-- ---------------------------------------------------------------------------
-- admin_list_tutor_curriculum_originals
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_tutor_curriculum_originals(p_curriculum_file_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
  v_items jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;

  select * into v_file
  from public.tutor_curriculum_files
  where id = p_curriculum_file_id;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'originalId', o.id,
      'sourceId', o.source_id,
      'filename', o.filename,
      'contentSha256', o.content_sha256,
      'byteSize', o.byte_size,
      'rangeStart', o.range_start,
      'rangeEnd', o.range_end,
      'extractionNotes', pg_catalog.to_jsonb(o.extraction_notes),
      'createdAt', pg_catalog.to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'workspaceSaved', w.id is not null,
      'extractionReviewed', coalesce(w.extraction_reviewed, false),
      'documentTitle', w.document_title
    )
    order by o.range_start nulls last, o.id
  ), '[]'::jsonb)
  into v_items
  from public.tutor_knowledge_originals o
  left join public.tutor_knowledge_workspaces w on w.original_id = o.id
  where o.curriculum_file_id = v_file.id;

  return pg_catalog.jsonb_build_object(
    'fileId', v_file.id,
    'filename', v_file.filename,
    'pageCount', v_file.page_count,
    'contentSha256', v_file.content_sha256,
    'originals', v_items
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- admin_lookup_tutor_pdf_by_filename
-- Same normalised filename, different content → version/name conflict (not exact).
-- ---------------------------------------------------------------------------

create or replace function public.admin_lookup_tutor_pdf_by_filename(
  p_filename text,
  p_content_sha256 text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_name text := pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_filename, '')), '^.*[/\\]', ''));
  v_sha text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_content_sha256, '')));
  v_matches jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;
  if v_name = '' or pg_catalog.char_length(v_name) > 180 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_sha <> '' and v_sha !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(payload order by sort_at desc, sort_id), '[]'::jsonb)
    into v_matches
  from (
    select
      pg_catalog.jsonb_build_object(
        'kind', 'original',
        'originalId', o.id,
        'sourceId', o.source_id,
        'curriculumFileId', o.curriculum_file_id,
        'filename', o.filename,
        'contentSha256', o.content_sha256,
        'pageCount', null,
        'rangeStart', o.range_start,
        'rangeEnd', o.range_end
      ) as payload,
      o.created_at as sort_at,
      o.id::text as sort_id
    from public.tutor_knowledge_originals o
    where pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(o.filename), '^.*[/\\]', '')) = v_name
      and (v_sha = '' or o.content_sha256 is distinct from v_sha)
    union all
    select
      pg_catalog.jsonb_build_object(
        'kind', 'curriculum',
        'originalId', null,
        'sourceId', null,
        'curriculumFileId', f.id,
        'filename', f.filename,
        'contentSha256', f.content_sha256,
        'pageCount', f.page_count,
        'rangeStart', null,
        'rangeEnd', null
      ) as payload,
      f.created_at as sort_at,
      f.id::text as sort_id
    from public.tutor_curriculum_files f
    where f.status in ('ready', 'uploading')
      and pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(f.filename), '^.*[/\\]', '')) = v_name
      and (v_sha = '' or f.content_sha256 is distinct from v_sha)
  ) matches;

  if pg_catalog.jsonb_array_length(v_matches) = 0 then
    return pg_catalog.jsonb_build_object('kind', 'absent', 'normalizedFilename', v_name);
  end if;

  return pg_catalog.jsonb_build_object(
    'kind', 'filename_conflict',
    'normalizedFilename', v_name,
    'matches', v_matches
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) from public, anon, service_role;
grant execute on function public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text) to authenticated;

revoke all on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer, text) from public, anon, service_role;
grant execute on function public.admin_list_tutor_knowledge(text, text, uuid, text, text, text, text, text, integer, integer, text) to authenticated;

revoke all on function public.admin_report_tutor_duplicate_candidates() from public, anon, service_role;
grant execute on function public.admin_report_tutor_duplicate_candidates() to authenticated;

revoke all on function public.admin_repair_tutor_curriculum_document(uuid, uuid) from public, anon, service_role;
grant execute on function public.admin_repair_tutor_curriculum_document(uuid, uuid) to authenticated;

revoke all on function public.admin_list_tutor_curriculum_originals(uuid) from public, anon, service_role;
grant execute on function public.admin_list_tutor_curriculum_originals(uuid) to authenticated;

revoke all on function public.admin_lookup_tutor_pdf_by_filename(text, text) from public, anon, service_role;
grant execute on function public.admin_lookup_tutor_pdf_by_filename(text, text) to authenticated;
