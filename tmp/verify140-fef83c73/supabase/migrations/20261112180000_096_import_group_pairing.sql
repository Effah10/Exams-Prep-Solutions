-- 096: Optional import group id so question + answer documents pair without pasting a batch UUID.
-- Existing matchBatchId upload flow remains valid. Null on legacy rows.

alter table public.import_batches
  add column if not exists import_group_id uuid;

create index if not exists import_batches_import_group_id_idx
  on public.import_batches (import_group_id)
  where import_group_id is not null;

comment on column public.import_batches.import_group_id is
  'Shared id for a paper import group (question doc + optional answers doc). Staff never type this.';
