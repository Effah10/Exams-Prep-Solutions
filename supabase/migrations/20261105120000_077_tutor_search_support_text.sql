-- Revision-bound supportText on student scope search, denser excerpts.
-- Keeps security definer + approved/scope filters. No direct table grants to service_role.

create or replace function public.tutor_knowledge_excerpt(p_text text, p_tokens text[])
returns jsonb
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_text text := coalesce(p_text, '');
  v_len integer := pg_catalog.char_length(v_text);
  v_scan text;
  v_i integer := 1;
  v_end integer;
  v_ch text;
  v_form text;
  v_hit boolean;
  v_token_start integer;
  v_hits integer[] := '{}'::integer[];
  v_at integer;
  v_start integer;
  v_space integer;
  v_slice text;
  v_best_start integer := 1;
  v_best_score integer := -1;
  v_score integer;
  v_token text;
  v_window text;
begin
  if v_len <= 700 then
    return pg_catalog.jsonb_build_object('text', v_text, 'truncated', false);
  end if;

  v_scan := pg_catalog.lower(v_text);
  v_scan := pg_catalog.replace(v_scan, '⁰', '0');
  v_scan := pg_catalog.replace(v_scan, '¹', '1');
  v_scan := pg_catalog.replace(v_scan, '²', '2');
  v_scan := pg_catalog.replace(v_scan, '³', '3');
  v_scan := pg_catalog.replace(v_scan, '⁴', '4');
  v_scan := pg_catalog.replace(v_scan, '⁵', '5');
  v_scan := pg_catalog.replace(v_scan, '⁶', '6');
  v_scan := pg_catalog.replace(v_scan, '⁷', '7');
  v_scan := pg_catalog.replace(v_scan, '⁸', '8');
  v_scan := pg_catalog.replace(v_scan, '⁹', '9');

  while v_i <= v_len loop
    v_ch := pg_catalog.substring(v_scan, v_i, 1);
    v_token_start := v_i;
    if v_ch ~ '^[a-z]$'
       and pg_catalog.substring(v_scan, v_i + 1, 1) = '^'
       and pg_catalog.substring(v_scan, v_i + 2, 1) ~ '^[0-9]$' then
      v_end := v_i + 2;
      while pg_catalog.substring(v_scan, v_end + 1, 1) ~ '^[0-9]$' loop
        v_end := v_end + 1;
      end loop;
      v_form := v_ch || pg_catalog.substring(v_scan, v_i + 2, v_end - v_i - 1);
      v_i := v_end + 1;
    elsif v_ch ~ '^[[:alnum:]]$' then
      v_end := v_i;
      while pg_catalog.substring(v_scan, v_end + 1, 1) ~ '^[[:alnum:]]$' loop
        v_end := v_end + 1;
      end loop;
      v_form := pg_catalog.substring(v_scan, v_i, v_end - v_i + 1);
      v_i := v_end + 1;
    else
      v_i := v_i + 1;
      continue;
    end if;

    v_hit := v_form = any(coalesce(p_tokens, '{}'::text[]));
    if not v_hit
       and pg_catalog.char_length(v_form) >= 5
       and pg_catalog.right(v_form, 1) = 's'
       and pg_catalog.right(v_form, 2) <> 'ss' then
      v_hit := pg_catalog.left(v_form, pg_catalog.char_length(v_form) - 1) = any(coalesce(p_tokens, '{}'::text[]));
    end if;
    if v_hit then
      v_hits := v_hits || v_token_start;
    end if;
  end loop;

  if pg_catalog.cardinality(v_hits) = 0 then
    return pg_catalog.jsonb_build_object('text', pg_catalog.left(v_text, 700), 'truncated', true);
  end if;

  foreach v_at in array v_hits loop
    if v_at > 81 then
      v_start := v_at - 80;
    else
      v_start := 1;
    end if;
    if v_start > 1 then
      v_space := pg_catalog.strpos(pg_catalog.substring(v_text, v_start, 40), ' ');
      if v_space > 0 then
        v_start := v_start + v_space;
      end if;
    end if;
    v_window := pg_catalog.lower(pg_catalog.substring(v_text, v_start, 700));
    v_score := 0;
    foreach v_token in array coalesce(p_tokens, '{}'::text[]) loop
      if pg_catalog.strpos(v_window, v_token) > 0 then
        v_score := v_score + 1;
      end if;
    end loop;
    if v_score > v_best_score or (v_score = v_best_score and v_start < v_best_start) then
      v_best_score := v_score;
      v_best_start := v_start;
    end if;
  end loop;

  v_slice := pg_catalog.substring(v_text, v_best_start, 700);
  return pg_catalog.jsonb_build_object(
    'text', v_slice,
    'truncated', v_best_start > 1 or v_best_start + pg_catalog.char_length(v_slice) - 1 < v_len
  );
end;
$fn$;

revoke all on function public.tutor_knowledge_excerpt(text, text[])
  from public, anon, authenticated, service_role;

create or replace function public.student_tutor_search_scope(
  p_student_id uuid,
  p_country_code text,
  p_curriculum_code text,
  p_subject_id uuid,
  p_level_code text,
  p_language_code text,
  p_query text,
  p_include_synthetic boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_country text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_country_code, '')));
  v_curriculum text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_curriculum_code, '')));
  v_level text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_level_code, '')));
  v_language text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_language_code, '')));
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_all text[];
  v_tokens text[];
  v_truncated boolean := false;
  v_teaching integer := 0;
  v_syllabus integer := 0;
  v_teaching_passages jsonb := '[]'::jsonb;
  v_syllabus_passages jsonb := '[]'::jsonb;
  v_reason text := null;
  v_approved boolean := false;
begin
  perform public.student_tutor_require(p_student_id);
  if v_country !~ '^[A-Z]{2}$'
     or v_curriculum !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_level !~ '^[a-z0-9][a-z0-9-]{0,40}$'
     or v_language not in ('en', 'fr', 'it') then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.subjects where id = p_subject_id and is_active = true) then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from public.tutor_knowledge_sections section
    join public.tutor_knowledge_versions version on version.id = section.version_id
    join public.tutor_knowledge_sources source on source.id = version.source_id
    where version.status = 'approved'
      and source.resource_kind = 'teaching_explanation'
      and source.country_code = v_country
      and source.curriculum_code = v_curriculum
      and source.subject_id = p_subject_id
      and source.level_code = v_level
      and source.language_code = v_language
      and public.student_tutor_section_visible(source.document_title, section.body_text, version.provenance_label, p_include_synthetic)
  ) into v_approved;

  if pg_catalog.char_length(v_query) > 500 then
    v_reason := 'query_too_long';
  else
    v_all := public.tutor_knowledge_tokens(v_query);
    if pg_catalog.cardinality(v_all) > 12 then
      v_truncated := true;
    end if;
    select coalesce(pg_catalog.array_agg(picked.token order by pg_catalog.char_length(picked.token) desc, picked.token), '{}'::text[])
    into v_tokens
    from (
      select token
      from pg_catalog.unnest(v_all) as token
      order by pg_catalog.char_length(token) desc, token
      limit 12
    ) picked;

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
            where query_token.token = any(public.tutor_knowledge_tokens(section.body_text || ' ' || section.section_label))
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
          and public.student_tutor_section_visible(source.document_title, section.body_text, version.provenance_label, p_include_synthetic)
      ),
      matched as (
        select * from scored where overlap > 0
      ),
      packed as (
        select
          match.*,
          public.tutor_knowledge_excerpt(match.body_text, v_tokens) as excerpt,
          pg_catalog.row_number() over (
            partition by match.resource_kind
            order by match.overlap desc, match.version_number desc, match.page_start asc nulls last, match.section_order asc, match.section_id asc
          ) as rank
        from matched match
      )
      select
        count(*) filter (where resource_kind = 'teaching_explanation')::integer,
        count(*) filter (where resource_kind = 'syllabus_objective')::integer,
        coalesce((
          select pg_catalog.jsonb_agg(row_payload.payload order by row_payload.rank)
          from (
            select
              packed.rank,
              pg_catalog.jsonb_build_object(
                'role', 'reference',
                'versionId', packed.version_id,
                'sectionId', packed.section_id,
                'sourceId', packed.source_id,
                'documentTitle', packed.document_title,
                'resourceKind', packed.resource_kind,
                'sectionLabel', packed.section_label,
                'sectionOrder', packed.section_order,
                'pageStart', packed.page_start,
                'pageEnd', packed.page_end,
                'countryCode', packed.country_code,
                'curriculumCode', packed.curriculum_code,
                'subjectId', packed.subject_id,
                'levelCode', packed.level_code,
                'languageCode', packed.language_code,
                'versionNumber', packed.version_number,
                'provenanceLabel', packed.provenance_label,
                'overlap', packed.overlap,
                'text', packed.excerpt ->> 'text',
                'supportText', packed.body_text,
                'truncated', (packed.excerpt ->> 'truncated')::boolean
              ) as payload
            from packed
            where packed.resource_kind = 'teaching_explanation' and packed.rank <= 4
          ) row_payload
        ), '[]'::jsonb),
        coalesce((
          select pg_catalog.jsonb_agg(row_payload.payload order by row_payload.rank)
          from (
            select
              packed.rank,
              pg_catalog.jsonb_build_object(
                'role', 'reference',
                'versionId', packed.version_id,
                'sectionId', packed.section_id,
                'sourceId', packed.source_id,
                'documentTitle', packed.document_title,
                'resourceKind', packed.resource_kind,
                'sectionLabel', packed.section_label,
                'sectionOrder', packed.section_order,
                'pageStart', packed.page_start,
                'pageEnd', packed.page_end,
                'countryCode', packed.country_code,
                'curriculumCode', packed.curriculum_code,
                'subjectId', packed.subject_id,
                'levelCode', packed.level_code,
                'languageCode', packed.language_code,
                'versionNumber', packed.version_number,
                'provenanceLabel', packed.provenance_label,
                'overlap', packed.overlap,
                'text', packed.excerpt ->> 'text',
                'supportText', packed.body_text,
                'truncated', (packed.excerpt ->> 'truncated')::boolean
              ) as payload
            from packed
            where packed.resource_kind = 'syllabus_objective' and packed.rank <= 2
          ) row_payload
        ), '[]'::jsonb)
      into v_teaching, v_syllabus, v_teaching_passages, v_syllabus_passages
      from matched;

      if v_teaching = 0 and v_syllabus = 0 then
        v_reason := 'no_approved_match';
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'approvedTeaching', v_approved,
    'queryTruncated', v_truncated,
    'reason', v_reason,
    'teachingOmitted', v_teaching > 4,
    'syllabusOmitted', v_syllabus > 2,
    'teaching', v_teaching_passages,
    'syllabus', v_syllabus_passages
  );
end;
$fn$;

revoke all on function public.student_tutor_search_scope(uuid, text, text, uuid, text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.student_tutor_search_scope(uuid, text, text, uuid, text, text, text, boolean)
  to service_role;
