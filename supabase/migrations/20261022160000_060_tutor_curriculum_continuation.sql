-- 060 List curriculum ranges and reuse document details for the next batch.
-- Requires 059. Does not edit 053–059, does not delete storage objects,
-- and does not change a ready file, an approved version, or stored extraction text.

create or replace function public.admin_list_tutor_curriculum_ranges(p_file_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
  v_ranges jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_file
  from public.tutor_curriculum_files
  where id = p_file_id;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'originalId', original.id,
    'rangeStart', original.range_start,
    'rangeEnd', original.range_end,
    'sourceId', original.source_id
  ) order by original.range_start), '[]'::jsonb)
  into v_ranges
  from public.tutor_knowledge_originals original
  where original.curriculum_file_id = v_file.id;
  return pg_catalog.jsonb_build_object(
    'fileId', v_file.id,
    'filename', v_file.filename,
    'pageCount', v_file.page_count,
    'ranges', v_ranges
  );
end;
$fn$;

create or replace function public.admin_read_tutor_curriculum_batch(p_original_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_listed jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id;
  if not found or v_original.curriculum_file_id is null then
    return 'null'::jsonb;
  end if;
  v_listed := public.admin_list_tutor_curriculum_ranges(v_original.curriculum_file_id);
  return v_listed || pg_catalog.jsonb_build_object(
    'rangeStart', v_original.range_start,
    'rangeEnd', v_original.range_end
  );
end;
$fn$;

create or replace function public.admin_seed_tutor_curriculum_workspace(
  p_original_id uuid,
  p_source_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
  v_version public.tutor_knowledge_versions%rowtype;
  v_workspace public.tutor_knowledge_workspaces%rowtype;
  v_sections jsonb := '[]'::jsonb;
  v_hash text;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.curriculum_file_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_original.source_id is not null then
    raise exception 'TUTOR_LINKED' using errcode = 'P0001';
  end if;
  select * into v_source
  from public.tutor_knowledge_sources
  where id = p_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  -- Metadata may come only from a source already linked to this stored PDF.
  perform 1
  from public.tutor_knowledge_originals linked
  where linked.source_id = v_source.id
    and linked.curriculum_file_id = v_original.curriculum_file_id
  order by linked.id
  limit 1
  for update;
  if not found then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_workspace
  from public.tutor_knowledge_workspaces
  where original_id = v_original.id
  for update;
  if found then
    return pg_catalog.jsonb_build_object('seeded', false, 'contentSha256', v_workspace.content_sha256);
  end if;
  select * into v_version
  from public.tutor_knowledge_versions
  where source_id = v_source.id
  order by version_number desc
  limit 1
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  v_hash := public.tutor_workspace_hash(
    v_source.document_title,
    v_source.subject_id,
    v_source.resource_kind,
    v_source.country_code,
    v_source.curriculum_code,
    v_source.level_code,
    v_source.language_code,
    v_version.provenance_label,
    v_version.provenance_note,
    v_version.source_uri,
    v_sections,
    false
  );
  insert into public.tutor_knowledge_workspaces (
    original_id, created_by, document_title, subject_id, resource_kind,
    country_code, curriculum_code, level_code, language_code,
    provenance_label, provenance_note, source_uri, sections, extraction_reviewed, content_sha256
  ) values (
    v_original.id, v_actor, v_source.document_title, v_source.subject_id, v_source.resource_kind,
    v_source.country_code, v_source.curriculum_code, v_source.level_code, v_source.language_code,
    v_version.provenance_label, v_version.provenance_note, v_version.source_uri, v_sections, false, v_hash
  );
  perform public.admin_write_audit(
    v_actor,
    'seed_tutor_curriculum_workspace',
    'tutor_knowledge_workspace',
    v_original.id,
    pg_catalog.jsonb_build_object(
      'originalId', v_original.id,
      'sourceId', v_source.id,
      'contentSha256', v_hash,
      'outcome', 'seeded'
    )
  );
  return pg_catalog.jsonb_build_object('seeded', true, 'contentSha256', v_hash);
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_list_tutor_curriculum_ranges(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_read_tutor_curriculum_batch(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_seed_tutor_curriculum_workspace(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_tutor_curriculum_ranges(uuid) to authenticated;
grant execute on function public.admin_read_tutor_curriculum_batch(uuid) to authenticated;
grant execute on function public.admin_seed_tutor_curriculum_workspace(uuid, uuid) to authenticated;
