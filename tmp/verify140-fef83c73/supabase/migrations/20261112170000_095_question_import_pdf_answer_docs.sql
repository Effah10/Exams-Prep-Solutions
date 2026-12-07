-- 095: Question import PDF + separate answer documents (draft matching metadata).
-- Does not publish content. Keeps Tutor PDF pipeline unchanged.
-- Bucket configuration failures are visible — never swallowed.

alter table public.import_batches
  add column if not exists source_kind text,
  add column if not exists document_role text,
  add column if not exists answer_key jsonb,
  add column if not exists answer_match_summary jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'import_batches_source_kind_check'
  ) then
    alter table public.import_batches
      add constraint import_batches_source_kind_check
      check (source_kind is null or source_kind in ('docx', 'pdf'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'import_batches_document_role_check'
  ) then
    alter table public.import_batches
      add constraint import_batches_document_role_check
      check (document_role is null or document_role in ('questions', 'answers', 'combined'));
  end if;
end $$;

-- Allow larger individual PDFs via storage while DOCX stays at 10 MB in app validation.
alter table public.import_batches
  drop constraint if exists import_batches_source_bytes_check;

alter table public.import_batches
  add constraint import_batches_source_bytes_check
  check (source_bytes is null or (source_bytes >= 0 and source_bytes <= 20971520));

comment on column public.import_batches.source_kind is
  'Upload format: docx or pdf. Null on legacy rows.';
comment on column public.import_batches.document_role is
  'questions, answers (keys/marking), or combined. Answers-only never auto-creates an exam paper.';
comment on column public.import_batches.answer_key is
  'Parsed answer-key entries for review. Never student-visible.';
comment on column public.import_batches.answer_match_summary is
  'Matched / unmatched / conflicting answer application summary for staff review.';

-- Private bucket must exist, stay private, accept PDF, and allow 20 MB objects.
-- Prefer per-file signed uploads; do not raise the server-action body limit to 200 MB.
do $$
declare
  v_updated integer := 0;
  v_public boolean;
  v_limit bigint;
  v_mimes text[];
begin
  if to_regclass('storage.buckets') is null then
    raise exception 'IMPORT_BUCKET_SCHEMA_MISSING: storage.buckets is unavailable'
      using errcode = 'P0001';
  end if;

  update storage.buckets
  set
    public = false,
    file_size_limit = 20971520,
    allowed_mime_types = array[
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
      'application/pdf'
    ]
  where id = 'question-imports';

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'IMPORT_BUCKET_MISSING: question-imports bucket was not found'
      using errcode = 'P0001';
  end if;

  select b.public, b.file_size_limit, b.allowed_mime_types
    into v_public, v_limit, v_mimes
  from storage.buckets b
  where b.id = 'question-imports';

  if v_public is distinct from false then
    raise exception 'IMPORT_BUCKET_NOT_PRIVATE: question-imports must remain private'
      using errcode = 'P0001';
  end if;
  if v_limit is distinct from 20971520 then
    raise exception 'IMPORT_BUCKET_LIMIT: question-imports file_size_limit must be 20971520'
      using errcode = 'P0001';
  end if;
  if v_mimes is null
     or not ('application/pdf' = any (v_mimes))
     or not ('application/vnd.openxmlformats-officedocument.wordprocessingml.document' = any (v_mimes)) then
    raise exception 'IMPORT_BUCKET_MIME: question-imports must allow DOCX and PDF'
      using errcode = 'P0001';
  end if;
exception
  when insufficient_privilege then
    raise exception 'IMPORT_BUCKET_PRIVILEGE: cannot configure question-imports bucket'
      using errcode = '42501';
end $$;
