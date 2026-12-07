-- Keep the actual source digest on every batch. Only the default import
-- participates in the unique resume slot for a given uploader and file.
alter table public.import_batches
  add column separate_import boolean not null default false;

drop index public.import_batches_resume_sha_idx;
create unique index import_batches_resume_sha_idx
  on public.import_batches (created_by, source_sha256)
  where status <> 'abandoned' and not separate_import;
