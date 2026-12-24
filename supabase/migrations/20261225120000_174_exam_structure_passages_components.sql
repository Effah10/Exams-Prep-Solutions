-- Configurable examination structure, shared passages, component imports and safe theory repairs.
--
-- Additive only:
--   * exam_papers.candidate_category, exam_version and structure (all nullable; existing
--     papers keep their behaviour)
--   * paper identity, duplicate guard and Full exam pairing also respect candidate category
--     and examination version
--   * exam_paper_passages stores a shared passage once; exam_paper_questions.passage_id links it
--   * attempts freeze the paper structure and the passages they show (attempt_passages)
--   * import_batches.exam_component records which component an upload belongs to
--   * staff RPCs: profile, selection derived from structure, passage linking, component
--     publication and a deterministic theory stem repair with audit history
--   * component-only publications never enter official rankings

-- ---------------------------------------------------------------------------
-- 1. Paper identity extras and structure
-- ---------------------------------------------------------------------------
alter table public.exam_papers
  add column if not exists candidate_category text,
  add column if not exists exam_version text,
  add column if not exists structure jsonb;

alter table public.exam_papers drop constraint if exists exam_papers_candidate_category_check;
alter table public.exam_papers
  add constraint exam_papers_candidate_category_check
  check (candidate_category is null or candidate_category in ('school', 'private'));

alter table public.exam_papers drop constraint if exists exam_papers_exam_version_check;
alter table public.exam_papers
  add constraint exam_papers_exam_version_check
  check (exam_version is null or exam_version ~ '^[A-Za-z0-9][A-Za-z0-9 ._/()-]{0,39}$');

alter table public.exam_papers drop constraint if exists exam_papers_structure_object_check;
alter table public.exam_papers
  add constraint exam_papers_structure_object_check
  check (structure is null or jsonb_typeof(structure) = 'object');

comment on column public.exam_papers.candidate_category is
  'school or private candidates. Null when not recorded. Papers for different categories are never combined.';
comment on column public.exam_papers.exam_version is
  'Optional examination version or variant (for example Alternative A). Papers with different versions are never combined.';
comment on column public.exam_papers.structure is
  'Configurable hierarchy: parts, sections, question ranges, selection rules, marks, timing, instructions and component publication scope (version 1).';

-- Identity: a school and a private paper (or two versions) of the same sitting may coexist.
drop index if exists public.exam_papers_identity_idx;
create unique index exam_papers_identity_idx on public.exam_papers (
  subject_id,
  lower(coalesce(trim(exam_body), '')),
  lower(coalesce(trim(examination), '')),
  coalesce(year::integer, 0),
  coalesce(session, ''),
  coalesce(country_code, ''),
  lower(coalesce(trim(paper_number), '')),
  coalesce(candidate_category, ''),
  lower(coalesce(trim(exam_version), ''))
)
where exam_body is not null
  and examination is not null
  and year is not null
  and country_code is not null
  and paper_number is not null;

create or replace function public.exam_papers_reject_duplicate_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.subject_id is not distinct from old.subject_id
     and new.paper_type is not distinct from old.paper_type
     and new.year is not distinct from old.year
     and new.paper_number is not distinct from old.paper_number
     and new.exam_body is not distinct from old.exam_body
     and new.examination is not distinct from old.examination
     and new.session is not distinct from old.session
     and new.country_code is not distinct from old.country_code
     and new.candidate_category is not distinct from old.candidate_category
     and new.exam_version is not distinct from old.exam_version then
    return new;
  end if;

  if new.year is null or nullif(trim(new.paper_number), '') is null then
    return new;
  end if;

  if exists (
    select 1
    from public.exam_papers other
    where other.id is distinct from new.id
      and other.subject_id = new.subject_id
      and other.paper_type = new.paper_type
      and other.year = new.year
      and lower(trim(other.paper_number)) = lower(trim(new.paper_number))
      and lower(coalesce(trim(other.exam_body), '')) = lower(coalesce(trim(new.exam_body), ''))
      and lower(coalesce(trim(other.examination), '')) = lower(coalesce(trim(new.examination), ''))
      and coalesce(other.session, '') = coalesce(new.session, '')
      and coalesce(other.country_code, '') = coalesce(new.country_code, '')
      and coalesce(other.candidate_category, '') = coalesce(new.candidate_category, '')
      and lower(coalesce(trim(other.exam_version), '')) = lower(coalesce(trim(new.exam_version), ''))
  ) then
    raise exception 'PAPER_IDENTITY_DUPLICATE' using errcode = '23505';
  end if;

  return new;
end;
$$;

-- Structure validation (mirrors src/lib/content/exam-structure.ts).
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
  v_component text;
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
  if coalesce(p_structure ->> 'profile', '') !~ '^[a-z0-9_]{1,60}$' then
    v_issues := array_append(v_issues, 'structure_profile_invalid');
  end if;
  if char_length(coalesce(p_structure ->> 'label', '')) > 120
     or char_length(coalesce(p_structure ->> 'instructions', '')) > 4000 then
    v_issues := array_append(v_issues, 'structure_text_too_long');
  end if;
  if p_structure ? 'totalQuestions'
     and (jsonb_typeof(p_structure -> 'totalQuestions') <> 'number'
       or (p_structure ->> 'totalQuestions')::numeric not between 1 and 500) then
    v_issues := array_append(v_issues, 'structure_total_invalid');
  end if;
  if jsonb_typeof(p_structure -> 'parts') is distinct from 'array'
     or jsonb_array_length(p_structure -> 'parts') not between 1 and 10 then
    return array_append(v_issues, 'structure_parts_invalid');
  end if;

  for v_part in select value from jsonb_array_elements(p_structure -> 'parts') loop
    if jsonb_typeof(v_part) <> 'object'
       or coalesce(v_part ->> 'key', '') !~ '^[A-Za-z0-9_-]{1,20}$'
       or char_length(coalesce(v_part ->> 'label', '')) not between 1 and 80
       or char_length(coalesce(v_part ->> 'title', '')) > 160
       or char_length(coalesce(v_part ->> 'instructions', '')) > 4000 then
      v_issues := array_append(v_issues, 'structure_part_invalid');
      continue;
    end if;
    if ('part:' || (v_part ->> 'key')) = any (v_keys) then
      v_issues := array_append(v_issues, 'structure_key_duplicate');
    end if;
    v_keys := array_append(v_keys, 'part:' || (v_part ->> 'key'));
    v_component := nullif(v_part ->> 'component', '');
    if v_component is not null then
      if v_component !~ '^[a-z0-9_]{1,40}$' or v_component = any (v_components) then
        v_issues := array_append(v_issues, 'structure_component_invalid');
      end if;
      v_components := array_append(v_components, v_component);
    end if;
    if jsonb_typeof(v_part -> 'sections') is distinct from 'array'
       or jsonb_array_length(v_part -> 'sections') not between 1 and 20 then
      v_issues := array_append(v_issues, 'structure_sections_invalid');
      continue;
    end if;
    for v_section in select value from jsonb_array_elements(v_part -> 'sections') loop
      if jsonb_typeof(v_section) <> 'object'
         or coalesce(v_section ->> 'key', '') !~ '^[A-Za-z0-9_-]{1,20}$'
         or char_length(coalesce(v_section ->> 'label', '')) not between 1 and 80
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
      v_from := floor((v_section ->> 'from')::numeric)::integer;
      v_to := floor((v_section ->> 'to')::numeric)::integer;
      if v_from < 1 or v_to > 500 or v_to < v_from then
        v_issues := array_append(v_issues, 'structure_range_invalid');
        continue;
      end if;
      v_range := int4range(v_from, v_to, '[]');
      if exists (select 1 from unnest(v_ranges) r where r && v_range) then
        v_issues := array_append(v_issues, 'structure_range_overlap');
      end if;
      v_ranges := array_append(v_ranges, v_range);
      v_kind := coalesce(v_section ->> 'kind', 'objective');
      if v_kind not in ('objective', 'theory', 'essay', 'comprehension', 'summary') then
        v_issues := array_append(v_issues, 'structure_kind_invalid');
      end if;
      v_mode := coalesce(v_section -> 'rule' ->> 'mode', 'all');
      if v_mode not in ('all', 'choose') then
        v_issues := array_append(v_issues, 'structure_rule_invalid');
      elsif v_mode = 'choose' then
        v_pick := case
          when jsonb_typeof(v_section -> 'rule' -> 'pick') = 'number'
            then floor((v_section -> 'rule' ->> 'pick')::numeric)::integer
        end;
        if v_pick is null or v_pick < 1 or v_pick > (v_to - v_from + 1) then
          v_issues := array_append(v_issues, 'structure_rule_invalid');
        end if;
      end if;
      if v_section ? 'marks'
         and (jsonb_typeof(v_section -> 'marks') <> 'number'
           or (v_section ->> 'marks')::numeric < 0 or (v_section ->> 'marks')::numeric > 1000) then
        v_issues := array_append(v_issues, 'structure_marks_invalid');
      end if;
      if v_section ? 'questionMarks'
         and (jsonb_typeof(v_section -> 'questionMarks') <> 'number'
           or (v_section ->> 'questionMarks')::numeric < 0 or (v_section ->> 'questionMarks')::numeric > 1000) then
        v_issues := array_append(v_issues, 'structure_marks_invalid');
      end if;
      if v_section ? 'durationMinutes'
         and (jsonb_typeof(v_section -> 'durationMinutes') <> 'number'
           or (v_section ->> 'durationMinutes')::numeric not between 1 and 1440) then
        v_issues := array_append(v_issues, 'structure_duration_invalid');
      end if;
      v_component := nullif(v_section ->> 'component', '');
      if v_component is not null then
        if v_component !~ '^[a-z0-9_]{1,40}$' or v_component = any (v_components) then
          v_issues := array_append(v_issues, 'structure_component_invalid');
        end if;
        v_components := array_append(v_components, v_component);
      end if;
    end loop;
  end loop;

  if p_structure ? 'publication' then
    if jsonb_typeof(p_structure -> 'publication') <> 'object'
       or coalesce(p_structure -> 'publication' ->> 'scope', '') not in ('complete', 'component') then
      v_issues := array_append(v_issues, 'structure_publication_invalid');
    elsif p_structure -> 'publication' ->> 'scope' = 'component' and (
      jsonb_typeof(p_structure -> 'publication' -> 'components') is distinct from 'array'
      or jsonb_array_length(p_structure -> 'publication' -> 'components') = 0
      or exists (
        select 1 from jsonb_array_elements_text(p_structure -> 'publication' -> 'components') c
        where c.value <> all (v_components)
      )
    ) then
      v_issues := array_append(v_issues, 'structure_publication_invalid');
    end if;
  end if;

  return (select coalesce(array_agg(distinct i order by i), '{}') from unnest(v_issues) i);
end;
$$;

revoke all on function public.exam_structure_issues(jsonb) from public, anon;
grant execute on function public.exam_structure_issues(jsonb) to authenticated;

create or replace function public.exam_structure_is_component_only(p_structure jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_structure -> 'publication' ->> 'scope', '') = 'component';
$$;

revoke all on function public.exam_structure_is_component_only(jsonb) from public, anon;
grant execute on function public.exam_structure_is_component_only(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Shared passages (stored once per paper)
-- ---------------------------------------------------------------------------
create table if not exists public.exam_paper_passages (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.exam_papers (id) on delete cascade,
  kind text not null default 'passage'
    check (kind in ('passage', 'poem', 'extract', 'instructions')),
  title text check (title is null or char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 20000),
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (paper_id, body_sha256)
);

create index if not exists exam_paper_passages_paper_idx on public.exam_paper_passages (paper_id);

alter table public.exam_paper_passages enable row level security;
revoke all on public.exam_paper_passages from anon, authenticated;
grant select on public.exam_paper_passages to authenticated;
drop policy if exists exam_paper_passages_admin_select on public.exam_paper_passages;
create policy exam_paper_passages_admin_select on public.exam_paper_passages
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));

alter table public.exam_paper_questions
  add column if not exists passage_id uuid references public.exam_paper_passages (id) on delete set null;
create index if not exists exam_paper_questions_passage_idx
  on public.exam_paper_questions (passage_id) where passage_id is not null;

create or replace function public.exam_paper_questions_passage_same_paper()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.passage_id is not null and not exists (
    select 1 from public.exam_paper_passages pp
    where pp.id = new.passage_id and pp.paper_id = new.paper_id
  ) then
    raise exception 'PASSAGE_PAPER_MISMATCH' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists exam_paper_questions_passage_same_paper_trg on public.exam_paper_questions;
create trigger exam_paper_questions_passage_same_paper_trg
  before insert or update of passage_id, paper_id on public.exam_paper_questions
  for each row execute function public.exam_paper_questions_passage_same_paper();

-- Attempts keep the passages they showed, so later edits never change history.
create table if not exists public.attempt_passages (
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  passage_id uuid not null,
  kind text not null,
  title text,
  body text not null,
  created_at timestamptz not null default now(),
  primary key (attempt_id, passage_id)
);

alter table public.attempt_passages enable row level security;
revoke all on public.attempt_passages from anon, authenticated;

create or replace function public.attempt_questions_attach_passage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_passage public.exam_paper_passages%rowtype;
begin
  select * into v_attempt from public.exam_attempts where id = new.attempt_id;
  if not found then
    return new;
  end if;

  select pp.* into v_passage
  from public.exam_paper_questions epq
  join public.exam_paper_passages pp on pp.id = epq.passage_id
  join public.exam_papers p on p.id = epq.paper_id
  where epq.question_id = new.question_id
    and (
      epq.paper_id in (v_attempt.exam_paper_id, v_attempt.follow_on_paper_id)
      or (v_attempt.exam_paper_id is null and p.status = 'published')
    )
  order by (epq.paper_id = v_attempt.exam_paper_id) desc nulls last, epq.paper_id
  limit 1;

  if not found then
    return new;
  end if;

  if new.question_snapshot is not null then
    new.question_snapshot := new.question_snapshot || jsonb_build_object('passageId', v_passage.id);
  end if;
  insert into public.attempt_passages (attempt_id, passage_id, kind, title, body)
  values (new.attempt_id, v_passage.id, v_passage.kind, v_passage.title, v_passage.body)
  on conflict (attempt_id, passage_id) do nothing;
  return new;
end;
$$;

revoke all on function public.attempt_questions_attach_passage() from public, anon, authenticated;

drop trigger if exists attempt_questions_attach_passage_trg on public.attempt_questions;
create trigger attempt_questions_attach_passage_trg
  before insert on public.attempt_questions
  for each row execute function public.attempt_questions_attach_passage();

-- Frozen layout of one attempt for its owner: structure snapshots, passages and which attempt
-- question belongs to which passage and paper. Contains no answers, keys or marking schemes.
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
          'followOn', v_attempt.follow_on_paper_id is not null and exists (
            select 1 from public.exam_paper_questions epq
            where epq.paper_id = v_attempt.follow_on_paper_id and epq.question_id = aq.question_id)
          and not exists (
            select 1 from public.exam_paper_questions epq
            where epq.paper_id = v_attempt.exam_paper_id and epq.question_id = aq.question_id))
        order by aq.display_order)
      from public.attempt_questions aq
      where aq.attempt_id = p_attempt_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_attempt_layout(uuid) from public, anon;
grant execute on function public.student_attempt_layout(uuid) to authenticated;

-- Attempts freeze the structure the paper had when they started.
create or replace function public.exam_attempts_freeze_structure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_structure jsonb;
  v_follow jsonb;
begin
  if new.exam_paper_id is null or new.paper_snapshot is null then
    return new;
  end if;
  select structure into v_structure from public.exam_papers where id = new.exam_paper_id;
  if new.follow_on_paper_id is not null then
    select structure into v_follow from public.exam_papers where id = new.follow_on_paper_id;
  end if;
  if v_structure is not null then
    new.paper_snapshot := new.paper_snapshot || jsonb_build_object('structure', v_structure);
  end if;
  if v_follow is not null then
    new.paper_snapshot := new.paper_snapshot || jsonb_build_object('followOnStructure', v_follow);
  end if;
  return new;
end;
$$;

revoke all on function public.exam_attempts_freeze_structure() from public, anon, authenticated;

drop trigger if exists exam_attempts_freeze_structure_trg on public.exam_attempts;
create trigger exam_attempts_freeze_structure_trg
  before insert on public.exam_attempts
  for each row execute function public.exam_attempts_freeze_structure();

-- ---------------------------------------------------------------------------
-- 3. Component imports
-- ---------------------------------------------------------------------------
alter table public.import_batches add column if not exists exam_component text;
alter table public.import_batches drop constraint if exists import_batches_exam_component_check;
alter table public.import_batches
  add constraint import_batches_exam_component_check
  check (exam_component is null or exam_component ~ '^[a-z0-9_]{1,40}$');
grant select (exam_component), insert (exam_component), update (exam_component)
  on public.import_batches to authenticated;

create index if not exists import_batches_paper_component_idx
  on public.import_batches (exam_paper_id, exam_component)
  where exam_component is not null;

-- ---------------------------------------------------------------------------
-- 4. Staff RPCs
-- ---------------------------------------------------------------------------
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
  if v_structure is not null then
    v_structure := v_structure - 'publication';
    if v_paper.structure ? 'publication' then
      v_structure := v_structure || jsonb_build_object('publication', v_paper.structure -> 'publication');
    end if;
  end if;
  v_issues := public.exam_structure_issues(v_structure);
  if cardinality(v_issues) > 0 then
    raise exception 'EXAM_STRUCTURE_INVALID' using errcode = '22023', detail = array_to_string(v_issues, ',');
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

-- Derives the theory selection rule from the structure (compulsory sections + at most one
-- optional "choose N" section), using the existing selection columns the attempt engine reads.
create or replace function public.admin_apply_exam_structure_selection(p_paper_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_section jsonb;
  v_optional jsonb := '[]'::jsonb;
  v_required uuid[];
  v_optional_ids uuid[];
  v_all uuid[];
  v_pick integer;
  v_rule text;
  v_config jsonb;
  v_issues text[];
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
  if v_paper.paper_type is distinct from 'theory' then
    raise exception 'STRUCTURE_SELECTION_THEORY_ONLY' using errcode = '22023';
  end if;
  if v_paper.structure is null then
    raise exception 'EXAM_STRUCTURE_MISSING' using errcode = '22023';
  end if;

  for v_section in
    select s.value
    from jsonb_array_elements(v_paper.structure -> 'parts') p,
         jsonb_array_elements(p.value -> 'sections') s
  loop
    if coalesce(v_section -> 'rule' ->> 'mode', 'all') = 'choose' then
      v_optional := v_optional || jsonb_build_array(v_section);
    end if;
  end loop;
  if jsonb_array_length(v_optional) > 1 then
    raise exception 'STRUCTURE_SELECTION_UNSUPPORTED' using errcode = '22023',
      detail = 'Only one optional section can be enforced. Use a marking scheme for more.';
  end if;

  select coalesce(array_agg(epq.question_id order by epq.display_order), '{}') into v_all
  from public.exam_paper_questions epq where epq.paper_id = p_paper_id;
  if cardinality(v_all) = 0 then
    raise exception 'STRUCTURE_SELECTION_NO_QUESTIONS' using errcode = '22023';
  end if;

  if jsonb_array_length(v_optional) = 0 then
    v_rule := 'answer_all';
    v_config := '{}'::jsonb;
  else
    v_section := v_optional -> 0;
    v_pick := floor((v_section -> 'rule' ->> 'pick')::numeric)::integer;
    select coalesce(array_agg(epq.question_id order by epq.display_order), '{}') into v_optional_ids
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
      and epq.source_number between (v_section ->> 'from')::integer and (v_section ->> 'to')::integer;
    if cardinality(v_optional_ids) < v_pick then
      raise exception 'STRUCTURE_SELECTION_INCOMPLETE' using errcode = '22023',
        detail = format('Optional section has %s question(s); %s must be chosen.', cardinality(v_optional_ids), v_pick);
    end if;
    select coalesce(array_agg(id), '{}') into v_required
    from unnest(v_all) id where id <> all (v_optional_ids);
    if cardinality(v_required) = 0 then
      v_rule := 'answer_any';
      v_config := jsonb_build_object('count', v_pick);
    else
      v_rule := 'required_plus_any';
      v_config := jsonb_build_object('requiredQuestionIds', to_jsonb(v_required), 'additionalCount', v_pick);
    end if;
  end if;

  update public.exam_papers
  set question_selection_rule = v_rule,
      question_selection_config = v_config,
      updated_by = v_uid,
      updated_at = now()
  where id = p_paper_id;

  -- Printed per-question marks fill gaps only; marks already recorded are never overwritten.
  update public.exam_paper_questions epq
  set marks = (s.value ->> 'questionMarks')::numeric
  from jsonb_array_elements(v_paper.structure -> 'parts') p,
       jsonb_array_elements(p.value -> 'sections') s
  where epq.paper_id = p_paper_id
    and epq.marks is null
    and s.value ? 'questionMarks'
    and epq.source_number between (s.value ->> 'from')::integer and (s.value ->> 'to')::integer;

  v_issues := public.exam_paper_selection_issues(p_paper_id);
  if cardinality(v_issues) > 0 then
    raise exception 'STRUCTURE_SELECTION_INVALID' using errcode = '22023', detail = array_to_string(v_issues, ',');
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'exam_paper_structure_selection_applied', 'exam_papers', p_paper_id, jsonb_build_object(
    'from', jsonb_build_object('rule', v_paper.question_selection_rule, 'config', v_paper.question_selection_config),
    'to', jsonb_build_object('rule', v_rule, 'config', v_config)
  ));

  return jsonb_build_object('rule', v_rule, 'config', v_config);
end;
$$;

revoke all on function public.admin_apply_exam_structure_selection(uuid) from public, anon;
grant execute on function public.admin_apply_exam_structure_selection(uuid) to authenticated;

-- Publishing a standalone component for practice: the expected count follows the questions
-- present and the paper is labelled as a component, never as the complete examination.
create or replace function public.admin_set_exam_paper_publication_scope(
  p_paper_id uuid,
  p_scope text,
  p_components text[] default null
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
  v_scope text := lower(trim(coalesce(p_scope, '')));
  v_components text[];
  v_known text[];
  v_ranges int4range[] := '{}';
  v_section jsonb;
  v_part jsonb;
  v_count integer;
  v_outside integer;
  v_structure jsonb;
  v_expected integer;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_paper.status <> 'draft' then
    raise exception 'PAPER_NOT_DRAFT' using errcode = '55000';
  end if;
  if v_paper.structure is null then
    raise exception 'EXAM_STRUCTURE_MISSING' using errcode = '22023';
  end if;
  if v_scope not in ('complete', 'component') then
    raise exception 'PUBLICATION_SCOPE_INVALID' using errcode = '22023';
  end if;

  select count(*)::integer into v_count from public.exam_paper_questions where paper_id = p_paper_id;

  if v_scope = 'complete' then
    v_structure := v_paper.structure - 'publication';
    v_expected := coalesce(nullif(v_paper.structure ->> 'totalQuestions', '')::integer, v_paper.expected_question_count);
  else
    select coalesce(array_agg(distinct c order by c), '{}') into v_components
    from unnest(coalesce(p_components, '{}'::text[])) c where nullif(trim(c), '') is not null;
    if cardinality(v_components) = 0 then
      raise exception 'PUBLICATION_SCOPE_INVALID' using errcode = '22023';
    end if;
    v_known := '{}';
    for v_part in select value from jsonb_array_elements(v_paper.structure -> 'parts') loop
      for v_section in select value from jsonb_array_elements(v_part -> 'sections') loop
        if coalesce(v_section ->> 'component', v_part ->> 'component') = any (v_components) then
          v_ranges := array_append(v_ranges, int4range((v_section ->> 'from')::integer, (v_section ->> 'to')::integer, '[]'));
        end if;
      end loop;
      if v_part ? 'component' then v_known := array_append(v_known, v_part ->> 'component'); end if;
      select v_known || coalesce(array_agg(s.value ->> 'component'), '{}') into v_known
      from jsonb_array_elements(v_part -> 'sections') s where s.value ? 'component';
    end loop;
    if exists (select 1 from unnest(v_components) c where c <> all (v_known)) or cardinality(v_ranges) = 0 then
      raise exception 'PUBLICATION_SCOPE_INVALID' using errcode = '22023';
    end if;
    select count(*)::integer into v_outside
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
      and (epq.source_number is null
        or not exists (select 1 from unnest(v_ranges) r where r @> epq.source_number));
    if v_outside > 0 or v_count = 0 then
      raise exception 'PUBLICATION_COMPONENT_MISMATCH' using errcode = '22023',
        detail = 'Every question on the paper must belong to the selected components.';
    end if;
    v_structure := v_paper.structure || jsonb_build_object(
      'publication', jsonb_build_object('scope', 'component', 'components', to_jsonb(v_components)));
    v_expected := v_count;
  end if;

  update public.exam_papers
  set structure = v_structure,
      expected_question_count = v_expected,
      updated_by = v_uid,
      updated_at = now()
  where id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'exam_paper_publication_scope_set', 'exam_papers', p_paper_id, jsonb_build_object(
    'scope', v_scope, 'components', to_jsonb(v_components), 'questions', v_count,
    'expectedFrom', v_paper.expected_question_count, 'expectedTo', v_expected
  ));

  return jsonb_build_object('scope', v_scope, 'components', to_jsonb(v_components), 'expectedQuestionCount', v_expected);
end;
$$;

revoke all on function public.admin_set_exam_paper_publication_scope(uuid, text, text[]) from public, anon;
grant execute on function public.admin_set_exam_paper_publication_scope(uuid, text, text[]) to authenticated;

-- Removes an identical shared passage from question text (mirrors stripSharedPassage in TS).
create or replace function public.exam_passage_strip(p_text text, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    btrim(regexp_replace(replace(coalesce(p_text, ''), p_body, ''), E'\\n{3,}', E'\n\n', 'g'), E' \n\t\r'),
    ':$', '.'
  );
$$;

revoke all on function public.exam_passage_strip(text, text) from public, anon;
grant execute on function public.exam_passage_strip(text, text) to authenticated;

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

  select array_agg(distinct (value ->> 'questionId')::uuid order by (value ->> 'questionId')::uuid) into v_ids
  from jsonb_array_elements(p_items);
  if cardinality(v_ids) <> jsonb_array_length(p_items) then
    raise exception 'PASSAGE_ITEMS_INVALID' using errcode = '22023';
  end if;
  perform 1 from public.questions where id = any (v_ids) order by id for update;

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

-- Deterministic theory stem repair: only removes stem paragraphs that duplicate the
-- question's own sub-question prompts. Attempt snapshots and marking data are untouched.
create or replace function public.admin_apply_theory_stem_repair(
  p_question_id uuid,
  p_expected_text text,
  p_new_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_question public.questions%rowtype;
  v_old text[];
  v_new text[];
  v_parts text;
  v_i integer := 1;
  v_para text;
  v_norm text;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_question from public.questions where id = p_question_id for update;
  if not found then
    raise exception 'QUESTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_question.question_type <> 'theory' then
    raise exception 'THEORY_REPAIR_NOT_THEORY' using errcode = '22023';
  end if;
  if v_question.question_text is distinct from p_expected_text then
    raise exception 'THEORY_REPAIR_QUESTION_CHANGED' using errcode = '55000';
  end if;
  if (v_question.status = 'published' or exists (
        select 1 from public.exam_paper_questions epq
        join public.exam_papers p on p.id = epq.paper_id
        where epq.question_id = p_question_id and p.status = 'published'))
     and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select string_agg(regexp_replace(lower(coalesce(source_label, '') || ' ' || prompt), '[^a-z0-9]', '', 'g'), '|')
    into v_parts
  from public.theory_question_parts where question_id = p_question_id;
  if v_parts is null then
    raise exception 'THEORY_REPAIR_NO_PARTS' using errcode = '22023';
  end if;

  select coalesce(array_agg(btrim(x) order by n), '{}') into v_old
  from regexp_split_to_table(coalesce(v_question.question_text, ''), E'\\n\\s*\\n') with ordinality t(x, n)
  where btrim(x) <> '';
  select coalesce(array_agg(btrim(x) order by n), '{}') into v_new
  from regexp_split_to_table(coalesce(p_new_text, ''), E'\\n\\s*\\n') with ordinality t(x, n)
  where btrim(x) <> '';
  if cardinality(v_new) = 0 or cardinality(v_new) >= cardinality(v_old) then
    raise exception 'THEORY_REPAIR_NOT_DETERMINISTIC' using errcode = '22023';
  end if;

  -- The new stem must keep paragraphs in order; every removed paragraph must repeat part text.
  foreach v_para in array v_old loop
    if v_i <= cardinality(v_new) and v_new[v_i] = v_para then
      v_i := v_i + 1;
    else
      v_norm := regexp_replace(lower(v_para), '[^a-z0-9]', '', 'g');
      if char_length(v_norm) < 12 or strpos(v_parts, v_norm) = 0 then
        raise exception 'THEORY_REPAIR_NOT_DETERMINISTIC' using errcode = '22023';
      end if;
    end if;
  end loop;
  if v_i <= cardinality(v_new) then
    raise exception 'THEORY_REPAIR_NOT_DETERMINISTIC' using errcode = '22023';
  end if;

  update public.questions
  set question_text = array_to_string(v_new, E'\n\n'),
      version = version + 1
  where id = p_question_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'theory_stem_repaired', 'questions', p_question_id, jsonb_build_object(
    'versionFrom', v_question.version,
    'versionTo', v_question.version + 1,
    'before', v_question.question_text,
    'after', array_to_string(v_new, E'\n\n')
  ));

  return jsonb_build_object('questionId', p_question_id, 'version', v_question.version + 1);
end;
$$;

revoke all on function public.admin_apply_theory_stem_repair(uuid, text, text) from public, anon;
grant execute on function public.admin_apply_theory_stem_repair(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Full exam pairing also needs the same candidate category and version
-- ---------------------------------------------------------------------------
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
  -- A standalone component is practice material, never half of a complete examination.
  if public.exam_structure_is_component_only(v_obj.structure)
     or public.exam_structure_is_component_only(v_th.structure) then
    return false;
  end if;

  -- 1) Explicit staff pairing wins, but never across recorded sessions, categories or versions.
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
      and p.theory_paper_id = p_theory_paper_id
  ) then
    return v_obj.session is not distinct from v_th.session
      and v_obj.candidate_category is not distinct from v_th.candidate_category
      and lower(coalesce(trim(v_obj.exam_version), '')) = lower(coalesce(trim(v_th.exam_version), ''));
  end if;

  -- 2) Reject conflicting staff pairings (either side already staff-paired elsewhere).
  if exists (
    select 1 from public.exam_paper_full_exam_pairs p
    where p.objective_paper_id = p_objective_paper_id
       or p.theory_paper_id = p_theory_paper_id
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

-- ---------------------------------------------------------------------------
-- 6. Rankings: component-only publications are practice, never official standings
-- ---------------------------------------------------------------------------
create or replace function public.ranking_freeze_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
  v_rankable boolean;
  v_has_objective boolean;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  select exists (
    select 1 from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id
      and coalesce(aq.question_snapshot ->> 'questionType', 'objective') = 'objective'
  ) into v_has_objective;

  v_rankable := v_attempt.learning_mode = 'past_paper' and (
    (
      coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
      and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
    )
    or (
      v_attempt.section_mode = 'sectioned'
      and v_has_objective
    )
  );

  if v_rankable and (
    coalesce(v_attempt.practice_setup ->> 'scope', '') <> ''
    or exists (
      select 1 from public.exam_papers p
      where p.id in (v_attempt.exam_paper_id, v_attempt.follow_on_paper_id)
        and (public.exam_paper_is_practice_material(p.source_classification)
          or public.exam_structure_is_component_only(p.structure))
    )
  ) then
    v_rankable := false;
  end if;

  if not v_rankable then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null or v_attempt.started_at < v_launch then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  begin
    perform public.ranking_set_lock_timeout();
    select * into v_part
    from public.student_ranking_participation
    where student_id = v_attempt.student_id
    for share;
  exception
    when lock_not_available then
      raise exception 'RANKING_BUSY' using errcode = 'P0001';
  end;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if not found
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or v_problem is not null
     or v_hash is null
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  update public.exam_attempts
  set ranking_opt_in = true,
      ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
      ranking_conditions_hash = v_hash
  where id = p_attempt_id;
end;
$$;

revoke all on function public.ranking_freeze_attempt(uuid) from public, anon, authenticated;

create or replace function public.ranking_paper_allowed(p_paper public.exam_papers, p_subject public.subjects)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_paper.status = 'published'
      and p_paper.paper_type in ('objective', 'theory')
      and p_subject.is_active
      and not public.exam_paper_is_practice_material(p_paper.source_classification)
      and not public.exam_structure_is_component_only(p_paper.structure))
    or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = p_paper.id);
$$;

revoke all on function public.ranking_paper_allowed(public.exam_papers, public.subjects) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Student catalogue: candidate category, version and structure summary
-- ---------------------------------------------------------------------------
create or replace function public.exam_structure_summary(p_structure jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_structure is null then null else jsonb_strip_nulls(jsonb_build_object(
    'profile', p_structure ->> 'profile',
    'label', p_structure ->> 'label',
    'totalQuestions', p_structure -> 'totalQuestions',
    'publication', p_structure -> 'publication',
    'parts', (
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'key', p.value ->> 'key',
        'label', p.value ->> 'label',
        'title', p.value ->> 'title',
        'component', p.value ->> 'component',
        'sections', (
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'key', s.value ->> 'key',
            'label', s.value ->> 'label',
            'title', s.value ->> 'title',
            'component', s.value ->> 'component',
            'kind', s.value ->> 'kind',
            'from', s.value -> 'from',
            'to', s.value -> 'to',
            'rule', s.value -> 'rule'
          )) order by s.ordinality)
          from jsonb_array_elements(p.value -> 'sections') with ordinality s
        )
      )) order by p.ordinality)
      from jsonb_array_elements(p_structure -> 'parts') with ordinality p
    )
  )) end;
$$;

revoke all on function public.exam_structure_summary(jsonb) from public, anon;
grant execute on function public.exam_structure_summary(jsonb) to authenticated;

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
   and obj.paper_type = 'objective'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
   and th.paper_type = 'theory'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where obj.session is not distinct from th.session
    and obj.candidate_category is not distinct from th.candidate_category
    and lower(coalesce(trim(obj.exam_version), '')) = lower(coalesce(trim(th.exam_version), ''))
    and not public.exam_structure_is_component_only(obj.structure)
    and not public.exam_structure_is_component_only(th.structure);

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Audit: also report theory questions that refer to a passage that is not attached
-- ---------------------------------------------------------------------------
create or replace function public.admin_theory_structure_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '20s'
as $$
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  return coalesce((
    with parts as (
      select
        tp.id,
        tp.question_id,
        tp.parent_part_id,
        tp.stable_key,
        tp.source_label,
        tp.prompt,
        regexp_replace(lower(coalesce(tp.source_label, '')), '[^a-z0-9]', '', 'g') as label_key,
        regexp_replace(lower(tp.prompt), '[^a-z0-9]', '', 'g') as prompt_key,
        lower(regexp_replace(trim(tp.prompt), '\s+', ' ', 'g')) as prompt_text,
        not exists (select 1 from public.theory_question_parts c where c.parent_part_id = tp.id) as is_leaf
      from public.theory_question_parts tp
    ),
    questions as (
      select distinct on (q.id)
        q.id,
        q.question_text,
        lower(regexp_replace(trim(q.question_text), '\s+', ' ', 'g')) as stem_text,
        epq.source_number,
        epq.passage_id,
        p.id as paper_id,
        p.title as paper_title,
        p.year,
        p.status::text as paper_status,
        s.name as subject
      from public.questions q
      join public.exam_paper_questions epq on epq.question_id = q.id
      join public.exam_papers p on p.id = epq.paper_id and p.status in ('draft', 'published')
      join public.subjects s on s.id = p.subject_id
      where q.question_type = 'theory'
      order by q.id, (p.status = 'published') desc, p.updated_at desc
    ),
    issues as (
      select pt.question_id, 'label_only_part'::text as code, pt.stable_key as part_key
      from parts pt
      where pt.is_leaf and pt.label_key <> '' and pt.prompt_key = pt.label_key
      union all
      select pt.question_id, 'stem_repeats_part', pt.stable_key
      from parts pt
      join questions q on q.id = pt.question_id
      where char_length(pt.prompt_text) >= 20
        and pt.prompt_key <> pt.label_key
        and strpos(q.stem_text, pt.prompt_text) > 0
      union all
      select d.question_id, 'repeated_sibling_label', min(d.stable_key)
      from parts d
      where d.label_key <> ''
      group by d.question_id, d.parent_part_id, d.label_key
      having count(*) > 1
      union all
      select q.id, 'flat_structure_with_markers', null
      from questions q
      where not exists (select 1 from public.theory_question_parts tp where tp.question_id = q.id)
        and q.question_text ~ '\(a\)'
        and q.question_text ~ '\(b\)'
      union all
      select q.id, 'stem_image_with_parts', null
      from questions q
      where q.question_text like '%eps-asset:%'
        and exists (select 1 from public.theory_question_parts tp where tp.question_id = q.id)
      union all
      select pt.question_id, 'missing_answer_mapping', pt.stable_key
      from parts pt
      where pt.is_leaf
        and exists (
          select 1 from public.theory_marking_points mp
          where mp.question_id = pt.question_id and mp.part_id is not null
        )
        and not exists (select 1 from public.theory_marking_points mp where mp.part_id = pt.id)
        and not exists (select 1 from public.theory_suggested_solutions ss where ss.part_id = pt.id)
      union all
      select q.id, 'missing_shared_passage', null
      from questions q
      where q.passage_id is null
        and char_length(q.question_text) < 400
        and q.stem_text ~ '(read|study) (the|this) (following )?(passage|extract|poem)'
    )
    select jsonb_agg(report order by report->>'subject', (report->>'year') desc nulls last, report->>'questionId')
    from (
      select jsonb_build_object(
        'questionId', q.id,
        'paperId', q.paper_id,
        'paperTitle', q.paper_title,
        'paperStatus', q.paper_status,
        'subject', q.subject,
        'year', q.year,
        'sourceNumber', q.source_number,
        'issues', jsonb_agg(jsonb_strip_nulls(jsonb_build_object('code', i.code, 'partKey', i.part_key))
          order by i.code, i.part_key)
      ) as report
      from issues i
      join questions q on q.id = i.question_id
      group by q.id, q.paper_id, q.paper_title, q.paper_status, q.subject, q.year, q.source_number
    ) grouped
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_theory_structure_audit() from public, anon;
grant execute on function public.admin_theory_structure_audit() to authenticated;

-- ---------------------------------------------------------------------------
-- 9. New papers may record candidate category and version when they are created
-- ---------------------------------------------------------------------------
-- Same behaviour as migration 139 when the payload has neither key. Updates leave both
-- columns alone; admin_set_exam_paper_profile owns them after creation.
create or replace function public.admin_save_exam_paper(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
  v_subject uuid := nullif(payload ->> 'subject_id', '')::uuid;
  v_before public.exam_papers%rowtype;
  v_saved uuid;
  v_action text;
  v_rule text := nullif(trim(payload ->> 'question_selection_rule'), '');
  v_config jsonb := case
    when not (payload ? 'question_selection_config') then null
    when jsonb_typeof(payload -> 'question_selection_config') = 'object' then payload -> 'question_selection_config'
    else null
  end;
  v_stored_config jsonb := case
    when v_rule is null or v_rule = 'answer_all' then null
    else v_config
  end;
  v_section_a integer := nullif(payload ->> 'section_a_duration_minutes', '')::integer;
  v_section_b integer := nullif(payload ->> 'section_b_duration_minutes', '')::integer;
  v_duration integer := nullif(payload ->> 'duration_minutes', '')::integer;
  v_paper_type text := nullif(payload ->> 'paper_type', '');
  v_category text := nullif(trim(coalesce(payload ->> 'candidate_category', '')), '');
  v_version text := nullif(trim(coalesce(payload ->> 'exam_version', '')), '');
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_subject is null or not exists (select 1 from public.subjects where id = v_subject) then
    raise exception 'SUBJECT_REQUIRED' using errcode = '22023';
  end if;
  if payload ? 'question_selection_rule' and v_rule is not null
     and v_rule not in ('answer_all', 'answer_any', 'required_plus_any') then
    raise exception 'THEORY_SELECTION_RULE_UNSUPPORTED' using errcode = '22023';
  end if;
  if payload ? 'question_selection_rule' and v_rule in ('answer_any', 'required_plus_any') and v_stored_config is null then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;
  if v_category is not null and v_category not in ('school', 'private') then
    raise exception 'PAPER_CANDIDATE_CATEGORY_INVALID' using errcode = '22023';
  end if;
  if v_version is not null and v_version !~ '^[A-Za-z0-9][A-Za-z0-9 ._/()-]{0,39}$' then
    raise exception 'PAPER_EXAM_VERSION_INVALID' using errcode = '22023';
  end if;

  if v_paper_type = 'mixed' and (v_section_a is not null or v_section_b is not null) then
    if v_section_a is null or v_section_b is null or v_duration is null
       or v_section_a + v_section_b is distinct from v_duration then
      raise exception 'SECTION_DURATION_INVALID' using errcode = '22023';
    end if;
  end if;
  if v_paper_type is distinct from 'mixed' then
    v_section_a := null;
    v_section_b := null;
  end if;

  if v_id is null then
    insert into public.exam_papers (
      subject_id, title, exam_body, examination, year, paper_number, paper_type, session,
      country_code, duration_minutes, section_a_duration_minutes, section_b_duration_minutes,
      instructions, expected_question_count, question_selection_rule, question_selection_config,
      candidate_category, exam_version,
      created_by, updated_by
    ) values (
      v_subject,
      nullif(trim(payload ->> 'title'), ''),
      nullif(upper(trim(payload ->> 'exam_body')), ''),
      nullif(trim(payload ->> 'examination'), ''),
      nullif(payload ->> 'year', '')::smallint,
      nullif(trim(payload ->> 'paper_number'), ''),
      nullif(payload ->> 'paper_type', '')::public.exam_paper_type,
      nullif(payload ->> 'session', ''),
      nullif(upper(trim(payload ->> 'country_code')), ''),
      v_duration,
      v_section_a,
      v_section_b,
      nullif(trim(payload ->> 'instructions'), ''),
      nullif(payload ->> 'expected_question_count', '')::integer,
      case when payload ? 'question_selection_rule' then v_rule else null end,
      case when payload ? 'question_selection_rule' then v_stored_config else null end,
      v_category,
      v_version,
      v_uid, v_uid
    ) returning id into v_saved;
    v_action := 'create_exam_paper';
  else
    select * into v_before from public.exam_papers where id = v_id for update;
    if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_before.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
    if v_before.status = 'published' and not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;

    update public.exam_papers set
      subject_id = v_subject,
      title = case when payload ? 'title' then nullif(trim(payload ->> 'title'), '') else title end,
      exam_body = nullif(upper(trim(payload ->> 'exam_body')), ''),
      examination = nullif(trim(payload ->> 'examination'), ''),
      year = nullif(payload ->> 'year', '')::smallint,
      paper_number = nullif(trim(payload ->> 'paper_number'), ''),
      paper_type = nullif(payload ->> 'paper_type', '')::public.exam_paper_type,
      session = nullif(payload ->> 'session', ''),
      country_code = nullif(upper(trim(payload ->> 'country_code')), ''),
      duration_minutes = v_duration,
      section_a_duration_minutes = case
        when payload ? 'section_a_duration_minutes' or payload ? 'paper_type' then v_section_a
        else section_a_duration_minutes
      end,
      section_b_duration_minutes = case
        when payload ? 'section_b_duration_minutes' or payload ? 'paper_type' then v_section_b
        else section_b_duration_minutes
      end,
      instructions = nullif(trim(payload ->> 'instructions'), ''),
      expected_question_count = case
        when payload ? 'expected_question_count' then nullif(payload ->> 'expected_question_count', '')::integer
        else expected_question_count
      end,
      question_selection_rule = case
        when payload ? 'question_selection_rule' then v_rule
        else question_selection_rule
      end,
      question_selection_config = case
        when payload ? 'question_selection_rule' then v_stored_config
        else question_selection_config
      end,
      updated_by = v_uid
    where id = v_id returning id into v_saved;
    v_action := 'update_exam_paper';
  end if;

  if payload ? 'question_selection_rule' and v_rule is not null
     and cardinality(public.exam_paper_selection_issues(v_saved)) > 0 then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', v_saved, jsonb_strip_nulls(jsonb_build_object(
    'subjectId', v_subject,
    'candidateCategory', case when v_id is null then v_category end,
    'examVersion', case when v_id is null then v_version end
  )));
  return v_saved;
exception
  when unique_violation then
    raise exception 'PAPER_DUPLICATE' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_exam_paper(jsonb) from public, anon;
grant execute on function public.admin_save_exam_paper(jsonb) to authenticated;
