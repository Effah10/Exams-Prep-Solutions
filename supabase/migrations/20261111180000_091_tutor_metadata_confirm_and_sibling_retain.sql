-- 091 Explicit workspace metadata confirmation; retained approved siblings do not block prepare.
-- Requires 087–090.

-- ---------------------------------------------------------------------------
-- Confirm suggested workspace metadata as-is (sets extraction_reviewed).
-- ---------------------------------------------------------------------------
create or replace function public.admin_confirm_tutor_workspace_metadata(
  p_original_id uuid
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

revoke all on function public.admin_confirm_tutor_workspace_metadata(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_confirm_tutor_workspace_metadata(uuid) to authenticated;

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
    -- Retained approved siblings alone are not a prepare block (siblingLive / 089).
    if v_needs_review
       and jsonb_array_length(v_conflicts) = 0
       and jsonb_array_length(coalesce(v_repair -> 'blockedOriginalIds', '[]'::jsonb)) = 0 then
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

