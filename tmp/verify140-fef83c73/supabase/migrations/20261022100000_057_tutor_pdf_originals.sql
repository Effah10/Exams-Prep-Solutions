-- 057 PDF originals for the tutor source desk.
-- Requires 056. Does not edit 053–056.
--
-- The original PDF stays in original_bytes. Extracted text is stored beside it
-- so a read never decodes the PDF as UTF-8 and an admin correction lives only
-- in the workspace or draft. The 1.5 MB cap stays: the stage call sends hex,
-- which is twice the file size, and the bytes are kept in the database row.

alter table public.tutor_knowledge_originals
  add column extraction_text text,
  add column extraction_notes text[] not null default '{}';

alter table public.tutor_knowledge_originals
  drop constraint tutor_knowledge_originals_mime_type_check;

alter table public.tutor_knowledge_originals
  add constraint tutor_knowledge_originals_mime_type_check
  check (mime_type in ('text/plain', 'text/markdown', 'application/pdf'));

alter table public.tutor_knowledge_originals
  add constraint tutor_knowledge_originals_extraction_text_check
  check (extraction_text is null or char_length(extraction_text) between 1 and 320000);

alter table public.tutor_knowledge_originals
  add constraint tutor_knowledge_originals_extraction_notes_check
  check (cardinality(extraction_notes) <= 40);

comment on column public.tutor_knowledge_originals.extraction_text is
  'Selectable text taken from a PDF at upload. Null for a text file, whose bytes are the text. Admin edits are not written back here.';

-- The seal is not a service credential. It is empty until an operator sets the
-- same value here and in the server environment. Authenticated callers cannot read it.
create table public.tutor_pdf_extraction_seal (
  id boolean primary key default true check (id),
  secret text not null,
  constraint tutor_pdf_extraction_seal_secret_check check (char_length(secret) >= 32)
);

revoke all on table public.tutor_pdf_extraction_seal from public, anon, authenticated, service_role;

create or replace function public.tutor_pdf_extraction_matches(
  p_sha text,
  p_text text,
  p_notes text[],
  p_seal text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_secret text;
  v_expected text;
begin
  select secret into v_secret
  from public.tutor_pdf_extraction_seal
  where id is true;
  if v_secret is null then
    raise exception 'TUTOR_UNAVAILABLE' using errcode = 'P0001';
  end if;
  v_expected := encode(
    extensions.hmac(
      p_sha || E'\n' || p_text || E'\n' || coalesce(pg_catalog.array_to_string(p_notes, E'\n'), ''),
      v_secret,
      'sha256'
    ),
    'hex'
  );
  if pg_catalog.char_length(coalesce(p_seal, '')) <> 64
     or v_expected is distinct from pg_catalog.lower(pg_catalog.btrim(p_seal)) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
end;
$fn$;

revoke all on function public.tutor_pdf_extraction_matches(text, text, text[], text) from public, anon, authenticated, service_role;

create or replace function public.tutor_knowledge_originals_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('eps.tutor_original_delete', true) is distinct from '1' then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.original_bytes is distinct from old.original_bytes
       or new.content_sha256 is distinct from old.content_sha256
       or new.filename is distinct from old.filename
       or new.byte_size is distinct from old.byte_size
       or new.mime_type is distinct from old.mime_type
       or new.extraction_text is distinct from old.extraction_text
       or new.extraction_notes is distinct from old.extraction_notes
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.id is distinct from old.id then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    if old.source_id is not null and new.source_id is distinct from old.source_id then
      raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
    end if;
    if new.mime_type = 'application/pdf'
       and old.source_id is null
       and new.source_id is not null
       and not exists (
         select 1
         from public.tutor_knowledge_workspaces
         where original_id = old.id
           and extraction_reviewed
       ) then
      raise exception 'TUTOR_REVIEW' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$fn$;

create or replace function public.admin_read_tutor_original(p_original_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_text text;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;
  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.mime_type = 'application/pdf' then
    v_text := v_original.extraction_text;
    if v_text is null then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
  else
    v_text := pg_catalog.convert_from(v_original.original_bytes, 'UTF8');
  end if;
  return pg_catalog.jsonb_build_object(
    'originalId', v_original.id,
    'sourceId', v_original.source_id,
    'filename', v_original.filename,
    'mimeType', v_original.mime_type,
    'byteSize', v_original.byte_size,
    'contentSha256', v_original.content_sha256,
    'text', v_text,
    'extractionNotes', to_jsonb(v_original.extraction_notes)
  );
end;
$fn$;

create or replace function public.admin_stage_tutor_pdf_original(
  p_filename text,
  p_bytes_hex text,
  p_extraction_text text,
  p_extraction_notes text[],
  p_seal text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  v_hex text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bytes_hex, '')));
  v_text text := pg_catalog.btrim(coalesce(p_extraction_text, ''));
  v_notes text[] := coalesce(p_extraction_notes, '{}'::text[]);
  v_bytes bytea;
  v_sha text;
  v_id uuid;
begin
  v_actor := public.tutor_knowledge_require('content.edit');
  v_name := pg_catalog.regexp_replace(v_name, '^.*[/\\]', '');
  if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 180 or v_name !~* '\.pdf$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_hex !~ '^[0-9a-f]+$' or pg_catalog.length(v_hex) % 2 <> 0 or pg_catalog.length(v_hex) > 3000000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 320000
     or cardinality(v_notes) > 40
     or exists (
       select 1 from pg_catalog.unnest(v_notes) note
       where note !~ '^(layout|empty:[1-9][0-9]{0,3})$'
     ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  begin
    v_bytes := pg_catalog.decode(v_hex, 'hex');
  exception
    when invalid_text_representation then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end;
  if pg_catalog.octet_length(v_bytes) < 1 or pg_catalog.octet_length(v_bytes) > 1500000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.convert_from(pg_catalog.substring(v_bytes, 1, 5), 'UTF8') is distinct from '%PDF-' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_sha := pg_catalog.encode(pg_catalog.sha256(v_bytes), 'hex');
  perform public.tutor_pdf_extraction_matches(v_sha, v_text, v_notes, p_seal);
  insert into public.tutor_knowledge_originals (
    created_by, filename, mime_type, byte_size, content_sha256, original_bytes, extraction_text, extraction_notes
  ) values (
    v_actor, v_name, 'application/pdf', pg_catalog.octet_length(v_bytes), v_sha, v_bytes, v_text, v_notes
  )
  returning id into v_id;

  perform public.admin_write_audit(
    v_actor,
    'stage_tutor_knowledge_original',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'filename', v_name,
      'byteSize', pg_catalog.octet_length(v_bytes),
      'contentSha256', v_sha,
      'mimeType', 'application/pdf',
      'noteCount', cardinality(v_notes)
    )
  );

  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_name,
    'mimeType', 'application/pdf',
    'byteSize', pg_catalog.octet_length(v_bytes),
    'contentSha256', v_sha
  );
end;
$fn$;

create or replace function public.admin_replace_unlinked_tutor_pdf_original(
  p_original_id uuid,
  p_filename text,
  p_bytes_hex text,
  p_extraction_text text,
  p_extraction_notes text[],
  p_seal text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_original public.tutor_knowledge_originals%rowtype;
  v_workspace public.tutor_knowledge_workspaces%rowtype;
  v_had_workspace boolean := false;
  v_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  v_hex text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bytes_hex, '')));
  v_text text := pg_catalog.btrim(coalesce(p_extraction_text, ''));
  v_notes text[] := coalesce(p_extraction_notes, '{}'::text[]);
  v_bytes bytea;
  v_sha text;
  v_id uuid;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');
  v_name := pg_catalog.regexp_replace(v_name, '^.*[/\\]', '');
  if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 180 or v_name !~* '\.pdf$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if v_hex !~ '^[0-9a-f]+$' or pg_catalog.length(v_hex) % 2 <> 0 or pg_catalog.length(v_hex) > 3000000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 320000
     or cardinality(v_notes) > 40
     or exists (
       select 1 from pg_catalog.unnest(v_notes) note
       where note !~ '^(layout|empty:[1-9][0-9]{0,3})$'
     ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  begin
    v_bytes := pg_catalog.decode(v_hex, 'hex');
  exception
    when invalid_text_representation then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end;
  if pg_catalog.octet_length(v_bytes) < 1 or pg_catalog.octet_length(v_bytes) > 1500000
     or pg_catalog.convert_from(pg_catalog.substring(v_bytes, 1, 5), 'UTF8') is distinct from '%PDF-' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_sha := pg_catalog.encode(pg_catalog.sha256(v_bytes), 'hex');
  perform public.tutor_pdf_extraction_matches(v_sha, v_text, v_notes, p_seal);

  select * into v_original
  from public.tutor_knowledge_originals
  where id = p_original_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_original.source_id is not null then
    raise exception 'TUTOR_PROTECTED' using errcode = 'P0001';
  end if;
  select * into v_workspace
  from public.tutor_knowledge_workspaces
  where original_id = v_original.id
  for update;
  v_had_workspace := found;

  insert into public.tutor_knowledge_originals (
    created_by, filename, mime_type, byte_size, content_sha256, original_bytes, extraction_text, extraction_notes
  ) values (
    v_actor, v_name, 'application/pdf', pg_catalog.octet_length(v_bytes), v_sha, v_bytes, v_text, v_notes
  )
  returning id into v_id;

  if v_had_workspace then
    update public.tutor_knowledge_workspaces
    set original_id = v_id,
        sections = '[]'::jsonb,
        extraction_reviewed = false,
        content_sha256 = public.tutor_workspace_hash(
          v_workspace.document_title,
          v_workspace.subject_id,
          v_workspace.resource_kind,
          v_workspace.country_code,
          v_workspace.curriculum_code,
          v_workspace.level_code,
          v_workspace.language_code,
          v_workspace.provenance_label,
          v_workspace.provenance_note,
          v_workspace.source_uri,
          '[]'::jsonb,
          false
        ),
        updated_at = pg_catalog.now()
    where id = v_workspace.id;
  end if;
  perform public.tutor_delete_original(v_original.id);

  perform public.admin_write_audit(
    v_actor,
    'replace_tutor_original',
    'tutor_knowledge_original',
    v_id,
    pg_catalog.jsonb_build_object(
      'replacedOriginalId', v_original.id,
      'filename', v_name,
      'byteSize', pg_catalog.octet_length(v_bytes),
      'contentSha256', v_sha,
      'mimeType', 'application/pdf',
      'extractionInvalidated', v_had_workspace,
      'outcome', 'replaced'
    )
  );
  return pg_catalog.jsonb_build_object(
    'originalId', v_id,
    'filename', v_name,
    'byteSize', pg_catalog.octet_length(v_bytes),
    'contentSha256', v_sha
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.admin_stage_tutor_pdf_original(text, text, text, text[], text) from public, anon, service_role;
revoke all on function public.admin_replace_unlinked_tutor_pdf_original(uuid, text, text, text, text[], text) from public, anon, service_role;
grant execute on function public.admin_stage_tutor_pdf_original(text, text, text, text[], text) to authenticated;
grant execute on function public.admin_replace_unlinked_tutor_pdf_original(uuid, text, text, text, text[], text) to authenticated;
