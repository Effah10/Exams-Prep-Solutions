-- 084 Document-level withdraw for curriculum PDFs with multiple approved fragments.
-- Requires 083. Forward-only. Does not rewrite 083 or delete history rows.

create or replace function public.admin_withdraw_tutor_curriculum_document(
  p_curriculum_file_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_file public.tutor_curriculum_files%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_version_id uuid;
  v_source_id uuid;
  v_version_number integer;
  v_withdrawn jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  perform set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  perform v_actor;
  if char_length(v_reason) < 8 or char_length(v_reason) > 500 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_file
  from public.tutor_curriculum_files
  where id = p_curriculum_file_id
  for update;
  if not found or v_file.status is distinct from 'ready' then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  for v_source_id in
    select distinct o.source_id
    from public.tutor_knowledge_originals o
    where o.curriculum_file_id = v_file.id
      and o.source_id is not null
  loop
    v_version_id := null;
    v_version_number := null;
    select v.id, v.version_number
      into v_version_id, v_version_number
    from public.tutor_knowledge_versions v
    where v.source_id = v_source_id
      and v.status = 'approved'
    order by v.version_number desc, v.id
    for update of v
    limit 1;

    if not found or v_version_id is null then
      continue;
    end if;

    update public.tutor_knowledge_versions
    set status = 'withdrawn',
        withdrawn_at = clock_timestamp(),
        withdrawn_by = v_actor,
        withdrawal_reason = v_reason
    where id = v_version_id
      and status = 'approved';

    if found then
      v_count := v_count + 1;
      v_withdrawn := v_withdrawn || jsonb_build_array(jsonb_build_object(
        'sourceId', v_source_id,
        'versionId', v_version_id,
        'versionNumber', v_version_number
      ));
      perform public.admin_write_audit(
        v_actor,
        'withdraw_tutor_curriculum_document_version',
        'tutor_knowledge_version',
        v_version_id,
        jsonb_build_object(
          'curriculumFileId', v_file.id,
          'sourceId', v_source_id,
          'versionNumber', v_version_number,
          'reason', v_reason
        )
      );
    end if;
  end loop;

  if v_count < 1 then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'withdraw_tutor_curriculum_document',
    'tutor_curriculum_file',
    v_file.id,
    jsonb_build_object(
      'filename', v_file.filename,
      'withdrawnCount', v_count,
      'versions', v_withdrawn,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'fileId', v_file.id,
    'withdrawnCount', v_count,
    'versions', v_withdrawn,
    'outcome', 'withdrawn'
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_withdraw_tutor_curriculum_document(uuid, text) from public, anon, service_role;
grant execute on function public.admin_withdraw_tutor_curriculum_document(uuid, text) to authenticated;
