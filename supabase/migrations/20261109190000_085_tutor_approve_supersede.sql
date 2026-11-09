-- 085 Approve may supersede one live approved revision on the same source.
-- Previous approved rows become withdrawn history (citations kept). Forward-only after 084.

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

  select exists (
    select 1
    from public.tutor_knowledge_originals original
    cross join lateral unnest(original.extraction_notes) note
    where original.source_id = v_source.id
      and note ~ '^incomplete:[1-9][0-9]{0,3}-[1-9][0-9]{0,3}$'
  ) into v_incomplete;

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
  v_file_id uuid;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_approved public.tutor_knowledge_versions%rowtype;
  v_expected text := nullif(lower(btrim(coalesce(p_expected_revision, ''))), '');
  v_repair jsonb;
  v_needs_review boolean := false;
  v_conflicts jsonb := '[]'::jsonb;
begin
  perform set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  perform v_actor;

  if p_source_id is not null then
    select * into v_source
    from public.tutor_knowledge_sources
    where id = p_source_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
  elsif p_curriculum_file_id is not null then
    select s.* into v_source
    from public.tutor_knowledge_originals o
    join public.tutor_knowledge_sources s on s.id = o.source_id
    where o.curriculum_file_id = p_curriculum_file_id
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
  else
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select o.curriculum_file_id into v_file_id
  from public.tutor_knowledge_originals o
  where o.source_id = v_source.id
  order by o.created_at, o.id
  limit 1;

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

  -- Already fully approved with no draft: successful no-op for retry/resume.
  if v_draft.id is null and v_approved.id is not null then
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_approved.id,
      'versionNumber', v_approved.version_number,
      'contentSha256', v_approved.content_sha256,
      'status', 'approved',
      'outcome', 'already_approved',
      'curriculumFileId', v_file_id,
      'prepared', false
    );
  end if;

  if v_file_id is not null then
    begin
      v_repair := public.admin_repair_tutor_curriculum_document(v_file_id, v_source.id);
    exception
      when others then
        if sqlerrm like '%TUTOR_%' then
          raise;
        end if;
        v_repair := null;
    end;
    if v_repair is not null then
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
    end if;

    select * into v_draft
    from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status = 'draft'
    for update;
  end if;

  if v_draft.id is null then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_expected is not null
     and v_draft.content_sha256 is distinct from v_expected
     and public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_expected then
    -- Client was behind; return the prepared live revision for a resume retry.
    return jsonb_build_object(
      'sourceId', v_source.id,
      'versionId', v_draft.id,
      'versionNumber', v_draft.version_number,
      'contentSha256', v_draft.content_sha256,
      'status', 'draft',
      'outcome', 'revision_changed',
      'curriculumFileId', v_file_id,
      'prepared', true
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
    'hasApprovedPredecessor', v_approved.id is not null
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_prepare_tutor_document_approval(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.admin_prepare_tutor_document_approval(uuid, uuid, text) to authenticated;
