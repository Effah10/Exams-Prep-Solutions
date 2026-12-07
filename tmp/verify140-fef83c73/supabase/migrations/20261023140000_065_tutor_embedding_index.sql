-- Optional embedding index for tutor retrieval. 053–064 stay unchanged.
-- Lexical overlap remains the default. This index is used only when a query vector is supplied.
-- DeepSeek's documented API is chat completions. It is not an embedding provider.
-- Each vector is stored for one chunk of one approved revision, with the hash of that chunk.
-- A cosine score is a retrieval cutoff, not answer confidence.
-- The scope index only narrows candidates. Cosine still scores every matching vector.
-- There is no approximate nearest-neighbour index.
-- The query does not keep only the newest 40 sections.
-- Match and list set a three-second lock timeout for lock waits.
-- They do not set statement_timeout. The caller sets that before the statement.
-- A result limit of at most 8 applies to matches. Listing is paged, at most 40 chunks.

create table public.tutor_section_embeddings (
  section_id uuid not null references public.tutor_knowledge_sections (id) on delete cascade,
  version_id uuid not null references public.tutor_knowledge_versions (id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0 and chunk_index <= 40),
  chunk_text text not null check (char_length(chunk_text) between 1 and 700),
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  page_start integer check (page_start is null or (page_start >= 1 and page_start <= 9999)),
  page_end integer check (page_end is null or (page_end >= 1 and page_end <= 9999)),
  country_code text not null,
  curriculum_code text not null,
  subject_id uuid not null,
  level_code text not null,
  language_code text not null,
  resource_kind text not null check (resource_kind in ('syllabus_objective', 'teaching_explanation')),
  model text not null check (model ~ '^[a-z0-9][a-z0-9._:-]{0,63}$'),
  dimensions integer not null check (dimensions between 8 and 4096),
  embedding double precision[] not null,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (section_id, model, chunk_index),
  check (pg_catalog.cardinality(embedding) = dimensions),
  check (pg_catalog.array_ndims(embedding) = 1),
  check ((page_start is null) = (page_end is null))
);

comment on table public.tutor_section_embeddings is
  'One embedding for one original text chunk of one approved section revision. The hash is the hash of that chunk. Retrieval returns the chunk, not a fresh slice of whatever text is current. Cosine similarity is not answer confidence.';

create index tutor_section_embeddings_scope_idx
  on public.tutor_section_embeddings (
    country_code, curriculum_code, subject_id, level_code, language_code, resource_kind, model
  );

comment on index public.tutor_section_embeddings_scope_idx is
  'Narrows a query to one scope and model. Cosine still reads and scores every vector in that scope.';

create index tutor_section_embeddings_version_idx
  on public.tutor_section_embeddings (version_id);

alter table public.tutor_section_embeddings enable row level security;
revoke all on table public.tutor_section_embeddings from public, anon, authenticated, service_role;

create or replace function public.tutor_section_body_sha(p_body text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_body, ''), 'UTF8')), 'hex');
$fn$;

create or replace function public.tutor_knowledge_chunks(p_body text)
returns table (chunk_index integer, chunk_text text)
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_body text := coalesce(p_body, '');
  v_len integer := pg_catalog.char_length(v_body);
  v_at integer := 1;
  v_index integer := 0;
  v_take integer;
begin
  if v_len < 1 then
    return;
  end if;
  while v_at <= v_len and v_index <= 40 loop
    v_take := least(700, v_len - v_at + 1);
    chunk_index := v_index;
    chunk_text := pg_catalog.substr(v_body, v_at, v_take);
    return next;
    v_at := v_at + v_take;
    v_index := v_index + 1;
  end loop;
end;
$fn$;

create or replace function public.tutor_embedding_vector_ok(p_embedding double precision[])
returns boolean
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_value double precision;
  v_sum double precision := 0;
begin
  if p_embedding is null or pg_catalog.array_ndims(p_embedding) is distinct from 1 then
    return false;
  end if;
  if pg_catalog.cardinality(p_embedding) < 8 or pg_catalog.cardinality(p_embedding) > 4096 then
    return false;
  end if;
  for v_value in
    select component.value
    from pg_catalog.unnest(p_embedding) as component(value)
  loop
    if v_value is null
       or v_value = 'NaN'::double precision
       or v_value = 'Infinity'::double precision
       or v_value = '-Infinity'::double precision then
      return false;
    end if;
    v_sum := v_sum + (v_value * v_value);
  end loop;
  return v_sum > 0;
end;
$fn$;

create or replace function public.tutor_embedding_cosine(p_left double precision[], p_right double precision[])
returns double precision
language sql
immutable
set search_path = ''
as $fn$
  select case
    when not public.tutor_embedding_vector_ok(p_left) or not public.tutor_embedding_vector_ok(p_right) then null
    when pg_catalog.cardinality(p_left) <> pg_catalog.cardinality(p_right) then null
    else (
      select pg_catalog.sum(pair.product) / pg_catalog.sqrt(pg_catalog.sum(pair.left_sq) * pg_catalog.sum(pair.right_sq))
      from (
        select
          p_left[idx] * p_right[idx] as product,
          p_left[idx] * p_left[idx] as left_sq,
          p_right[idx] * p_right[idx] as right_sq
        from pg_catalog.generate_series(1, pg_catalog.cardinality(p_left)) as idx
      ) pair
    )
  end;
$fn$;

create or replace function public.tutor_section_embeddings_drop_withdrawn()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if new.status is distinct from 'approved' then
    delete from public.tutor_section_embeddings where version_id = new.id;
  end if;
  return new;
end;
$fn$;

create trigger tutor_section_embeddings_drop_withdrawn
  after update of status on public.tutor_knowledge_versions
  for each row
  when (old.status = 'approved' and new.status is distinct from 'approved')
  execute function public.tutor_section_embeddings_drop_withdrawn();

create or replace function public.tutor_store_section_embedding(
  p_section_id uuid,
  p_version_id uuid,
  p_content_sha256 text,
  p_chunk_index integer,
  p_chunk_text text,
  p_model text,
  p_embedding double precision[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_model text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_model, '')));
  v_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_content_sha256, '')));
  v_chunk text := coalesce(p_chunk_text, '');
  v_source_id uuid;
  v_source public.tutor_knowledge_sources%rowtype;
  v_version public.tutor_knowledge_versions%rowtype;
  v_section public.tutor_knowledge_sections%rowtype;
  v_expected text;
  v_dimensions integer;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if v_model !~ '^[a-z0-9][a-z0-9._:-]{0,63}$'
     or v_hash !~ '^[a-f0-9]{64}$'
     or p_chunk_index is null
     or p_chunk_index < 0
     or p_chunk_index > 40
     or pg_catalog.char_length(v_chunk) < 1
     or pg_catalog.char_length(v_chunk) > 700
     or not public.tutor_embedding_vector_ok(p_embedding) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if public.tutor_section_body_sha(v_chunk) is distinct from v_hash then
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
  if not found or v_version.status is distinct from 'approved' or v_version.source_id is distinct from v_source.id then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_section
  from public.tutor_knowledge_sections
  where id = p_section_id
  for update;
  if not found or v_section.version_id is distinct from v_version.id then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select chunks.chunk_text into v_expected
  from public.tutor_knowledge_chunks(v_section.body_text) as chunks
  where chunks.chunk_index = p_chunk_index;
  if v_expected is distinct from v_chunk then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_dimensions := pg_catalog.cardinality(p_embedding);
  -- One lock for the scope and model, after the source lock. Concurrent stores of
  -- different sources in that scope take this same lock before the dimension check.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'tutor-embedding-dims:' || v_source.country_code || '|' || v_source.curriculum_code || '|'
      || v_source.subject_id::text || '|' || v_source.level_code || '|' || v_source.language_code || '|'
      || v_source.resource_kind || '|' || v_model,
    0::bigint
  ));
  if exists (
    select 1
    from public.tutor_section_embeddings existing
    where existing.model = v_model
      and existing.country_code = v_source.country_code
      and existing.curriculum_code = v_source.curriculum_code
      and existing.subject_id = v_source.subject_id
      and existing.level_code = v_source.level_code
      and existing.language_code = v_source.language_code
      and existing.resource_kind = v_source.resource_kind
      and existing.dimensions <> v_dimensions
  ) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  insert into public.tutor_section_embeddings (
    section_id, version_id, chunk_index, chunk_text, content_sha256, page_start, page_end,
    country_code, curriculum_code, subject_id, level_code, language_code, resource_kind,
    model, dimensions, embedding
  )
  values (
    v_section.id, v_version.id, p_chunk_index, v_chunk, v_hash, v_section.page_start, v_section.page_end,
    v_source.country_code, v_source.curriculum_code, v_source.subject_id, v_source.level_code, v_source.language_code, v_source.resource_kind,
    v_model, v_dimensions, p_embedding
  )
  on conflict (section_id, model, chunk_index) do update
    set version_id = excluded.version_id,
        chunk_text = excluded.chunk_text,
        content_sha256 = excluded.content_sha256,
        page_start = excluded.page_start,
        page_end = excluded.page_end,
        country_code = excluded.country_code,
        curriculum_code = excluded.curriculum_code,
        subject_id = excluded.subject_id,
        level_code = excluded.level_code,
        language_code = excluded.language_code,
        resource_kind = excluded.resource_kind,
        dimensions = excluded.dimensions,
        embedding = excluded.embedding,
        created_at = pg_catalog.now();

  return pg_catalog.jsonb_build_object(
    'sectionId', v_section.id,
    'versionId', v_version.id,
    'chunkIndex', p_chunk_index,
    'contentSha256', v_hash,
    'model', v_model,
    'dimensions', v_dimensions
  );
exception
  when lock_not_available or deadlock_detected or query_canceled then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.tutor_match_section_embeddings(
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_version_number integer,
  p_resource_kind text,
  p_model text,
  p_query_embedding double precision[],
  p_min_cosine double precision,
  p_limit integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_model text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_model, '')));
  v_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_resource_kind, '')));
  v_passages jsonb := '[]'::jsonb;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or v_kind not in ('teaching_explanation', 'syllabus_objective')
     or v_model !~ '^[a-z0-9][a-z0-9._:-]{0,63}$'
     or p_min_cosine is null
     or p_min_cosine < 0.5
     or p_min_cosine > 0.99
     or p_limit is null
     or p_limit < 1
     or p_limit > 8
     or not public.tutor_embedding_vector_ok(p_query_embedding) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(item.payload order by item.similarity desc, item.chunk_index), '[]'::jsonb)
  into v_passages
  from (
    select
      scored.similarity,
      scored.chunk_index,
      pg_catalog.jsonb_build_object(
        'sectionId', scored.section_id,
        'versionId', scored.version_id,
        'chunkIndex', scored.chunk_index,
        'sourceId', scored.source_id,
        'documentTitle', scored.document_title,
        'resourceKind', scored.resource_kind,
        'sectionLabel', scored.section_label,
        'pageStart', scored.page_start,
        'pageEnd', scored.page_end,
        'countryCode', scored.country_code,
        'curriculumCode', scored.curriculum_code,
        'subjectId', scored.subject_id,
        'levelCode', scored.level_code,
        'languageCode', scored.language_code,
        'versionNumber', scored.version_number,
        'provenanceLabel', scored.provenance_label,
        'contentSha256', scored.content_sha256,
        'chunkText', scored.chunk_text,
        'similarity', scored.similarity,
        'answerConfidence', null
      ) as payload
    from (
      select
        embedding.section_id,
        embedding.version_id,
        embedding.chunk_index,
        embedding.chunk_text,
        embedding.content_sha256,
        embedding.page_start,
        embedding.page_end,
        embedding.similarity,
        source.id as source_id,
        source.document_title,
        source.resource_kind,
        source.country_code,
        source.curriculum_code,
        source.subject_id,
        source.level_code,
        source.language_code,
        version.version_number,
        version.provenance_label,
        section.section_label
      from (
        select
          candidate.section_id,
          candidate.version_id,
          candidate.chunk_index,
          candidate.chunk_text,
          candidate.content_sha256,
          candidate.page_start,
          candidate.page_end,
          public.tutor_embedding_cosine(p_query_embedding, candidate.embedding) as similarity
        from public.tutor_section_embeddings candidate
        where candidate.country_code = v_country
          and candidate.curriculum_code = v_curriculum
          and candidate.subject_id = p_subject_id
          and candidate.level_code = v_level
          and candidate.language_code = v_language
          and candidate.resource_kind = v_kind
          and candidate.model = v_model
          and candidate.content_sha256 = public.tutor_section_body_sha(candidate.chunk_text)
      ) embedding
      join public.tutor_knowledge_sections section
        on section.id = embedding.section_id
       and pg_catalog.strpos(section.body_text, embedding.chunk_text) > 0
      join public.tutor_knowledge_versions version
        on version.id = section.version_id
       and version.id = embedding.version_id
       and version.status = 'approved'
       and (p_version_number is null or version.version_number = p_version_number)
      join public.tutor_knowledge_sources source
        on source.id = version.source_id
       and source.country_code = v_country
       and source.curriculum_code = v_curriculum
       and source.subject_id = p_subject_id
       and source.level_code = v_level
       and source.language_code = v_language
       and source.resource_kind = v_kind
      where embedding.similarity >= p_min_cosine
      order by embedding.similarity desc, embedding.chunk_index
      limit p_limit
    ) scored
  ) item;

  return pg_catalog.jsonb_build_object(
    'method', 'embedding_cosine_v1',
    'semanticSearch', true,
    'answerConfidence', null,
    'passages', v_passages
  );
exception
  when query_canceled or lock_not_available then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

create or replace function public.tutor_list_approved_embedding_chunks(
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_resource_kind text,
  p_model text,
  p_dimensions integer,
  p_after_section_id uuid,
  p_after_chunk_index integer,
  p_limit integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '3s'
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_model text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_model, '')));
  v_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_resource_kind, '')));
  v_chunks jsonb := '[]'::jsonb;
begin
  perform pg_catalog.set_config('lock_timeout', '3s', true);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it')
     or v_kind not in ('teaching_explanation', 'syllabus_objective')
     or v_model !~ '^[a-z0-9][a-z0-9._:-]{0,63}$'
     or p_dimensions is null
     or p_dimensions < 8
     or p_dimensions > 4096
     or p_limit is null
     or p_limit < 1
     or p_limit > 40
     or (p_after_section_id is null) is distinct from (p_after_chunk_index is null)
     or (p_after_chunk_index is not null and (p_after_chunk_index < 0 or p_after_chunk_index > 40)) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(pg_catalog.jsonb_agg(item.payload order by item.section_id, item.chunk_index), '[]'::jsonb)
  into v_chunks
  from (
    select
      section.id as section_id,
      chunks.chunk_index,
      pg_catalog.jsonb_build_object(
        'sectionId', section.id,
        'versionId', version.id,
        'chunkIndex', chunks.chunk_index,
        'chunkText', chunks.chunk_text,
        'contentSha256', public.tutor_section_body_sha(chunks.chunk_text),
        'pageStart', section.page_start,
        'pageEnd', section.page_end,
        'documentTitle', source.document_title,
        'provenanceLabel', version.provenance_label,
        'indexed', exists (
          select 1
          from public.tutor_section_embeddings embedding
          where embedding.section_id = section.id
            and embedding.model = v_model
            and embedding.chunk_index = chunks.chunk_index
            and embedding.version_id = version.id
            and embedding.content_sha256 = public.tutor_section_body_sha(chunks.chunk_text)
            and embedding.dimensions = p_dimensions
        )
      ) as payload
    from public.tutor_knowledge_sources source
    join public.tutor_knowledge_versions version
      on version.source_id = source.id
     and version.status = 'approved'
    join public.tutor_knowledge_sections section
      on section.version_id = version.id
    cross join lateral public.tutor_knowledge_chunks(section.body_text) as chunks
    where source.country_code = v_country
      and source.curriculum_code = v_curriculum
      and source.subject_id = p_subject_id
      and source.level_code = v_level
      and source.language_code = v_language
      and source.resource_kind = v_kind
      and (
        p_after_section_id is null
        or section.id > p_after_section_id
        or (section.id = p_after_section_id and chunks.chunk_index > p_after_chunk_index)
      )
    order by section.id, chunks.chunk_index
    limit p_limit
  ) item;

  return pg_catalog.jsonb_build_object(
    'model', v_model,
    'dimensions', p_dimensions,
    'chunks', v_chunks
  );
exception
  when query_canceled or lock_not_available then
    raise exception 'TUTOR_BUSY' using errcode = 'P0001';
end;
$fn$;

revoke all on function public.tutor_section_body_sha(text) from public, anon, authenticated, service_role;
revoke all on function public.tutor_knowledge_chunks(text) from public, anon, authenticated, service_role;
revoke all on function public.tutor_embedding_vector_ok(double precision[]) from public, anon, authenticated, service_role;
revoke all on function public.tutor_embedding_cosine(double precision[], double precision[]) from public, anon, authenticated, service_role;
revoke all on function public.tutor_section_embeddings_drop_withdrawn() from public, anon, authenticated, service_role;
revoke all on function public.tutor_store_section_embedding(uuid, uuid, text, integer, text, text, double precision[]) from public, anon, authenticated, service_role;
revoke all on function public.tutor_match_section_embeddings(text, text, uuid, text, text, integer, text, text, double precision[], double precision, integer) from public, anon, authenticated, service_role;
revoke all on function public.tutor_list_approved_embedding_chunks(text, text, uuid, text, text, text, text, integer, uuid, integer, integer) from public, anon, authenticated, service_role;

grant execute on function public.tutor_store_section_embedding(uuid, uuid, text, integer, text, text, double precision[]) to service_role;
grant execute on function public.tutor_match_section_embeddings(text, text, uuid, text, text, integer, text, text, double precision[], double precision, integer) to service_role;
grant execute on function public.tutor_list_approved_embedding_chunks(text, text, uuid, text, text, text, text, integer, uuid, integer, integer) to service_role;
