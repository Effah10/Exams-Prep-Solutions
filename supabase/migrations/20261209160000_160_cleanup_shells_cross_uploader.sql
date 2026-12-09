-- 160: Replace admin_cleanup_import_shells with an explicit reviewed definition.
-- Cause: 156 introduced `elsif b.created_by is distinct from auth.uid() then reason := 'not_owner'`.
-- Migration 157 tried to strip that branch with a whitespace-sensitive pg_get_functiondef replace,
-- which can no-op when Postgres reformats the body. 159's verifier correctly fails when the
-- denial remains. This migration installs the intended body deterministically.

create or replace function public.admin_cleanup_import_shells(
  p_batch_ids uuid[],
  p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  outcome text;
  reason text;
  results jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for batch_id in
    select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    if p_confirm then
      select * into b from public.import_batches where id = batch_id for update;
    else
      select * into b from public.import_batches where id = batch_id;
    end if;

    outcome := 'protected';
    reason := 'unknown';

    if b.id is null then
      reason := 'unknown';
    elsif b.status is distinct from 'abandoned' then
      reason := 'not_abandoned';
    elsif b.exam_paper_id is not null then
      reason := 'has_paper';
    elsif b.import_group_id is not null then
      reason := 'has_paper';
    elsif b.storage_path is not null then
      reason := 'has_storage';
    elsif b.answer_key is not null or b.answer_match_summary is not null then
      reason := 'has_answers';
    elsif exists (select 1 from public.import_batch_items i where i.batch_id = b.id) then
      reason := 'has_items';
    elsif exists (select 1 from public.import_batch_sections s where s.batch_id = b.id) then
      reason := 'has_sections';
    elsif b.extracted_at is not null or b.completed_at is not null then
      reason := 'has_items';
    else
      outcome := 'eligible';
      reason := null;
      if p_confirm then
        perform public.admin_write_audit(
          auth.uid(),
          'import_delete_abandoned',
          'import_batches',
          b.id,
          jsonb_build_object(
            'filename', b.source_filename,
            'sha256', b.source_sha256,
            'emptyShell', true,
            'uploaderId', b.created_by
          )
        );
        delete from public.import_batches where id = b.id;
        outcome := 'deleted';
      end if;
    end if;

    results := results || jsonb_build_array(
      case
        when reason is null then jsonb_build_object('id', batch_id, 'outcome', outcome)
        else jsonb_build_object('id', batch_id, 'outcome', outcome, 'reason', reason)
      end
    );
  end loop;

  return results;
end;
$$;

revoke all on function public.admin_cleanup_import_shells(uuid[], boolean) from public, anon;
grant execute on function public.admin_cleanup_import_shells(uuid[], boolean) to authenticated;

comment on function public.admin_cleanup_import_shells(uuid[], boolean) is
  'Deletes empty abandoned import shells. Requires content.delete. Uploader is recorded in audit; ownership is not required.';

-- Re-assert the 159 retarget contract after the explicit repair.
do $draft_reset_retarget_verify$
declare
  signature text;
  definition text;
  require_unlinked constant text[] := array[
    'public.admin_remove_import_item(uuid,boolean)',
    'public.admin_remove_theory_import_item(uuid,boolean)',
    'public.admin_remove_import_batch(uuid,boolean)',
    'public.admin_delete_abandoned_import(uuid,boolean)'
  ];
begin
  foreach signature in array array[
    'public.admin_delete_exam_paper(uuid)',
    'public.admin_delete_abandoned_import(uuid,boolean)',
    'public.admin_remove_import_item(uuid,boolean)',
    'public.admin_remove_import_batch(uuid,boolean)',
    'public.admin_remove_theory_import_item(uuid,boolean)',
    'public.admin_cleanup_import_shells(uuid[],boolean)',
    'public.admin_preview_import_removal(uuid)'
  ]
  loop
    definition := pg_get_functiondef(to_regprocedure(signature));
    if definition is null then
      raise exception 'Missing destructive RPC %', signature;
    end if;
    if position('content.delete' in definition) = 0 then
      raise exception '% missing content.delete permission', signature;
    end if;
    if position('created_by <> v_uid' in definition) > 0
       or position('created_by is distinct from auth.uid()' in definition) > 0
       or position('reason := ''not_owner''' in definition) > 0 then
      raise exception '% still has owner-only denial', signature;
    end if;
    if signature = any (require_unlinked)
       and position('require_unlinked_import_removal' in definition) = 0 then
      raise exception '% missing require_unlinked_import_removal', signature;
    end if;
  end loop;
end;
$draft_reset_retarget_verify$;
