-- 059 One-page preview location for a tutor PDF. Requires 058. Does not edit 053–058.
--
-- The preview route renders one page after this lookup. The function returns
-- no PDF bytes and no seal. A curriculum file stays in private storage.

create or replace function public.admin_locate_tutor_pdf(p_original_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id;
  if not found or v_original.mime_type is distinct from 'application/pdf' then
    return pg_catalog.jsonb_build_object('kind', 'none');
  end if;
  if v_original.original_bytes is not null then
    return pg_catalog.jsonb_build_object(
      'kind', 'bytes',
      'sha256', v_original.content_sha256,
      'rangeStart', null,
      'rangeEnd', null,
      'pageCount', null,
      'storagePath', null
    );
  end if;
  if v_original.curriculum_file_id is null then
    return pg_catalog.jsonb_build_object('kind', 'none');
  end if;
  select * into v_file
  from public.tutor_curriculum_files
  where id = v_original.curriculum_file_id;
  if not found or v_file.status is distinct from 'ready' or v_file.storage_path is null then
    return pg_catalog.jsonb_build_object('kind', 'none');
  end if;
  return pg_catalog.jsonb_build_object(
    'kind', 'object',
    'sha256', v_file.content_sha256,
    'rangeStart', v_original.range_start,
    'rangeEnd', v_original.range_end,
    'pageCount', v_file.page_count,
    'storagePath', v_file.storage_path
  );
end;
$fn$;

create or replace function public.admin_read_tutor_pdf_bytes(p_original_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id;
  if not found or v_original.mime_type is distinct from 'application/pdf' or v_original.original_bytes is null then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if pg_catalog.octet_length(v_original.original_bytes) > 1500000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  return pg_catalog.encode(v_original.original_bytes, 'base64');
end;
$fn$;

revoke all on function public.admin_locate_tutor_pdf(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_read_tutor_pdf_bytes(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_locate_tutor_pdf(uuid) to authenticated;
grant execute on function public.admin_read_tutor_pdf_bytes(uuid) to authenticated;
