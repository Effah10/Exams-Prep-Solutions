-- Preserve historical rows and deliberate separate imports. Serialize ordinary
-- uploads of identical bytes to the same explicit paper across uploaders.
create index import_batches_linked_source_lookup_idx
  on public.import_batches (exam_paper_id, source_sha256)
  where exam_paper_id is not null and not separate_import and status <> 'abandoned';

create function public.guard_linked_import_source()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.exam_paper_id is null or new.separate_import or new.status = 'abandoned' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.exam_paper_id is not distinct from old.exam_paper_id
       and new.source_sha256 = old.source_sha256
       and not old.separate_import and old.status <> 'abandoned' then
      return new;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.exam_paper_id::text || ':' || new.source_sha256, 0));
  if exists (
    select 1 from public.import_batches b
    where b.exam_paper_id = new.exam_paper_id and b.source_sha256 = new.source_sha256
      and b.id <> new.id and not b.separate_import and b.status <> 'abandoned'
  ) then
    raise exception 'IMPORT_SOURCE_ALREADY_ATTACHED' using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_linked_import_source() from public, anon, authenticated;
create trigger guard_linked_import_source
  before insert or update of exam_paper_id, source_sha256, separate_import, status
  on public.import_batches for each row execute function public.guard_linked_import_source();
