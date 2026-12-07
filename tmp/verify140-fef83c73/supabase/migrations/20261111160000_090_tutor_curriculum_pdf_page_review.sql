-- 090 Curriculum-file PDF page locate + empty/blank review state for the editor.
-- Requires 089. empty:N pages stay unresolved until visual blank confirmation.

-- Full stored PDF for a curriculum file (no fragment range clamp).
create or replace function public.admin_locate_tutor_curriculum_pdf(
  p_curriculum_file_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;

  if p_curriculum_file_id is null then
    return pg_catalog.jsonb_build_object('kind', 'none');
  end if;

  select * into v_file
  from public.tutor_curriculum_files
  where id = p_curriculum_file_id;

  if not found or v_file.status is distinct from 'ready' or v_file.storage_path is null then
    return pg_catalog.jsonb_build_object('kind', 'none');
  end if;

  return pg_catalog.jsonb_build_object(
    'kind', 'object',
    'sha256', v_file.content_sha256,
    'rangeStart', null,
    'rangeEnd', null,
    'pageCount', v_file.page_count,
    'storagePath', v_file.storage_path
  );
end;
$fn$;

revoke all on function public.admin_locate_tutor_curriculum_pdf(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_locate_tutor_curriculum_pdf(uuid) to authenticated;

-- Document empty:N + verified blanks for the review UI (content.view).
create or replace function public.admin_read_tutor_document_page_review(
  p_curriculum_file_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_empty integer[];
  v_blank integer[];
  v_open integer[] := array[]::integer[];
  v_page integer;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;

  if p_curriculum_file_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.tutor_curriculum_files f where f.id = p_curriculum_file_id
  ) then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_empty := public.tutor_document_empty_text_pages(p_curriculum_file_id);
  v_blank := public.tutor_document_verified_blank_pages(p_curriculum_file_id);

  foreach v_page in array coalesce(v_empty, array[]::integer[]) loop
    if not v_page = any (coalesce(v_blank, array[]::integer[])) then
      v_open := v_open || v_page;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object(
    'curriculumFileId', p_curriculum_file_id,
    'emptyPages', to_jsonb(coalesce(v_open, array[]::integer[])),
    'blankPages', to_jsonb(coalesce(v_blank, array[]::integer[]))
  );
end;
$fn$;

revoke all on function public.admin_read_tutor_document_page_review(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_read_tutor_document_page_review(uuid) to authenticated;
