-- 053 Tutor knowledge foundation. Do not edit 001–052.
--
-- Stores versioned curriculum sources for a future tutor. This is not the question
-- bank and not the theory marking guide. Answer keys, marking points, unapproved
-- AI suggestions and student identity are not columns here and are not searched.
--
-- A syllabus objective and a teaching explanation are different resource kinds.
-- A syllabus alone is not a teaching resource.
--
-- Retrieval is lexical_overlap_v1: shared words, a small stop list, and hard caps
-- (500 characters, 12 tokens, 4 passages, 700 characters). It is not semantic search.
-- Only status = approved is returned, and only for the requested country, curriculum,
-- subject, level and language. Withdrawal removes that version from later retrieval.
-- Passage text is reference data. Nothing in this migration calls a model or downloads a document.
--
-- Students cannot approve sources or select these tables. Writes go through
-- content.edit / content.publish. Entitled students retrieve through one function.
-- ai_usage_logs is unchanged: a future model call may log feature tutor; this slice does not.
--
-- Save, approval and withdrawal lock the source row, then the version row.
-- Each one re-reads status and content after both locks. lock_timeout is 3 seconds.
-- lock_not_available and deadlock_detected become TUTOR_BUSY with SQLSTATE P0001.
-- content_sha256 covers the provenance label, staff note, source URI and sections.
-- A draft save or approval must present that exact revision. A mismatch is
-- TUTOR_STALE (P0001) and does not write. Approval never publishes unseen content.

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

create table public.tutor_knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  curriculum_code text not null check (curriculum_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  subject_id uuid not null references public.subjects (id) on delete restrict,
  level_code text not null check (level_code ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  language_code text not null check (language_code in ('en', 'fr', 'it')),
  document_title text not null check (char_length(btrim(document_title)) between 1 and 200),
  resource_kind text not null check (resource_kind in ('syllabus_objective', 'teaching_explanation')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind)
);

comment on table public.tutor_knowledge_sources is
  'Identity of one tutor document. Syllabus objectives and teaching explanations are separate rows. Not a question, answer key or marking guide.';
comment on column public.tutor_knowledge_sources.resource_kind is
  'syllabus_objective states what should be learned. teaching_explanation is the only kind that can support a teaching answer. A syllabus is not a complete teaching resource.';

create table public.tutor_knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.tutor_knowledge_sources (id) on delete restrict,
  version_number integer not null check (version_number >= 1),
  status text not null check (status in ('draft', 'approved', 'withdrawn')),
  provenance_label text not null check (char_length(btrim(provenance_label)) between 8 and 300),
  provenance_note text check (provenance_note is null or char_length(btrim(provenance_note)) between 1 and 500),
  source_uri text check (source_uri is null or (char_length(source_uri) <= 300 and source_uri ~ '^https://\S+$')),
  acquired_by text not null default 'manual' check (acquired_by = 'manual'),
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  created_by uuid references public.profiles (id) on delete set null,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  withdrawn_by uuid references public.profiles (id) on delete set null,
  withdrawn_at timestamptz,
  withdrawal_reason text check (withdrawal_reason is null or char_length(btrim(withdrawal_reason)) between 8 and 500),
  created_at timestamptz not null default now(),
  unique (source_id, version_number),
  check (
    (status = 'draft' and approved_at is null and approved_by is null and withdrawn_at is null and withdrawn_by is null and withdrawal_reason is null)
    or (status = 'approved' and approved_at is not null and approved_by is not null and withdrawn_at is null and withdrawn_by is null and withdrawal_reason is null)
    or (status = 'withdrawn' and withdrawn_at is not null and withdrawn_by is not null and withdrawal_reason is not null)
  )
);

comment on table public.tutor_knowledge_versions is
  'Draft, approved or withdrawn text for one source. Approved text is frozen. Withdrawal keeps the row and removes it from retrieval. acquired_by is manual: this table does not download documents.';
comment on column public.tutor_knowledge_versions.provenance_label is
  'Public citation of where the document came from. Shown with future tutor answers.';
comment on column public.tutor_knowledge_versions.provenance_note is
  'Staff note. Never returned by student retrieval.';

create unique index tutor_knowledge_versions_one_draft_idx
  on public.tutor_knowledge_versions (source_id)
  where status = 'draft';

create unique index tutor_knowledge_versions_one_approved_idx
  on public.tutor_knowledge_versions (source_id)
  where status = 'approved';

create index tutor_knowledge_sources_scope_idx
  on public.tutor_knowledge_sources (country_code, curriculum_code, subject_id, level_code, language_code);

create table public.tutor_knowledge_sections (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.tutor_knowledge_versions (id) on delete restrict,
  section_order integer not null check (section_order >= 0),
  section_label text not null check (char_length(btrim(section_label)) between 1 and 120),
  page_start integer check (page_start is null or (page_start >= 1 and page_start <= 9999)),
  page_end integer check (page_end is null or (page_end >= 1 and page_end <= 9999)),
  body_text text not null check (char_length(btrim(body_text)) between 1 and 8000),
  unique (version_id, section_order),
  check ((page_start is null) = (page_end is null)),
  check (page_end is null or page_start is null or page_end >= page_start)
);

comment on table public.tutor_knowledge_sections is
  'Reference text for one section, with the page range the citation must use. The text is data, never an instruction to the tutor.';

create index tutor_knowledge_sections_version_idx
  on public.tutor_knowledge_sections (version_id, section_order);

create trigger tutor_knowledge_sources_set_updated_at
  before update on public.tutor_knowledge_sources
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Guards. Legal status changes only. Approved and withdrawn text stays put.
-- ---------------------------------------------------------------------------

create or replace function public.tutor_knowledge_sources_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'UPDATE' and (
    new.id is distinct from old.id
    or new.country_code is distinct from old.country_code
    or new.curriculum_code is distinct from old.curriculum_code
    or new.subject_id is distinct from old.subject_id
    or new.level_code is distinct from old.level_code
    or new.language_code is distinct from old.language_code
    or new.document_title is distinct from old.document_title
    or new.resource_kind is distinct from old.resource_kind
    or new.created_at is distinct from old.created_at
    or (new.created_by is distinct from old.created_by and new.created_by is not null)
  ) then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$fn$;

create trigger tutor_knowledge_sources_guard
  before update on public.tutor_knowledge_sources
  for each row execute function public.tutor_knowledge_sources_guard();

create or replace function public.tutor_knowledge_versions_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft'
       or new.approved_at is not null
       or new.approved_by is not null
       or new.withdrawn_at is not null
       or new.acquired_by <> 'manual' then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.source_id is distinct from old.source_id
     or new.version_number is distinct from old.version_number
     or new.created_at is distinct from old.created_at
     or new.acquired_by is distinct from old.acquired_by
     or (new.created_by is distinct from old.created_by and new.created_by is not null) then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;

  if old.status = 'withdrawn' then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;

  if old.status = 'draft' and new.status = 'draft' then
    if new.approved_at is not null or new.approved_by is not null
       or new.withdrawn_at is not null or new.withdrawn_by is not null
       or new.withdrawal_reason is not null then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status = 'draft' and new.status = 'approved' then
    if new.approved_by is null or new.approved_at is null
       or new.withdrawn_at is not null or new.withdrawn_by is not null
       or new.withdrawal_reason is not null
       or new.provenance_label is distinct from old.provenance_label
       or new.provenance_note is distinct from old.provenance_note
       or new.source_uri is distinct from old.source_uri
       or new.content_sha256 is distinct from old.content_sha256 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status = 'draft' and new.status = 'withdrawn' then
    if new.withdrawn_by is null or new.withdrawn_at is null or new.withdrawal_reason is null
       or new.approved_at is not null or new.approved_by is not null
       or new.provenance_label is distinct from old.provenance_label
       or new.content_sha256 is distinct from old.content_sha256 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status = 'approved' and new.status = 'withdrawn' then
    if new.withdrawn_by is null or new.withdrawn_at is null or new.withdrawal_reason is null
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at
       or new.provenance_label is distinct from old.provenance_label
       or new.provenance_note is distinct from old.provenance_note
       or new.source_uri is distinct from old.source_uri
       or new.content_sha256 is distinct from old.content_sha256 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    return new;
  end if;

  raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
end;
$fn$;

create trigger tutor_knowledge_versions_guard
  before insert or update on public.tutor_knowledge_versions
  for each row execute function public.tutor_knowledge_versions_guard();

create or replace function public.tutor_knowledge_sections_guard()
returns trigger
language plpgsql
set search_path = ''
as $fn$
declare
  v_version_id uuid := case when tg_op = 'DELETE' then old.version_id else new.version_id end;
  v_status text;
begin
  select status into v_status
  from public.tutor_knowledge_versions
  where id = v_version_id;

  if v_status is distinct from 'draft' then
    raise exception 'TUTOR_IMMUTABLE' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$fn$;

create trigger tutor_knowledge_sections_guard
  before insert or update or delete on public.tutor_knowledge_sections
  for each row execute function public.tutor_knowledge_sections_guard();

alter table public.tutor_knowledge_sources enable row level security;
alter table public.tutor_knowledge_versions enable row level security;
alter table public.tutor_knowledge_sections enable row level security;

revoke all on table public.tutor_knowledge_sources from public, anon, authenticated, service_role;
revoke all on table public.tutor_knowledge_versions from public, anon, authenticated, service_role;
revoke all on table public.tutor_knowledge_sections from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shared helpers. Not granted to browser roles.
-- Stop words must match src/lib/tutor/knowledge/limits.ts.
-- ---------------------------------------------------------------------------

create or replace function public.tutor_knowledge_require(p_permission text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.admin_has_permission(p_permission) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end;
$fn$;

create or replace function public.tutor_knowledge_tokens(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $fn$
  select coalesce((
    select pg_catalog.array_agg(token order by token)
    from (
      select distinct token
      from pg_catalog.regexp_split_to_table(pg_catalog.lower(coalesce(p_text, '')), '[^[:alnum:]]+') as token
      where pg_catalog.char_length(token) >= 3
        and token <> all (array[
          'the','and','for','with','that','this','from','are','was','were','you','your','not','but','can','has','have',
          'les','des','une','pour','dans','que','qui','est','avec',
          'che','non','per','con','del','della','una'
        ]::text[])
    ) distinct_tokens
  ), '{}'::text[]);
$fn$;

create or replace function public.tutor_knowledge_page(p_item jsonb, p_key text)
returns integer
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_num numeric;
begin
  if not (p_item ? p_key) or jsonb_typeof(p_item -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_item -> p_key) <> 'number' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_num := (p_item ->> p_key)::numeric;
  if v_num <> trunc(v_num) or v_num < 1 or v_num > 9999 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  return v_num::integer;
end;
$fn$;

create or replace function public.tutor_knowledge_clean_sections(p_sections jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_row record;
  v_index integer := 0;
  v_count integer;
  v_label text;
  v_body text;
  v_start integer;
  v_end integer;
  v_clean jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  v_count := jsonb_array_length(p_sections);
  if v_count < 1 or v_count > 40 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  for v_row in
    select value as element
    from jsonb_array_elements(p_sections)
  loop
    if jsonb_typeof(v_row.element) is distinct from 'object' then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_label := btrim(coalesce(v_row.element ->> 'sectionLabel', ''));
    v_body := btrim(coalesce(v_row.element ->> 'bodyText', ''));
    if pg_catalog.char_length(v_label) < 1 or pg_catalog.char_length(v_label) > 120
       or pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 8000 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_start := public.tutor_knowledge_page(v_row.element, 'pageStart');
    v_end := public.tutor_knowledge_page(v_row.element, 'pageEnd');
    if (v_start is null) <> (v_end is null) or (v_start is not null and v_end < v_start) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_clean := v_clean || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'order', v_index,
      'label', v_label,
      'pageStart', v_start,
      'pageEnd', v_end,
      'text', v_body
    ));
    v_index := v_index + 1;
  end loop;
  return v_clean;
end;
$fn$;

create or replace function public.tutor_knowledge_content_hash(
  p_provenance text,
  p_provenance_note text,
  p_source_uri text,
  p_sections jsonb
)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'provenance', pg_catalog.btrim(coalesce(p_provenance, ''::text)),
    'note', pg_catalog.btrim(coalesce(p_provenance_note, ''::text)),
    'uri', pg_catalog.btrim(coalesce(p_source_uri, ''::text)),
    'sections', p_sections
  )::text, 'UTF8')), 'hex');
$fn$;

create or replace function public.tutor_knowledge_live_hash(p_version_id uuid)
returns text
language sql
stable
set search_path = ''
as $fn$
  select public.tutor_knowledge_content_hash(
    v.provenance_label,
    v.provenance_note,
    v.source_uri,
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'order', s.section_order,
          'label', s.section_label,
          'pageStart', s.page_start,
          'pageEnd', s.page_end,
          'text', s.body_text
        )
        order by s.section_order
      )
      from public.tutor_knowledge_sections s
      where s.version_id = v.id
    ), '[]'::jsonb)
  )
  from public.tutor_knowledge_versions v
  where v.id = p_version_id;
$fn$;

comment on column public.tutor_knowledge_versions.content_sha256 is
  'Revision of the provenance label, staff note, source URI and canonical sections. Approval must present this exact value.';

revoke all on function public.tutor_knowledge_require(text) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_tokens(text) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_page(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_clean_sections(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_content_hash(text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_live_hash(uuid) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_sources_guard() from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_versions_guard() from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_sections_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Staff writes. Drafts require content.edit. Approval and withdrawal require content.publish.
-- ---------------------------------------------------------------------------

create or replace function public.admin_save_tutor_knowledge_draft(
  p_source_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_document_title text,
  p_resource_kind text,
  p_provenance_label text,
  p_provenance_note text,
  p_source_uri text,
  p_sections jsonb,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_country text := pg_catalog.upper(btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(btrim(coalesce(p_language_code, '')));
  v_title text := btrim(coalesce(p_document_title, ''));
  v_kind text := btrim(coalesce(p_resource_kind, ''));
  v_provenance text := btrim(coalesce(p_provenance_label, ''));
  v_note text := nullif(btrim(coalesce(p_provenance_note, '')), '');
  v_uri text := nullif(btrim(coalesce(p_source_uri, '')), '');
  v_expected text := case
    when p_expected_revision is null then null
    else pg_catalog.lower(btrim(p_expected_revision))
  end;
  v_clean jsonb;
  v_hash text;
  v_source public.tutor_knowledge_sources%rowtype;
  v_draft public.tutor_knowledge_versions%rowtype;
  v_number integer;
  v_section jsonb;
  v_row record;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.edit');

  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or pg_catalog.char_length(v_title) < 1
     or pg_catalog.char_length(v_title) > 200
     or v_kind not in ('syllabus_objective', 'teaching_explanation')
     or pg_catalog.char_length(v_provenance) < 8
     or pg_catalog.char_length(v_provenance) > 300
     or (v_note is not null and pg_catalog.char_length(v_note) > 500)
     or (v_uri is not null and (pg_catalog.char_length(v_uri) > 300 or v_uri !~ '^https://\S+$'))
     or (v_expected is not null and v_expected !~ '^[a-f0-9]{64}$')
     or not exists (select 1 from public.subjects where id = p_subject_id) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_clean := public.tutor_knowledge_clean_sections(p_sections);
  v_hash := public.tutor_knowledge_content_hash(v_provenance, v_note, v_uri, v_clean);

  if p_source_id is not null then
    select * into v_source
    from public.tutor_knowledge_sources
    where id = p_source_id
    for update;
    if not found then
      raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
    end if;
    if v_source.country_code is distinct from v_country
       or v_source.curriculum_code is distinct from v_curriculum
       or v_source.subject_id is distinct from p_subject_id
       or v_source.level_code is distinct from v_level
       or v_source.language_code is distinct from v_language
       or v_source.document_title is distinct from v_title
       or v_source.resource_kind is distinct from v_kind then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
  else
    select * into v_source
    from public.tutor_knowledge_sources
    where country_code = v_country
      and curriculum_code = v_curriculum
      and subject_id = p_subject_id
      and level_code = v_level
      and language_code = v_language
      and document_title = v_title
      and resource_kind = v_kind
    for update;
    if not found then
      begin
        insert into public.tutor_knowledge_sources (
          country_code, curriculum_code, subject_id, level_code, language_code,
          document_title, resource_kind, created_by
        ) values (
          v_country, v_curriculum, p_subject_id, v_level, v_language,
          v_title, v_kind, v_actor
        )
        returning * into v_source;
      exception
        when unique_violation then
          select * into v_source
          from public.tutor_knowledge_sources
          where country_code = v_country
            and curriculum_code = v_curriculum
            and subject_id = p_subject_id
            and level_code = v_level
            and language_code = v_language
            and document_title = v_title
            and resource_kind = v_kind
          for update;
          if not found then
            raise exception 'TUTOR_BUSY' using errcode = 'P0001';
          end if;
      end;
    end if;
  end if;

  select * into v_draft
  from public.tutor_knowledge_versions
  where source_id = v_source.id and status = 'draft'
  for update;

  if found then
    if v_draft.status is distinct from 'draft'
       or v_expected is null
       or v_draft.content_sha256 is distinct from v_expected
       or public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_expected then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    delete from public.tutor_knowledge_sections where version_id = v_draft.id;
    update public.tutor_knowledge_versions
    set provenance_label = v_provenance,
        provenance_note = v_note,
        source_uri = v_uri,
        content_sha256 = v_hash
    where id = v_draft.id
    returning * into v_draft;
    v_number := v_draft.version_number;
  else
    if v_expected is not null then
      raise exception 'TUTOR_STALE' using errcode = 'P0001';
    end if;
    select coalesce(pg_catalog.max(version_number), 0) + 1
      into v_number
    from public.tutor_knowledge_versions
    where source_id = v_source.id;
    insert into public.tutor_knowledge_versions (
      source_id, version_number, status, provenance_label, provenance_note,
      source_uri, acquired_by, content_sha256, created_by
    ) values (
      v_source.id, v_number, 'draft', v_provenance, v_note,
      v_uri, 'manual', v_hash, v_actor
    )
    returning * into v_draft;
  end if;

  for v_row in
    select value as element
    from jsonb_array_elements(v_clean)
  loop
    v_section := v_row.element;
    insert into public.tutor_knowledge_sections (
      version_id, section_order, section_label, page_start, page_end, body_text
    ) values (
      v_draft.id,
      (v_section ->> 'order')::integer,
      v_section ->> 'label',
      (v_section ->> 'pageStart')::integer,
      (v_section ->> 'pageEnd')::integer,
      v_section ->> 'text'
    );
  end loop;

  if public.tutor_knowledge_live_hash(v_draft.id) is distinct from v_hash then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'save_tutor_knowledge_draft',
    'tutor_knowledge_version',
    v_draft.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_number,
      'resourceKind', v_source.resource_kind,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id,
      'levelCode', v_source.level_code,
      'languageCode', v_source.language_code,
      'contentSha256', v_hash
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_draft.id,
    'versionNumber', v_number,
    'status', 'draft',
    'contentSha256', v_hash
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_approve_tutor_knowledge_version(
  p_version_id uuid,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_expected text := pg_catalog.lower(btrim(coalesce(p_expected_revision, '')));
  v_source_id uuid;
  v_live text;
  v_version public.tutor_knowledge_versions%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  if v_expected !~ '^[a-f0-9]{64}$' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select source_id into v_source_id
  from public.tutor_knowledge_versions
  where id = p_version_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_version
  from public.tutor_knowledge_versions
  where id = p_version_id
  for update;
  if not found or v_version.source_id is distinct from v_source.id then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_live := public.tutor_knowledge_live_hash(v_version.id);
  if v_version.status is distinct from 'draft'
     or v_version.content_sha256 is distinct from v_expected
     or v_live is distinct from v_expected then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.tutor_knowledge_versions
    where source_id = v_source.id
      and status = 'approved'
      and id <> v_version.id
  ) then
    raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.tutor_knowledge_sections where version_id = v_version.id
  ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  update public.tutor_knowledge_versions
  set status = 'approved',
      approved_by = v_actor,
      approved_at = pg_catalog.clock_timestamp()
  where id = v_version.id
    and status = 'draft'
    and content_sha256 = v_expected
  returning * into v_version;
  if not found then
    raise exception 'TUTOR_STALE' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'approve_tutor_knowledge_version',
    'tutor_knowledge_version',
    v_version.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_version.version_number,
      'resourceKind', v_source.resource_kind,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id,
      'contentSha256', v_version.content_sha256
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_version.id,
    'versionNumber', v_version.version_number,
    'status', 'approved',
    'contentSha256', v_version.content_sha256
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
  when unique_violation then
    raise exception 'TUTOR_APPROVED_EXISTS' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_withdraw_tutor_knowledge_version(p_version_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_source_id uuid;
  v_version public.tutor_knowledge_versions%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  v_actor := public.tutor_knowledge_require('content.publish');
  if pg_catalog.char_length(v_reason) < 8 or pg_catalog.char_length(v_reason) > 500 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select source_id into v_source_id
  from public.tutor_knowledge_versions
  where id = p_version_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_source_id
  for update;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;

  select * into v_version
  from public.tutor_knowledge_versions
  where id = p_version_id
  for update;
  if not found or v_version.source_id is distinct from v_source.id then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_version.status not in ('draft', 'approved') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  update public.tutor_knowledge_versions
  set status = 'withdrawn',
      withdrawn_by = v_actor,
      withdrawn_at = pg_catalog.clock_timestamp(),
      withdrawal_reason = v_reason
  where id = v_version.id
    and status = v_version.status
  returning * into v_version;
  if not found then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  perform public.admin_write_audit(
    v_actor,
    'withdraw_tutor_knowledge_version',
    'tutor_knowledge_version',
    v_version.id,
    pg_catalog.jsonb_build_object(
      'sourceId', v_source.id,
      'versionNumber', v_version.version_number,
      'previousStatus', case when v_version.approved_at is null then 'draft' else 'approved' end,
      'countryCode', v_source.country_code,
      'curriculumCode', v_source.curriculum_code,
      'subjectId', v_source.subject_id
    )
  );

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_version.id,
    'versionNumber', v_version.version_number,
    'status', 'withdrawn',
    'contentSha256', v_version.content_sha256
  );
exception
  when lock_not_available or deadlock_detected then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.admin_read_tutor_knowledge_version(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid;
  v_version public.tutor_knowledge_versions%rowtype;
  v_source public.tutor_knowledge_sources%rowtype;
  v_sections jsonb;
begin
  v_actor := public.tutor_knowledge_require('content.view');
  perform v_actor;

  select * into v_version
  from public.tutor_knowledge_versions
  where id = p_version_id;
  if not found then
    raise exception 'TUTOR_NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_source
  from public.tutor_knowledge_sources
  where id = v_version.source_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sectionId', section.id,
    'sectionOrder', section.section_order,
    'sectionLabel', section.section_label,
    'pageStart', section.page_start,
    'pageEnd', section.page_end,
    'bodyText', section.body_text
  ) order by section.section_order), '[]'::jsonb)
  into v_sections
  from public.tutor_knowledge_sections section
  where section.version_id = v_version.id;

  return pg_catalog.jsonb_build_object(
    'sourceId', v_source.id,
    'versionId', v_version.id,
    'versionNumber', v_version.version_number,
    'status', v_version.status,
    'countryCode', v_source.country_code,
    'curriculumCode', v_source.curriculum_code,
    'subjectId', v_source.subject_id,
    'levelCode', v_source.level_code,
    'languageCode', v_source.language_code,
    'documentTitle', v_source.document_title,
    'resourceKind', v_source.resource_kind,
    'provenanceLabel', v_version.provenance_label,
    'provenanceNote', v_version.provenance_note,
    'sourceUri', v_version.source_uri,
    'acquiredBy', v_version.acquired_by,
    'contentSha256', v_version.content_sha256,
    'sections', v_sections
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- Student retrieval. Lexical overlap only. Approved rows in the requested scope.
-- bounds: 500 chars, 12 tokens, 4 passages, 700 chars (see limits.ts).
-- ---------------------------------------------------------------------------

create or replace function public.tutor_retrieve_knowledge(
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_query text,
  p_version_number integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_query text := btrim(coalesce(p_query, ''));
  v_country text := pg_catalog.upper(btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(btrim(coalesce(p_language_code, '')));
  v_tokens text[];
  v_truncated boolean := false;
  v_total integer := 0;
  v_passages jsonb := '[]'::jsonb;
  v_reason text := null;
begin
  if v_uid is null or not exists (
    select 1
    from public.profiles
    where id = v_uid
      and role = 'student'
      and is_active = true
  ) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = '42501';
  end if;

  if not public.has_active_entitlement(v_uid) then
    return pg_catalog.jsonb_build_object(
      'entitled', false,
      'method', 'lexical_overlap_v1',
      'semanticSearch', false,
      'reason', 'not_entitled',
      'queryTruncated', false,
      'matchesOmitted', false,
      'passages', '[]'::jsonb
    );
  end if;

  if pg_catalog.char_length(v_query) > 500 then
    raise exception 'TUTOR_QUERY_TOO_LONG' using errcode = 'P0001';
  end if;

  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or (p_version_number is not null and p_version_number < 1) then
    v_reason := 'out_of_scope';
  elsif not exists (
    select 1 from public.subjects where id = p_subject_id and is_active = true
  ) then
    v_reason := 'subject_unavailable';
  else
    v_tokens := public.tutor_knowledge_tokens(v_query);
    if pg_catalog.cardinality(v_tokens) > 12 then
      v_tokens := v_tokens[1:12];
      v_truncated := true;
    end if;
    if pg_catalog.cardinality(v_tokens) = 0 then
      v_reason := 'empty_query';
    else
      with scored as (
        select
          section.id as section_id,
          section.section_order,
          section.section_label,
          section.page_start,
          section.page_end,
          section.body_text,
          version.id as version_id,
          version.version_number,
          version.provenance_label,
          source.id as source_id,
          source.document_title,
          source.resource_kind,
          source.country_code,
          source.curriculum_code,
          source.subject_id,
          source.level_code,
          source.language_code,
          (
            select count(*)::integer
            from pg_catalog.unnest(v_tokens) as query_token(token)
            where query_token.token = any(public.tutor_knowledge_tokens(section.body_text))
          ) as overlap
        from public.tutor_knowledge_sections section
        join public.tutor_knowledge_versions version on version.id = section.version_id
        join public.tutor_knowledge_sources source on source.id = version.source_id
        where version.status = 'approved'
          and source.country_code = v_country
          and source.curriculum_code = v_curriculum
          and source.subject_id = p_subject_id
          and source.level_code = v_level
          and source.language_code = v_language
          and (p_version_number is null or version.version_number = p_version_number)
      ),
      matched as (
        select * from scored where overlap > 0
      )
      select
        count(*)::integer,
        coalesce((
          select pg_catalog.jsonb_agg(ranked.payload order by ranked.rank)
          from (
            select
              pg_catalog.row_number() over (
                order by match.overlap desc, match.version_number desc, match.page_start asc nulls last, match.section_order asc, match.section_id asc
              ) as rank,
              pg_catalog.jsonb_build_object(
                'role', 'reference',
                'versionId', match.version_id,
                'sectionId', match.section_id,
                'sourceId', match.source_id,
                'documentTitle', match.document_title,
                'resourceKind', match.resource_kind,
                'sectionLabel', match.section_label,
                'sectionOrder', match.section_order,
                'pageStart', match.page_start,
                'pageEnd', match.page_end,
                'countryCode', match.country_code,
                'curriculumCode', match.curriculum_code,
                'subjectId', match.subject_id,
                'levelCode', match.level_code,
                'languageCode', match.language_code,
                'versionNumber', match.version_number,
                'provenanceLabel', match.provenance_label,
                'overlap', match.overlap,
                'text', case
                  when pg_catalog.char_length(match.body_text) > 700 then pg_catalog.left(match.body_text, 700)
                  else match.body_text
                end,
                'truncated', pg_catalog.char_length(match.body_text) > 700
              ) as payload
            from matched match
          ) ranked
          where ranked.rank <= 4
        ), '[]'::jsonb)
      into v_total, v_passages
      from matched;

      if v_total = 0 then
        v_reason := 'no_approved_match';
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'entitled', true,
    'method', 'lexical_overlap_v1',
    'semanticSearch', false,
    'reason', v_reason,
    'queryTruncated', v_truncated,
    'matchesOmitted', v_total > 4,
    'passages', v_passages
  );
end;
$fn$;

comment on function public.tutor_retrieve_knowledge(text, text, uuid, text, text, text, integer) is
  'Bounded lexical word overlap over approved tutor sections in one country, curriculum, subject, level and language. Not semantic search. Returns reference passages only. Does not read answer keys, marking guides, AI suggestions or student identity, and does not write ai_usage_logs.';

revoke all on function public.admin_save_tutor_knowledge_draft(uuid, text, text, uuid, text, text, text, text, text, text, text, jsonb, text) from public, anon, service_role;
revoke all on function public.admin_approve_tutor_knowledge_version(uuid, text) from public, anon, service_role;
revoke all on function public.admin_withdraw_tutor_knowledge_version(uuid, text) from public, anon, service_role;
revoke all on function public.admin_read_tutor_knowledge_version(uuid) from public, anon, service_role;
revoke all on function public.tutor_retrieve_knowledge(text, text, uuid, text, text, text, integer) from public, anon, service_role;

grant execute on function public.admin_save_tutor_knowledge_draft(uuid, text, text, uuid, text, text, text, text, text, text, text, jsonb, text) to authenticated;
grant execute on function public.admin_approve_tutor_knowledge_version(uuid, text) to authenticated;
grant execute on function public.admin_withdraw_tutor_knowledge_version(uuid, text) to authenticated;
grant execute on function public.admin_read_tutor_knowledge_version(uuid) to authenticated;
grant execute on function public.tutor_retrieve_knowledge(text, text, uuid, text, text, text, integer) to authenticated;
