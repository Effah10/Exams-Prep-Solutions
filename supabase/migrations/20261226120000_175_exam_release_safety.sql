-- Release safety corrections for migrations 173 and 174. Apply directly after 174.
--
-- No table data is rewritten. Existing pairings, papers, attempts, answers, scores and
-- ranking records are unchanged.
--   1. Structure validation rejects fractional or out-of-range numbers and wrong JSON types
--      with the documented issue codes instead of a raw cast error.
--   2. A component publication restriction cannot be removed through the paper profile, and
--      a component paper cannot be published (or kept published) with questions or an
--      expected count outside its components.
--   3. Staff Full exam pairings must agree on every recorded identity field and on
--      provenance. New pairings are checked when they are written; existing pairings are
--      kept and evaluated when the catalogue and the start read them.
--   4. student_attempt_layout decides follow-on membership from the attempt itself, so later
--      changes to paper membership never alter a historical layout.
--   5. admin_link_exam_paper_passage locks questions before the paper, the same order used by
--      examination starts and publication, so the two cannot deadlock.
--   6. The passage trigger function from 174 is no longer executable by API roles.

-- ---------------------------------------------------------------------------
-- 1. Structure validation
-- ---------------------------------------------------------------------------
create or replace function public.exam_structure_int(p_value jsonb, p_min integer, p_max integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    return null;
  end if;
  v := (p_value #>> '{}')::numeric;
  if v <> trunc(v) or v < p_min or v > p_max then
    return null;
  end if;
  return v::integer;
end;
$$;

create or replace function public.exam_structure_number(p_value jsonb, p_min numeric, p_max numeric)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    return null;
  end if;
  v := (p_value #>> '{}')::numeric;
  if v < p_min or v > p_max then
    return null;
  end if;
  return v;
end;
$$;

revoke all on function public.exam_structure_int(jsonb, integer, integer) from public, anon;
revoke all on function public.exam_structure_number(jsonb, numeric, numeric) from public, anon;
grant execute on function public.exam_structure_int(jsonb, integer, integer) to authenticated;
grant execute on function public.exam_structure_number(jsonb, numeric, numeric) to authenticated;

create or replace function public.exam_structure_issues(p_structure jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_issues text[] := '{}';
  v_part jsonb;
  v_section jsonb;
  v_keys text[] := '{}';
  v_components text[] := '{}';
  v_from integer;
  v_to integer;
  v_ranges int4range[] := '{}';
  v_range int4range;
  v_pick integer;
  v_mode text;
  v_kind text;
  v_component jsonb;
begin
  if p_structure is null then
    return v_issues;
  end if;
  if jsonb_typeof(p_structure) <> 'object' then
    return array['structure_not_object'];
  end if;
  if coalesce(p_structure ->> 'version', '') <> '1' then
    v_issues := array_append(v_issues, 'structure_version_unsupported');
  end if;
  if jsonb_typeof(p_structure -> 'profile') is distinct from 'string'
     or (p_structure ->> 'profile') !~ '^[a-z0-9_]{1,60}$' then
    v_issues := array_append(v_issues, 'structure_profile_invalid');
  end if;
  if char_length(coalesce(p_structure ->> 'label', '')) > 120
     or char_length(coalesce(p_structure ->> 'instructions', '')) > 4000 then
    v_issues := array_append(v_issues, 'structure_text_too_long');
  end if;
  if p_structure ? 'totalQuestions'
     and public.exam_structure_int(p_structure -> 'totalQuestions', 1, 500) is null then
    v_issues := array_append(v_issues, 'structure_total_invalid');
  end if;
  if jsonb_typeof(p_structure -> 'parts') is distinct from 'array' then
    return array_append(v_issues, 'structure_parts_invalid');
  end if;
  if jsonb_array_length(p_structure -> 'parts') not between 1 and 10 then
    return array_append(v_issues, 'structure_parts_invalid');
  end if;

  for v_part in select value from jsonb_array_elements(p_structure -> 'parts') loop
    if jsonb_typeof(v_part) <> 'object' then
      v_issues := array_append(v_issues, 'structure_part_invalid');
      continue;
    end if;
    if jsonb_typeof(v_part -> 'key') is distinct from 'string'
       or (v_part ->> 'key') !~ '^[A-Za-z0-9_-]{1,20}$'
       or jsonb_typeof(v_part -> 'label') is distinct from 'string'
       or char_length(v_part ->> 'label') not between 1 and 80
       or char_length(coalesce(v_part ->> 'title', '')) > 160
       or char_length(coalesce(v_part ->> 'instructions', '')) > 4000 then
      v_issues := array_append(v_issues, 'structure_part_invalid');
      continue;
    end if;
    if ('part:' || (v_part ->> 'key')) = any (v_keys) then
      v_issues := array_append(v_issues, 'structure_key_duplicate');
    end if;
    v_keys := array_append(v_keys, 'part:' || (v_part ->> 'key'));
    v_component := v_part -> 'component';
    if v_component is not null and jsonb_typeof(v_component) <> 'null' then
      if jsonb_typeof(v_component) <> 'string'
         or (v_component #>> '{}') !~ '^[a-z0-9_]{1,40}$'
         or (v_component #>> '{}') = any (v_components) then
        v_issues := array_append(v_issues, 'structure_component_invalid');
      end if;
      v_components := array_append(v_components, v_component #>> '{}');
    end if;
    if jsonb_typeof(v_part -> 'sections') is distinct from 'array' then
      v_issues := array_append(v_issues, 'structure_sections_invalid');
      continue;
    end if;
    if jsonb_array_length(v_part -> 'sections') not between 1 and 20 then
      v_issues := array_append(v_issues, 'structure_sections_invalid');
      continue;
    end if;
    for v_section in select value from jsonb_array_elements(v_part -> 'sections') loop
      if jsonb_typeof(v_section) <> 'object' then
        v_issues := array_append(v_issues, 'structure_section_invalid');
        continue;
      end if;
      if jsonb_typeof(v_section -> 'key') is distinct from 'string'
         or (v_section ->> 'key') !~ '^[A-Za-z0-9_-]{1,20}$'
         or jsonb_typeof(v_section -> 'label') is distinct from 'string'
         or char_length(v_section ->> 'label') not between 1 and 80
         or char_length(coalesce(v_section ->> 'title', '')) > 160
         or char_length(coalesce(v_section ->> 'instructions', '')) > 4000
         or jsonb_typeof(v_section -> 'from') is distinct from 'number'
         or jsonb_typeof(v_section -> 'to') is distinct from 'number' then
        v_issues := array_append(v_issues, 'structure_section_invalid');
        continue;
      end if;
      if ('section:' || (v_section ->> 'key')) = any (v_keys) then
        v_issues := array_append(v_issues, 'structure_key_duplicate');
      end if;
      v_keys := array_append(v_keys, 'section:' || (v_section ->> 'key'));
      v_from := public.exam_structure_int(v_section -> 'from', 1, 500);
      v_to := public.exam_structure_int(v_section -> 'to', 1, 500);
      if v_from is null or v_to is null or v_to < v_from then
        v_issues := array_append(v_issues, 'structure_range_invalid');
        continue;
      end if;
      v_range := int4range(v_from, v_to, '[]');
      if exists (select 1 from unnest(v_ranges) r where r && v_range) then
        v_issues := array_append(v_issues, 'structure_range_overlap');
      end if;
      v_ranges := array_append(v_ranges, v_range);
      if v_section ? 'kind' and jsonb_typeof(v_section -> 'kind') is distinct from 'string' then
        v_issues := array_append(v_issues, 'structure_kind_invalid');
      else
        v_kind := coalesce(v_section ->> 'kind', 'objective');
        if v_kind not in ('objective', 'theory', 'essay', 'comprehension', 'summary') then
          v_issues := array_append(v_issues, 'structure_kind_invalid');
        end if;
      end if;
      if v_section ? 'rule' and jsonb_typeof(v_section -> 'rule') not in ('object', 'null') then
        v_issues := array_append(v_issues, 'structure_rule_invalid');
      else
        v_mode := coalesce(v_section -> 'rule' ->> 'mode', 'all');
        if v_mode not in ('all', 'choose') then
          v_issues := array_append(v_issues, 'structure_rule_invalid');
        elsif v_mode = 'choose' then
          v_pick := public.exam_structure_int(v_section -> 'rule' -> 'pick', 1, 500);
          if v_pick is null or v_pick > (v_to - v_from + 1) then
            v_issues := array_append(v_issues, 'structure_rule_invalid');
          end if;
        end if;
      end if;
      if (v_section ? 'marks' and public.exam_structure_number(v_section -> 'marks', 0, 1000) is null)
         or (v_section ? 'questionMarks' and public.exam_structure_number(v_section -> 'questionMarks', 0, 1000) is null) then
        v_issues := array_append(v_issues, 'structure_marks_invalid');
      end if;
      if v_section ? 'durationMinutes'
         and public.exam_structure_int(v_section -> 'durationMinutes', 1, 1440) is null then
        v_issues := array_append(v_issues, 'structure_duration_invalid');
      end if;
      v_component := v_section -> 'component';
      if v_component is not null and jsonb_typeof(v_component) <> 'null' then
        if jsonb_typeof(v_component) <> 'string'
           or (v_component #>> '{}') !~ '^[a-z0-9_]{1,40}$'
           or (v_component #>> '{}') = any (v_components) then
          v_issues := array_append(v_issues, 'structure_component_invalid');
        end if;
        v_components := array_append(v_components, v_component #>> '{}');
      end if;
    end loop;
  end loop;

  if p_structure ? 'publication' then
    if jsonb_typeof(p_structure -> 'publication') <> 'object'
       or coalesce(p_structure -> 'publication' ->> 'scope', '') not in ('complete', 'component') then
      v_issues := array_append(v_issues, 'structure_publication_invalid');
    elsif p_structure -> 'publication' ->> 'scope' = 'component' then
      if jsonb_typeof(p_structure -> 'publication' -> 'components') is distinct from 'array' then
        v_issues := array_append(v_issues, 'structure_publication_invalid');
      elsif jsonb_array_length(p_structure -> 'publication' -> 'components') = 0
         or exists (
           select 1 from jsonb_array_elements(p_structure -> 'publication' -> 'components') c
           where jsonb_typeof(c) <> 'string' or (c #>> '{}') <> all (v_components)
         ) then
        v_issues := array_append(v_issues, 'structure_publication_invalid');
      end if;
    end if;
  end if;

  return (select coalesce(array_agg(distinct i order by i), '{}') from unnest(v_issues) i);
end;
$$;

revoke all on function public.exam_structure_issues(jsonb) from public, anon;
grant execute on function public.exam_structure_issues(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Component publication integrity
-- ---------------------------------------------------------------------------
-- Question ranges that belong to the components a component-only structure publishes.
create or replace function public.exam_structure_component_ranges(p_structure jsonb)
returns int4range[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(int4range(
           public.exam_structure_int(s.value -> 'from', 1, 500),
           public.exam_structure_int(s.value -> 'to', 1, 500), '[]')), '{}')
  from jsonb_array_elements(case when jsonb_typeof(p_structure -> 'parts') = 'array' then p_structure -> 'parts' else '[]'::jsonb end) p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.value -> 'sections') = 'array' then p.value -> 'sections' else '[]'::jsonb end) s
  where public.exam_structure_is_component_only(p_structure)
    and jsonb_typeof(p_structure -> 'publication' -> 'components') = 'array'
    and coalesce(s.value ->> 'component', p.value ->> 'component') in (
      select c from jsonb_array_elements_text(p_structure -> 'publication' -> 'components') c)
    and public.exam_structure_int(s.value -> 'from', 1, 500) is not null
    and public.exam_structure_int(s.value -> 'to', 1, 500) >= public.exam_structure_int(s.value -> 'from', 1, 500);
$$;

revoke all on function public.exam_structure_component_ranges(jsonb) from public, anon, authenticated;

-- Number of the paper's questions that sit outside the published components.
create or replace function public.exam_paper_component_outside(p_paper_id uuid, p_structure jsonb)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id
    and (epq.source_number is null
      or not exists (
        select 1 from unnest(public.exam_structure_component_ranges(p_structure)) r
        where r @> epq.source_number));
$$;

revoke all on function public.exam_paper_component_outside(uuid, jsonb) from public, anon, authenticated;

create or replace function public.admin_set_exam_paper_profile(
  p_paper_id uuid,
  p_structure jsonb,
  p_candidate_category text default null,
  p_exam_version text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_issues text[];
  v_category text := nullif(trim(coalesce(p_candidate_category, '')), '');
  v_version text := nullif(trim(coalesce(p_exam_version, '')), '');
  v_structure jsonb := p_structure;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_category is not null and v_category not in ('school', 'private') then
    raise exception 'PAPER_CANDIDATE_CATEGORY_INVALID' using errcode = '22023';
  end if;
  if v_version is not null and v_version !~ '^[A-Za-z0-9][A-Za-z0-9 ._/()-]{0,39}$' then
    raise exception 'PAPER_EXAM_VERSION_INVALID' using errcode = '22023';
  end if;
  if v_structure is not null and jsonb_typeof(v_structure) = 'null' then
    v_structure := null;
  end if;
  -- Publication scope is owned by admin_set_exam_paper_publication_scope.
  if v_structure is null and public.exam_structure_is_component_only(v_paper.structure) then
    raise exception 'PUBLICATION_SCOPE_LOCKED' using errcode = '55000',
      detail = 'A component publication keeps its structure. Change the publication scope of the draft first.';
  end if;
  if v_structure is not null then
    if jsonb_typeof(v_structure) = 'object' then
      v_structure := v_structure - 'publication';
      if v_paper.structure ? 'publication' then
        v_structure := v_structure || jsonb_build_object('publication', v_paper.structure -> 'publication');
      end if;
    end if;
  end if;
  v_issues := public.exam_structure_issues(v_structure);
  if cardinality(v_issues) > 0 then
    raise exception 'EXAM_STRUCTURE_INVALID' using errcode = '22023', detail = array_to_string(v_issues, ',');
  end if;
  if public.exam_structure_is_component_only(v_structure)
     and public.exam_paper_component_outside(p_paper_id, v_structure) > 0 then
    raise exception 'PUBLICATION_COMPONENT_MISMATCH' using errcode = '22023',
      detail = 'Every question on the paper must belong to the selected components.';
  end if;

  update public.exam_papers
  set structure = v_structure,
      candidate_category = v_category,
      exam_version = v_version,
      updated_by = v_uid,
      updated_at = now()
  where id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'exam_paper_profile_set', 'exam_papers', p_paper_id, jsonb_build_object(
    'profile', v_structure ->> 'profile',
    'candidateCategory', jsonb_build_object('from', v_paper.candidate_category, 'to', v_category),
    'examVersion', jsonb_build_object('from', v_paper.exam_version, 'to', v_version),
    'status', v_paper.status
  ));

  return jsonb_build_object('paperId', p_paper_id, 'profile', v_structure ->> 'profile');
exception
  when unique_violation then
    raise exception 'PAPER_IDENTITY_DUPLICATE' using errcode = '23505';
end;
$$;

revoke all on function public.admin_set_exam_paper_profile(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_set_exam_paper_profile(uuid, jsonb, text, text) to authenticated;

-- Every publication path ends in an exam_papers update, so the guard lives on the table.
create or replace function public.exam_papers_component_publication_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published'
     and public.exam_structure_is_component_only(new.structure)
     and (
       old.status is distinct from 'published'
       or new.structure is distinct from old.structure
       or new.expected_question_count is distinct from old.expected_question_count
     ) then
    if public.exam_paper_component_outside(new.id, new.structure) > 0
       or new.expected_question_count is distinct from (
         select count(*)::integer from public.exam_paper_questions epq where epq.paper_id = new.id
       ) then
      raise exception 'PUBLICATION_COMPONENT_MISMATCH' using errcode = '22023',
        detail = 'A component publication must contain exactly the questions of its components.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.exam_papers_component_publication_guard() from public, anon, authenticated;

drop trigger if exists exam_papers_component_publication_guard_trg on public.exam_papers;
create trigger exam_papers_component_publication_guard_trg
  before update of status, structure, expected_question_count on public.exam_papers
  for each row execute function public.exam_papers_component_publication_guard();

-- ---------------------------------------------------------------------------
-- 3. Full exam pairing
-- ---------------------------------------------------------------------------
-- A staff pairing may fill gaps (a field recorded on one paper only) but never joins papers
-- whose recorded identity differs. Practice material never pairs with possible official
-- material, and two different recorded provenances never pair.
create or replace function public.exam_full_exam_pair_compatible(
  p_objective public.exam_papers,
  p_theory public.exam_papers
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_objective.paper_type = 'objective'
    and p_theory.paper_type = 'theory'
    and p_objective.subject_id = p_theory.subject_id
    and p_objective.session is not distinct from p_theory.session
    and p_objective.candidate_category is not distinct from p_theory.candidate_category
    and lower(coalesce(trim(p_objective.exam_version), '')) = lower(coalesce(trim(p_theory.exam_version), ''))
    and (p_objective.year is null or p_theory.year is null or p_objective.year = p_theory.year)
    and (nullif(lower(trim(p_objective.exam_body)), '') is null
      or nullif(lower(trim(p_theory.exam_body)), '') is null
      or lower(trim(p_objective.exam_body)) = lower(trim(p_theory.exam_body)))
    and (nullif(lower(trim(p_objective.examination)), '') is null
      or nullif(lower(trim(p_theory.examination)), '') is null
      or lower(trim(p_objective.examination)) = lower(trim(p_theory.examination)))
    and (nullif(lower(trim(p_objective.country_code)), '') is null
      or nullif(lower(trim(p_theory.country_code)), '') is null
      or lower(trim(p_objective.country_code)) = lower(trim(p_theory.country_code)))
    and public.exam_paper_is_practice_material(p_objective.source_classification)
      = public.exam_paper_is_practice_material(p_theory.source_classification)
    and (p_objective.source_classification is null
      or p_theory.source_classification is null
      or p_objective.source_classification = p_theory.source_classification)
    and not public.exam_structure_is_component_only(p_objective.structure)
    and not public.exam_structure_is_component_only(p_theory.structure),
    false);
$$;

revoke all on function public.exam_full_exam_pair_compatible(public.exam_papers, public.exam_papers) from public, anon, authenticated;

-- New or edited staff pairings are checked when written. Existing rows are not touched.
create or replace function public.exam_paper_full_exam_pairs_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_objective public.exam_papers%rowtype;
  v_theory public.exam_papers%rowtype;
begin
  select * into v_objective from public.exam_papers where id = new.objective_paper_id;
  select * into v_theory from public.exam_papers where id = new.theory_paper_id;
  if v_objective.id is null or v_theory.id is null
     or not public.exam_full_exam_pair_compatible(v_objective, v_theory) then
    raise exception 'FULL_EXAM_PAIR_INCOMPATIBLE' using errcode = '22023',
      detail = 'Both papers must share subject, session, candidate category, version and every recorded year, body, examination, country and source.';
  end if;
  return new;
end;
$$;

revoke all on function public.exam_paper_full_exam_pairs_validate() from public, anon, authenticated;

drop trigger if exists exam_paper_full_exam_pairs_validate_trg on public.exam_paper_full_exam_pairs;
create trigger exam_paper_full_exam_pairs_validate_trg
  before insert or update of objective_paper_id, theory_paper_id on public.exam_paper_full_exam_pairs
  for each row execute function public.exam_paper_full_exam_pairs_validate();

create or replace function public.student_full_exam_pair_valid(
  p_objective_paper_id uuid,
  p_theory_paper_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_obj public.exam_papers%rowtype;
  v_th public.exam_papers%rowtype;
  v_obj_count integer;
  v_th_count integer;
begin
  if p_objective_paper_id is null or p_theory_paper_id is null
     or p_objective_paper_id = p_theory_paper_id then
    return false;
  end if;
  select * into v_obj from public.exam_papers where id = p_objective_paper_id;
  if not found then return false; end if;
  select * into v_th from public.exam_papers where id = p_theory_paper_id;
  if not found then return false; end if;
  if v_obj.paper_type is distinct from 'objective'
     or v_th.paper_type is distinct from 'theory'
     or v_obj.status is distinct from 'published'
     or v_th.status is distinct from 'published'
     or v_obj.subject_id is distinct from v_th.subject_id then
    return false;
  end if;
  if public.student_past_paper_reason(p_objective_paper_id) is not null
     or public.student_past_paper_reason(p_theory_paper_id) is not null then
    return false;
  end if;
  if public.exam_structure_is_component_only(v_obj.structure)
     or public.exam_structure_is_component_only(v_th.structure) then
    return false;
  end if;

  -- 1) A staff pairing is honoured only while both papers remain compatible.
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
      and p.theory_paper_id = p_theory_paper_id
  ) then
    return public.exam_full_exam_pair_compatible(v_obj, v_th);
  end if;

  -- 2) A paper that staff paired elsewhere is never auto-paired, even if that pairing is
  --    currently not honoured.
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id in (p_objective_paper_id, p_theory_paper_id)
       or p.theory_paper_id in (p_objective_paper_id, p_theory_paper_id)
  ) then
    return false;
  end if;

  -- 3) Auto-pair only on a unique, fully recorded fingerprint. An unknown session is not
  --    evidence that two papers come from the same sitting.
  if v_obj.year is null or v_th.year is distinct from v_obj.year then
    return false;
  end if;
  if nullif(trim(coalesce(v_obj.session, '')), '') is null
     or nullif(trim(coalesce(v_th.session, '')), '') is null then
    return false;
  end if;
  if v_obj.source_classification is distinct from v_th.source_classification
     or v_obj.candidate_category is distinct from v_th.candidate_category
     or lower(coalesce(trim(v_obj.exam_version), '')) <> lower(coalesce(trim(v_th.exam_version), ''))
     or lower(trim(coalesce(v_obj.exam_body, ''))) <> lower(trim(coalesce(v_th.exam_body, '')))
     or lower(trim(coalesce(v_obj.examination, ''))) <> lower(trim(coalesce(v_th.examination, '')))
     or lower(trim(coalesce(v_obj.session, ''))) <> lower(trim(coalesce(v_th.session, '')))
     or lower(trim(coalesce(v_obj.country_code, ''))) <> lower(trim(coalesce(v_th.country_code, ''))) then
    return false;
  end if;

  select count(*)::integer into v_obj_count
  from public.exam_papers o
  where o.status = 'published'
    and o.paper_type = 'objective'
    and o.subject_id = v_obj.subject_id
    and o.year = v_obj.year
    and lower(trim(coalesce(o.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(o.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(o.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(o.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and o.source_classification is not distinct from v_obj.source_classification
    and o.candidate_category is not distinct from v_obj.candidate_category
    and lower(coalesce(trim(o.exam_version), '')) = lower(coalesce(trim(v_obj.exam_version), ''))
    and not public.exam_structure_is_component_only(o.structure)
    and public.student_past_paper_reason(o.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = o.id or p.theory_paper_id = o.id
    );

  select count(*)::integer into v_th_count
  from public.exam_papers t
  where t.status = 'published'
    and t.paper_type = 'theory'
    and t.subject_id = v_obj.subject_id
    and t.year = v_obj.year
    and lower(trim(coalesce(t.exam_body, ''))) = lower(trim(coalesce(v_obj.exam_body, '')))
    and lower(trim(coalesce(t.examination, ''))) = lower(trim(coalesce(v_obj.examination, '')))
    and lower(trim(coalesce(t.session, ''))) = lower(trim(coalesce(v_obj.session, '')))
    and lower(trim(coalesce(t.country_code, ''))) = lower(trim(coalesce(v_obj.country_code, '')))
    and t.source_classification is not distinct from v_obj.source_classification
    and t.candidate_category is not distinct from v_obj.candidate_category
    and lower(coalesce(trim(t.exam_version), '')) = lower(coalesce(trim(v_obj.exam_version), ''))
    and not public.exam_structure_is_component_only(t.structure)
    and public.student_past_paper_reason(t.id) is null
    and not exists (
      select 1 from public.exam_paper_full_exam_pairs p
      where p.objective_paper_id = t.id or p.theory_paper_id = t.id
    );

  return v_obj_count = 1 and v_th_count = 1;
end;
$$;

revoke all on function public.student_full_exam_pair_valid(uuid, uuid) from public, anon;
grant execute on function public.student_full_exam_pair_valid(uuid, uuid) to authenticated;

-- The catalogue lists only staff pairings the start will honour, and marks every staff-paired
-- paper so the client never auto-pairs it with something else.
create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
  v_pairs jsonb;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'subjectId', s.id,
    'subjectName', s.name,
    'subjectSlug', s.slug,
    'year', p.year,
    'paperType', p.paper_type,
    'paperNumber', p.paper_number,
    'examBody', p.exam_body,
    'examination', p.examination,
    'session', p.session,
    'countryCode', p.country_code,
    'sourceClassification', p.source_classification,
    'candidateCategory', p.candidate_category,
    'examVersion', p.exam_version,
    'structure', public.exam_structure_summary(p.structure),
    'componentOnly', public.exam_structure_is_component_only(p.structure),
    'staffPaired', exists (
      select 1 from public.exam_paper_full_exam_pairs fp
      where fp.objective_paper_id = p.id or fp.theory_paper_id = p.id),
    'durationMinutes', p.duration_minutes,
    'sectionADurationMinutes', p.section_a_duration_minutes,
    'sectionBDurationMinutes', p.section_b_duration_minutes,
    'questionCount', coalesce(counts.total, 0),
    'objectiveCount', coalesce(counts.objective, 0),
    'theoryCount', coalesce(counts.theory, 0),
    'publishedAt', coalesce(p.first_published_at, p.created_at),
    'startable', availability.reason is null,
    'reason', availability.reason,
    'resumeAttemptId', resume.id
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  left join lateral (
    select
      count(*)::integer as total,
      count(*) filter (where q.question_type = 'objective')::integer as objective,
      count(*) filter (where q.question_type = 'theory')::integer as theory
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p.id
  ) counts on true
  cross join lateral (select public.student_past_paper_reason(p.id) as reason) availability
  left join lateral (
    select ea.id from public.exam_attempts ea
    where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
    order by ea.started_at desc limit 1
  ) resume on true
  where p.status = 'published'
    and p.paper_type in ('objective', 'theory', 'mixed');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', pair.id,
    'objectivePaperId', pair.objective_paper_id,
    'theoryPaperId', pair.theory_paper_id
  ) order by pair.created_at), '[]'::jsonb)
  into v_pairs
  from public.exam_paper_full_exam_pairs pair
  join public.exam_papers obj
    on obj.id = pair.objective_paper_id
   and obj.status = 'published'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where public.exam_full_exam_pair_compatible(obj, th);

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

comment on function public.student_exams_catalogue() is
  'Published Past Papers with catalogue metadata, provenance and structure summary, plus the staff Full exam pairings the start honours.';

-- ---------------------------------------------------------------------------
-- 4. Frozen attempt layout
-- ---------------------------------------------------------------------------
-- A paired attempt captures only the Objective paper's non-theory questions at start and
-- only the follow-on paper's theory questions when Section B opens, so the captured question
-- type identifies the follow-on part without reading live paper membership.
create or replace function public.student_attempt_layout(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
begin
  if v_uid is null then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_attempt from public.exam_attempts a where a.id = p_attempt_id and a.student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'structure', v_attempt.paper_snapshot -> 'structure',
    'followOnStructure', v_attempt.paper_snapshot -> 'followOnStructure',
    'passages', coalesce((
      select jsonb_agg(jsonb_build_object('id', ap.passage_id, 'kind', ap.kind, 'title', ap.title, 'body', ap.body)
        order by ap.created_at, ap.passage_id)
      from public.attempt_passages ap
      where ap.attempt_id = p_attempt_id
    ), '[]'::jsonb),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'attemptQuestionId', aq.id,
          'passageId', aq.question_snapshot ->> 'passageId',
          'followOn', v_attempt.follow_on_paper_id is not null
            and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'theory')
        order by aq.display_order)
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_attempt_layout(uuid) from public, anon;
grant execute on function public.student_attempt_layout(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Passage linking: questions are locked before the paper
-- ---------------------------------------------------------------------------
create or replace function public.admin_link_exam_paper_passage(
  p_paper_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_kind text := coalesce(nullif(trim(p_kind), ''), 'passage');
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_body text := p_body;
  v_sha text;
  v_passage uuid;
  v_item jsonb;
  v_question public.questions%rowtype;
  v_expected text;
  v_next text;
  v_ids uuid[];
  v_before jsonb := '[]'::jsonb;
  v_linked integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_kind not in ('passage', 'poem', 'extract', 'instructions') then
    raise exception 'PASSAGE_KIND_INVALID' using errcode = '22023';
  end if;
  if v_body is null or char_length(btrim(v_body)) < 40 or char_length(v_body) > 20000 then
    raise exception 'PASSAGE_BODY_INVALID' using errcode = '22023';
  end if;
  if v_title is not null and char_length(v_title) > 200 then
    raise exception 'PASSAGE_TITLE_INVALID' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'PASSAGE_ITEMS_INVALID' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where jsonb_typeof(i) <> 'object'
       or jsonb_typeof(i -> 'questionId') is distinct from 'string'
       or (i ->> 'questionId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'PASSAGE_ITEMS_INVALID' using errcode = '22023';
  end if;

  select array_agg(distinct (value ->> 'questionId')::uuid order by (value ->> 'questionId')::uuid) into v_ids
  from jsonb_array_elements(p_items);
  if cardinality(v_ids) <> jsonb_array_length(p_items) then
    raise exception 'PASSAGE_ITEMS_INVALID' using errcode = '22023';
  end if;

  -- Same order as student_start_past_paper and admin_publish_exam_paper: questions, then paper.
  perform 1 from public.questions where id = any (v_ids) order by id for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_sha := encode(extensions.digest(convert_to(v_body, 'UTF8'), 'sha256'), 'hex');
  insert into public.exam_paper_passages (paper_id, kind, title, body, body_sha256, created_by)
  values (p_paper_id, v_kind, v_title, v_body, v_sha, v_uid)
  on conflict (paper_id, body_sha256) do update set updated_at = now()
  returning id into v_passage;

  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_question from public.questions where id = (v_item ->> 'questionId')::uuid;
    if not found or not exists (
      select 1 from public.exam_paper_questions epq
      where epq.paper_id = p_paper_id and epq.question_id = v_question.id
    ) then
      raise exception 'PASSAGE_QUESTION_NOT_ON_PAPER' using errcode = '22023';
    end if;
    v_expected := v_item ->> 'expectedText';
    if v_question.question_text is distinct from v_expected then
      raise exception 'PASSAGE_QUESTION_CHANGED' using errcode = '55000';
    end if;
    if exists (
      select 1 from public.exam_paper_questions epq
      where epq.paper_id = p_paper_id and epq.question_id = v_question.id and epq.passage_id = v_passage
    ) then
      continue;
    end if;
    if strpos(v_question.question_text, v_body) = 0 then
      raise exception 'PASSAGE_NOT_IN_QUESTION' using errcode = '22023';
    end if;
    -- Question text is never rewritten: practice, mocks and revision draw questions from the
    -- bank without paper passages. Structured papers hide the duplicate when rendering.
    v_next := public.exam_passage_strip(v_question.question_text, v_body);
    if v_next is distinct from (v_item ->> 'newText') or char_length(v_next) < 3 then
      raise exception 'PASSAGE_STRIP_MISMATCH' using errcode = '22023';
    end if;
    v_before := v_before || jsonb_build_array(jsonb_build_object(
      'questionId', v_question.id, 'version', v_question.version));
    update public.exam_paper_questions
    set passage_id = v_passage
    where paper_id = p_paper_id and question_id = v_question.id;
    v_linked := v_linked + 1;
  end loop;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'exam_paper_passage_linked', 'exam_papers', p_paper_id, jsonb_build_object(
    'passageId', v_passage, 'kind', v_kind, 'bodySha256', v_sha, 'questions', v_before
  ));

  return jsonb_build_object('passageId', v_passage, 'linked', v_linked);
end;
$$;

revoke all on function public.admin_link_exam_paper_passage(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.admin_link_exam_paper_passage(uuid, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Trigger-only function from 174 is not an API entry point
-- ---------------------------------------------------------------------------
revoke all on function public.exam_paper_questions_passage_same_paper() from public, anon, authenticated;
