-- 085 Approve may supersede one live approved revision on the same source.
-- Previous approved rows become withdrawn history (citations kept). Forward-only after 084.
-- Prepare consolidates the whole curriculum document before already_approved; repair
-- failures stop preparation; locks curriculum file before source/version rows.

-- ---------------------------------------------------------------------------
-- Outstanding incomplete extraction for a source / its curriculum document.
-- Historical incomplete:* notes that are fully covered by sibling ranges do not block.
-- Genuine uncovered gaps (vs page_count or uncovered note pages) still block unless
-- the draft accepted partial scope.
-- ---------------------------------------------------------------------------
create or replace function public.tutor_document_extraction_incomplete(p_source_id uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_file_id uuid;
  v_page_count integer;
  v_covered integer[] := array[]::integer[];
  v_note_pages integer[] := array[]::integer[];
  v_p integer;
  v_start integer;
  v_end integer;
  v_rec record;
  v_note text;
begin
  if p_source_id is null then
    return false;
  end if;

  select o.curriculum_file_id
    into v_file_id
  from public.tutor_knowledge_originals o
  where o.source_id = p_source_id
    and o.curriculum_file_id is not null
  order by o.created_at, o.id
  limit 1;

  if v_file_id is not null then
    select f.page_count into v_page_count
    from public.tutor_curriculum_files f
    where f.id = v_file_id;

    for v_rec in
      select o.range_start, o.range_end, o.extraction_notes
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
    loop
      if v_rec.range_start is not null and v_rec.range_end is not null
         and v_rec.range_end >= v_rec.range_start then
        for v_p in v_rec.range_start..v_rec.range_end loop
          if not v_p = any (v_covered) then
            v_covered := v_covered || v_p;
          end if;
        end loop;
      end if;
      if v_rec.extraction_notes is not null then
        foreach v_note in array v_rec.extraction_notes loop
          if v_note ~ '^incomplete:[1-9][0-9]{0,3}-[1-9][0-9]{0,3}$' then
            v_start := split_part(substr(v_note, 12), '-', 1)::integer;
            v_end := split_part(substr(v_note, 12), '-', 2)::integer;
            if v_end >= v_start then
              for v_p in v_start..v_end loop
                if not v_p = any (v_note_pages) then
                  v_note_pages := v_note_pages || v_p;
                end if;
              end loop;
            end if;
          end if;
        end loop;
      end if;
    end loop;
  else
    for v_rec in
      select o.range_start, o.range_end, o.extraction_notes
      from public.tutor_knowledge_originals o
      where o.source_id = p_source_id
    loop
      if v_rec.range_start is not null and v_rec.range_end is not null
         and v_rec.range_end >= v_rec.range_start then
        for v_p in v_rec.range_start..v_rec.range_end loop
          if not v_p = any (v_covered) then
            v_covered := v_covered || v_p;
          end if;
        end loop;
      end if;
      if v_rec.extraction_notes is not null then
        foreach v_note in array v_rec.extraction_notes loop
          if v_note ~ '^incomplete:[1-9][0-9]{0,3}-[1-9][0-9]{0,3}$' then
            v_start := split_part(substr(v_note, 12), '-', 1)::integer;
            v_end := split_part(substr(v_note, 12), '-', 2)::integer;
            if v_end >= v_start then
              for v_p in v_start..v_end loop
                if not v_p = any (v_note_pages) then
                  v_note_pages := v_note_pages || v_p;
                end if;
              end loop;
            end if;
          end if;
        end loop;
      end if;
    end loop;
  end if;

  -- Note pages still not covered by any extracted range remain outstanding.
  if pg_catalog.array_length(v_note_pages, 1) is not null then
    foreach v_p in array v_note_pages loop
      if not v_p = any (v_covered) then
        return true;
      end if;
    end loop;
  end if;

  -- Genuine gaps against the stored PDF page count.
  if v_page_count is not null and v_page_count > 0 then
    for v_p in 1..v_page_count loop
      if not v_p = any (v_covered) then
        return true;
      end if;
    end loop;
  end if;

  return false;
end;
$fn$;

revoke all on function public.tutor_document_extraction_incomplete(uuid) from public, anon, authenticated, service_role;

-- Draft section scope summary for review acknowledgement.
create or replace function public.tutor_document_draft_scope(p_version_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $fn$
  select case
    when p_version_id is null then null
    else jsonb_build_object(
      'sectionCount', coalesce((
        select count(*)::integer from public.tutor_knowledge_sections s where s.version_id = p_version_id
      ), 0),
      'pageStart', (
        select min(s.page_start) from public.tutor_knowledge_sections s where s.version_id = p_version_id
      ),
      'pageEnd', (
        select max(coalesce(s.page_end, s.page_start)) from public.tutor_knowledge_sections s where s.version_id = p_version_id
      )
    )
  end;
$fn$;

revoke all on function public.tutor_document_draft_scope(uuid) from public, anon, authenticated, service_role;

create or replace function public.admin_approve_tutor_knowledge_version(
  p_version_id uuid,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_expected text := lower(btrim(coalesce(p_expected_revision, '')));
  v_source_id uuid;
  v_live text;
  v_version public.tutor_knowledge_versions%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
  v_previous public.tutor_knowledge_versions%rowtype;
  v_incomplete boolean := false;
  v_reason text;
  v_file_id uuid;
begin
  perform set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  if v_expected !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select source_id into v_source_id
  from public.tutor_knowledge_versions
  where id = p_version_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- Prefer curriculum-file lock first when this source belongs to a stored PDF.
  select o.curriculum_file_id into v_file_id
  from public.tutor_knowledge_originals o
  where o.source_id = v_source_id
    and o.curriculum_file_id is not null
  order by o.created_at, o.id
  limit 1;
  if v_file_id is not null then
    perform 1
    from public.tutor_curriculum_files f
    where f.id = v_file_id
    for update;
  end if;

  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_version
  from public.tutor_knowledge_versions
  where id = p_version_id
  for update;
  if not found or v_version.source_id is distinct from v_source.id then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- Idempotent: the intended revision is already the live approved version.
  if v_version.status = 'approved'
     and v_version.content_sha256 = v_expected
     and public.tutor_knowledge_live_hash(v_version.id) = v_expected then
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_version.id,
      'versionNumber', v_version.version_number,
      'status', 'approved',
      'contentSha256', v_version.content_sha256,
      'outcome', 'already_approved'
    );
  end if;

  v_live := public.tutor_knowledge_live_hash(v_version.id);
  if v_version.status is distinct from 'draft'
     or v_version.content_sha256 is distinct from v_expected
     or v_live is distinct from v_expected then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.tutor_knowledge_sections where version_id = v_version.id
  ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_incomplete := public.tutor_document_extraction_incomplete(v_source.id);

  if v_incomplete and v_version.accepted_partial_extraction is distinct from true then
    raise exception 'TUTOR_INCOMPLETE' using errcode = 'P0001';
  end if;
  if v_incomplete and (
       v_version.provenance_note is null
       or v_version.provenance_note !~* 'partial|incomplete|pages?\s+[0-9]'
     ) then
    raise exception 'TUTOR_INCOMPLETE' using errcode = 'P0001';
  end if;

  -- Version replacement lifecycle: withdraw the live approved row, then approve this draft.
  -- History and citation rows stay. Unique one-approved index remains enforced.
  select * into v_previous
  from public.tutor_knowledge_versions
  where source_id = v_source.id
    and status = 'approved'
    and id is distinct from v_version.id
  for update;
  if found then
    v_reason := 'superseded_by_version_' || v_version.version_number::text || '_approval';
    if char_length(v_reason) < 8 then
      v_reason := 'superseded_by_newer_approval';
    end if;
    update public.tutor_knowledge_versions
    set status = 'withdrawn',
        withdrawn_by = v_actor,
        withdrawn_at = clock_timestamp(),
        withdrawal_reason = v_reason
    where id = v_previous.id
      and status = 'approved';
    if not found then
      raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
    end if;
    perform public.admin_write_audit(
      v_actor,
      'supersede_tutor_knowledge_version',
      'tutor_knowledge_version',
      v_previous.id,
      jsonb_build_object(
        'sourceId', v_source.id,
        'supersededVersionNumber', v_previous.version_number,
        'replacementVersionId', v_version.id,
        'replacementVersionNumber', v_version.version_number,
        'reason', v_reason
      )
    );
  end if;

  update public.tutor_knowledge_versions
  set status = 'approved',
      approved_by = v_actor,
      approved_at = clock_timestamp()
  where id = v_version.id
    and status = 'draft'
    and content_sha256 = v_expected
  returning * into v_version;
  if not found then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'approve_tutor_knowledge_version',
    'tutor_knowledge_version',
    v_version.id,
    jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_version.version_number,
      'resourceKind', v_source.resource_kind,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id,
      'contentSha256', v_version.content_sha256,
      'acceptedPartialExtraction', v_version.accepted_partial_extraction,
      'supersededPrevious', v_previous.id is not null
    )
  );

  return jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_version.id,
    'versionNumber', v_version.version_number,
    'status', 'approved',
    'contentSha256', v_version.content_sha256,
    'outcome', case when v_previous.id is not null then 'replaced' else 'approved' end
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when unique_violation then
    raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_approve_tutor_knowledge_version(uuid, text) from public, anon, service_role;
grant execute on function public.admin_approve_tutor_knowledge_version(uuid, text) to authenticated;

-- Prepare a consolidated draft for a curriculum document, then approve with the fresh hash.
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

  -- Resolve curriculum file without taking source locks first.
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

  -- Lock ordering: curriculum file → source → versions (same family as convert/repair).
  if v_file_id is not null then
    select * into v_file
    from public.tutor_curriculum_files
    where id = v_file_id
    for update;
    if not found or v_file.status is distinct from 'ready' then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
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

  -- Already fully approved only when the whole curriculum document has no pending work.
  -- An approved final fragment with no draft on its own source is not enough.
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
    -- Do not swallow unexpected repair failures; stop with the raised diagnostic.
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
        'repair', v_repair
      );
    end if;

    -- Repair may have created/updated the canonical draft; re-lock it.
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

    -- After successful repair, re-check full-document completion for idempotent retries.
    select exists (
      select 1
      from public.tutor_knowledge_originals o
      where o.curriculum_file_id = v_file_id
        and o.source_id is null
    ) into v_pending_unlinked;

    if v_draft.id is null
       and v_approved.id is not null
       and not v_pending_unlinked then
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

  -- Acknowledgement is required when the caller has not supplied a reviewed revision
  -- hash, or when the prepared draft differs from that reviewed hash.
  -- A null p_expected_revision must never report requiresAcknowledgement=false for a new draft.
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
