-- 095: Question import PDF + separate answer documents (draft matching metadata).
-- Does not publish content. Keeps Tutor PDF pipeline unchanged.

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

-- Private bucket: accept PDF alongside DOCX. Prefer per-file uploads; do not raise request body to 200 MB.
do $$
begin
  update storage.buckets
  set
    file_size_limit = 20971520,
    allowed_mime_types = array[
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
      'application/pdf'
    ]
  where id = 'question-imports';
exception
  when undefined_table then
    null;
  when insufficient_privilege then
    null;
end $$;
