-- Keep staged records and their review reasons available for the publication check.
-- Archiving and the existing transactional reparse workflows keep their semantics.
create function public.require_unlinked_import_removal(p_batch_id uuid, p_item_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  lock table public.import_batch_sections in share mode nowait;
  if exists (
    select 1
    from public.import_batches b
    join public.import_batch_items i on i.batch_id = b.id
    left join public.import_batch_sections s on s.id = i.section_id
    left join public.exam_papers p on p.id = b.exam_paper_id
    where b.id = p_batch_id and (p_item_id is null or i.id = p_item_id)
      and b.document_role is distinct from 'answers'
      and (s.exam_paper_id is not null or (p.id is not null
        and (p.paper_type = 'mixed' or p.paper_type::text = coalesce(i.item_kind, 'objective'))))
  ) then
    raise exception 'IMPORT_LINKED_REMOVAL_REQUIRES_REVIEW' using errcode = '23514';
  end if;
end;
$$;
revoke all on function public.require_unlinked_import_removal(uuid, uuid) from public, anon, authenticated;

do $migration$
declare
  target record;
  definition text;
  owner_check constant text := 'if v_batch.created_by <> v_uid then raise exception ''ADMIN_PERMISSION_DENIED'' using errcode = ''42501''; end if;';
begin
  for target in select * from (values
    ('public.admin_remove_import_item(uuid,boolean)', 'p_item_id'),
    ('public.admin_remove_theory_import_item(uuid,boolean)', 'p_item_id'),
    ('public.admin_remove_import_batch(uuid,boolean)', 'null'),
    ('public.admin_delete_abandoned_import(uuid,boolean)', 'null')
  ) as definitions(signature, item_argument)
  loop
    definition := pg_get_functiondef(to_regprocedure(target.signature));
    if definition is null or
      length(definition) - length(replace(definition, owner_check, '')) <> length(owner_check) then
      raise exception 'Expected one removal permission guard in %', target.signature;
    end if;
    execute replace(definition, owner_check, owner_check || format(
      E'\n  perform public.require_unlinked_import_removal(v_batch.id, %s);', target.item_argument));
  end loop;
end;
$migration$;
