-- 091 Explicit workspace metadata confirmation; retained approved siblings do not block prepare.
-- Requires 087–090.

-- ---------------------------------------------------------------------------
-- Confirm suggested workspace metadata as-is (sets extraction_reviewed).
-- Requires the displayed workspace hash under the row lock.
-- ---------------------------------------------------------------------------
drop function if exists public.admin_confirm_tutor_workspace_metadata(uuid);

create or replace function public.admin_confirm_tutor_workspace_metadata(
  p_original_id uuid,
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
  v_expected text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_expected_revision, ''))), '');
  v_hash text;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  perform v_actor;

  if p_original_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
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
  if not found then
    raise exception 'TUTOR_REVIEW' using errcode = 'P0001';
  end if;

  -- Refuse confirming values the staff has not seen.
  if v_expected is null or v_workspace.content_sha256 is distinct from v_expected then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  if v_workspace.extraction_reviewed is true then
    return pg_catalog.jsonb_build_object(
      'originalId', v_original.id,
      'workspaceId', v_workspace.id,
      'contentSha256', v_workspace.content_sha256,
      'extractionReviewed', true,
      'rangeStart', v_original.range_start,
      'rangeEnd', v_original.range_end,
      'documentTitle', v_workspace.document_title,
      'outcome', 'already_confirmed'
    );
  end if;

  v_hash := public.tutor_workspace_hash(
    v_workspace.document_title,
    v_workspace.subject_id,
    v_workspace.resource_kind,
    v_workspace.country_code,
    v_workspace.curriculum_code,
    v_workspace.level_code,
    v_workspace.language_code,
    v_workspace.provenance_label,
    v_workspace.provenance_note,
    v_workspace.source_uri,
    v_workspace.sections,
    true
  );

  update public.tutor_knowledge_workspaces
  set extraction_reviewed = true,
      content_sha256 = v_hash,
      updated_at = pg_catalog.now()
  where id = v_workspace.id
  returning * into v_workspace;

  perform public.admin_write_audit(
    v_actor,
    'confirm_tutor_workspace_metadata',
    'tutor_knowledge_workspace',
    v_workspace.id,
    pg_catalog.jsonb_build_object(
      'originalId', v_original.id,
      'contentSha256', v_hash,
      'expectedRevision', v_expected,
      'rangeStart', v_original.range_start,
      'rangeEnd', v_original.range_end,
      'outcome', 'confirmed'
    )
  );

  return pg_catalog.jsonb_build_object(
    'originalId', v_original.id,
    'workspaceId', v_workspace.id,
    'contentSha256', v_hash,
    'extractionReviewed', true,
    'rangeStart', v_original.range_start,
    'rangeEnd', v_original.range_end,
    'documentTitle', v_workspace.document_title,
    'outcome', 'confirmed'
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_confirm_tutor_workspace_metadata(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_confirm_tutor_workspace_metadata(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Repair: set retainedApprovedSiblingsOnly from known needsManualReview reasons.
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
  v_reason_siblings boolean := false;
  v_reason_other boolean := false;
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
    v_reason_siblings := true;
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
        v_reason_other := true;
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
      'retainedApprovedSiblingsOnly', v_reason_siblings and not v_reason_other and (v_needs_manual or pg_catalog.jsonb_array_length(v_conflicts) > 0),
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
      v_reason_other := true;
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
      v_reason_other := true;
      v_needs_manual := true;
    end if;
  end loop;
  perform pg_catalog.set_config('eps.tutor_original_relink', '', true);

  if pg_catalog.jsonb_array_length(v_conflicts) > 0 then
    v_reason_other := true;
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
      'retainedApprovedSiblingsOnly', v_reason_siblings and not v_reason_other and v_needs_manual,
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
    'retainedApprovedSiblingsOnly', v_reason_siblings and not v_reason_other and v_needs_manual,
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

revoke all on function public.admin_repair_tutor_curriculum_document(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.admin_repair_tutor_curriculum_document(uuid, uuid) to authenticated;
-- ---------------------------------------------------------------------------
-- Prepare: keep conflict blocks; do not block on retained approved siblings alone.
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
  v_fully_approved boolean := false;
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
  end if;

  -- 086 display status: partial PDF coverage (e.g. 40/100) is mixed, not approved.
  v_fully_approved := public.tutor_prepare_document_fully_approved(
    v_file_id,
    v_source.id,
    v_draft.id is not null
      or v_pending_unlinked
      or v_pending_workspace
      or v_sibling_draft
  );

  if v_draft.id is null
     and v_approved.id is not null
     and v_fully_approved then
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
    -- Clear only when repair explicitly establishes retained approved siblings as sole reason.
    if coalesce((v_repair ->> 'retainedApprovedSiblingsOnly')::boolean, false) then
      v_needs_review := false;
    end if;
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

    select exists (
      select 1
      from public.tutor_knowledge_originals o
      join public.tutor_knowledge_versions v on v.source_id = o.source_id and v.status = 'draft'
      where o.curriculum_file_id = v_file_id
        and o.source_id is not null
        and o.source_id is distinct from v_source.id
    ) into v_sibling_draft;

    -- Post-repair already_approved also requires full PDF completeness via 086.
    v_fully_approved := public.tutor_prepare_document_fully_approved(
      v_file_id,
      v_source.id,
      v_draft.id is not null
        or v_pending_unlinked
        or v_sibling_draft
    );

    if v_draft.id is null
       and v_approved.id is not null
       and v_fully_approved then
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
-- List originals: expose workspace revision for confirm-as-shown.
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
      'workspaceContentSha256', w.content_sha256,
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

revoke all on function public.admin_list_tutor_curriculum_originals(uuid)
  from public, anon, service_role;
grant execute on function public.admin_list_tutor_curriculum_originals(uuid) to authenticated;

