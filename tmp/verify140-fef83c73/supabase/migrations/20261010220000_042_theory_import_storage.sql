-- 042: Theory import storage. Requires 041. Does not modify applied migrations.
-- Additive only. Objective import RPCs are not replaced. Item triggers refuse theory updates and deletes
-- unless a theory RPC opened the write. Suggested answers are never labelled as original extraction
-- unless they came from the extracted tree. Approvals are revision records, not client booleans.
-- A suggested answer is source material. It is not a model solution and not a marking rubric.
-- Duration, part marks, paper marks and question-selection rules stay null unless a later
-- explicit value is supplied. This migration never invents them.

alter table public.exam_papers
  add column question_selection_rule text
  check (
    question_selection_rule is null
    or char_length(trim(question_selection_rule)) between 1 and 500
  );

comment on column public.exam_papers.question_selection_rule is
  'NULL means the rule is unknown. Imports must not infer or fill it.';

-- ---------------------------------------------------------------------------
-- Batch sections. One batch may link an objective paper and a theory paper.
-- ---------------------------------------------------------------------------

create table public.import_batch_sections (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches (id) on delete cascade,
  kind text not null check (kind in ('objective', 'theory')),
  ordinal integer not null check (ordinal > 0),
  source_label text check (source_label is null or char_length(trim(source_label)) between 1 and 40),
  source_title text check (source_title is null or char_length(trim(source_title)) between 1 and 180),
  detected jsonb not null default '{}'::jsonb,
  exam_paper_id uuid references public.exam_papers (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, ordinal)
);

create index import_batch_sections_batch_idx on public.import_batch_sections (batch_id, ordinal);
create index import_batch_sections_paper_idx
  on public.import_batch_sections (exam_paper_id)
  where exam_paper_id is not null;

comment on table public.import_batch_sections is
  'Detected paper sections in source order. Objective and theory papers are linked independently.';
comment on column public.import_batch_sections.detected is
  'Immutable detection record. Unknown duration, marks and selection rules stay JSON null.';

create trigger import_batch_sections_set_updated_at
  before update on public.import_batch_sections
  for each row execute function public.set_updated_at();

alter table public.import_batch_items
  add column section_id uuid references public.import_batch_sections (id) on delete cascade,
  add column item_kind text check (item_kind is null or item_kind in ('objective', 'theory'));

alter table public.import_batch_items
  add constraint import_batch_items_theory_section
  check (item_kind is distinct from 'theory' or section_id is not null);

create index import_batch_items_section_idx
  on public.import_batch_items (section_id, sequence)
  where section_id is not null;

create or replace function public.import_batch_items_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.extracted is distinct from old.extracted then
    raise exception 'IMPORT_EXTRACT_IMMUTABLE' using errcode = '42501';
  end if;

  -- Legacy objective RPCs set only eps.import_item_internal. Theory rows stay on the theory RPCs.
  if (old.item_kind = 'theory' or new.item_kind = 'theory')
     and current_setting('eps.theory_import_internal', true) is distinct from '1' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;

  if current_setting('eps.import_item_internal', true) = '1'
     or current_setting('eps.theory_import_internal', true) = '1' then
    return new;
  end if;

  raise exception 'IMPORT_ITEM_UPDATE_FORBIDDEN' using errcode = '42501';
end;
$$;

create or replace function public.import_batch_items_before_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.item_kind = 'theory'
     and current_setting('eps.theory_import_internal', true) is distinct from '1' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;

  if current_setting('eps.import_item_internal', true) = '1'
     or current_setting('eps.theory_import_internal', true) = '1' then
    return old;
  end if;

  raise exception 'IMPORT_ITEM_DELETE_FORBIDDEN' using errcode = '42501';
end;
$$;

create or replace function public.import_batch_sections_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.batch_id is distinct from old.batch_id
       or new.kind is distinct from old.kind
       or new.ordinal is distinct from old.ordinal
       or new.source_label is distinct from old.source_label
       or new.source_title is distinct from old.source_title
       or new.detected is distinct from old.detected then
      raise exception 'IMPORT_SECTION_IMMUTABLE' using errcode = '42501';
    end if;
  end if;

  if current_setting('eps.import_item_internal', true) = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  raise exception 'IMPORT_SECTION_WRITE_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger import_batch_sections_before_insert_trg
  before insert on public.import_batch_sections
  for each row execute function public.import_batch_sections_before_write();
create trigger import_batch_sections_before_update_trg
  before update on public.import_batch_sections
  for each row execute function public.import_batch_sections_before_write();
create trigger import_batch_sections_before_delete_trg
  before delete on public.import_batch_sections
  for each row execute function public.import_batch_sections_before_write();

alter table public.import_batch_sections enable row level security;
revoke all on table public.import_batch_sections from public, anon, authenticated;
grant select on table public.import_batch_sections to authenticated;

create policy import_batch_sections_select on public.import_batch_sections
  for select to authenticated
  using (
    public.admin_has_permission('content.edit')
    and exists (
      select 1 from public.import_batches b
      where b.id = batch_id and b.created_by = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- Saved theory structure. Parts keep a stable key and the original label.
-- ---------------------------------------------------------------------------

create table public.theory_question_parts (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  parent_part_id uuid references public.theory_question_parts (id) on delete restrict,
  stable_key text not null check (stable_key ~ '^[a-z0-9][a-z0-9/_-]{0,79}$'),
  source_label text not null check (char_length(trim(source_label)) between 1 and 40),
  prompt text not null check (char_length(trim(prompt)) >= 1),
  display_order integer not null check (display_order > 0),
  marks numeric(6, 2) check (marks is null or marks > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (question_id, stable_key)
);

create index theory_question_parts_parent_idx
  on public.theory_question_parts (question_id, parent_part_id, display_order);

comment on table public.theory_question_parts is
  'Nested theory parts. stable_key survives retries. marks stays null until an explicit value is supplied.';
comment on column public.theory_question_parts.source_label is
  'Original part numbering, such as a or i. Not rewritten from a later correction.';

create trigger theory_question_parts_set_updated_at
  before update on public.theory_question_parts
  for each row execute function public.set_updated_at();

create table public.theory_suggested_solutions (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  part_id uuid references public.theory_question_parts (id) on delete restrict,
  stable_key text not null check (stable_key = '' or stable_key ~ '^[a-z0-9][a-z0-9/_-]{0,79}$'),
  extracted_content jsonb not null,
  working_content jsonb not null,
  provenance text not null default 'extracted_suggestion'
    check (provenance = 'extracted_suggestion'),
  approval_status text not null default 'unapproved'
    check (approval_status in ('unapproved', 'approved')),
  approved_by uuid references public.profiles (id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (question_id, stable_key),
  check (
    (approval_status = 'unapproved' and approved_by is null and approved_at is null)
    or (approval_status = 'approved' and approved_by is not null and approved_at is not null)
  ),
  check (part_id is null or stable_key <> '')
);

create index theory_suggested_solutions_part_idx
  on public.theory_suggested_solutions (part_id)
  where part_id is not null;

comment on table public.theory_suggested_solutions is
  'Imported suggested answers. extracted_content is immutable. Approval does not create a rubric or a model answer.';

create trigger theory_suggested_solutions_set_updated_at
  before update on public.theory_suggested_solutions
  for each row execute function public.set_updated_at();

create or replace function public.theory_structure_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'theory_suggested_solutions' then
    if new.extracted_content is distinct from old.extracted_content then
      raise exception 'THEORY_EXTRACT_IMMUTABLE' using errcode = '42501';
    end if;
  end if;

  if current_setting('eps.import_item_internal', true) = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  raise exception 'THEORY_STRUCTURE_WRITE_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger theory_question_parts_before_insert_trg
  before insert on public.theory_question_parts
  for each row execute function public.theory_structure_before_write();
create trigger theory_question_parts_before_update_trg
  before update on public.theory_question_parts
  for each row execute function public.theory_structure_before_write();
create trigger theory_question_parts_before_delete_trg
  before delete on public.theory_question_parts
  for each row execute function public.theory_structure_before_write();
create trigger theory_suggested_solutions_before_insert_trg
  before insert on public.theory_suggested_solutions
  for each row execute function public.theory_structure_before_write();
create trigger theory_suggested_solutions_before_update_trg
  before update on public.theory_suggested_solutions
  for each row execute function public.theory_structure_before_write();
create trigger theory_suggested_solutions_before_delete_trg
  before delete on public.theory_suggested_solutions
  for each row execute function public.theory_structure_before_write();

alter table public.theory_marking_points
  add column part_id uuid references public.theory_question_parts (id) on delete restrict,
  add column approved_by uuid references public.profiles (id) on delete restrict,
  add column approved_at timestamptz;

alter table public.theory_marking_points
  add constraint theory_marking_points_approval_pair
  check ((approved_by is null) = (approved_at is null));

comment on column public.theory_marking_points.part_id is
  'Optional part for an approved rubric point. A suggested answer is never copied here automatically.';

create index theory_marking_points_part_idx
  on public.theory_marking_points (part_id)
  where part_id is not null;

alter table public.theory_question_parts enable row level security;
alter table public.theory_suggested_solutions enable row level security;
revoke all on table public.theory_question_parts from public, anon, authenticated;
revoke all on table public.theory_suggested_solutions from public, anon, authenticated;
grant select on table public.theory_question_parts to authenticated;
grant select on table public.theory_suggested_solutions to authenticated;

create policy theory_question_parts_select on public.theory_question_parts
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));

create policy theory_suggested_solutions_select on public.theory_suggested_solutions
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));

-- ---------------------------------------------------------------------------
-- Tree checks. Identity is the stable key, original label and nesting.
-- Prompt text and explicit marks are not part of that identity.
-- Part depth is counted from 1. Depth 8 is the deepest stored part.
-- ---------------------------------------------------------------------------

create or replace function public.theory_import_validate_suggestion(p_suggestion jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_block jsonb;
begin
  if p_suggestion is null or jsonb_typeof(p_suggestion) = 'null' then
    return;
  end if;
  if jsonb_typeof(p_suggestion) <> 'object'
     or jsonb_typeof(p_suggestion -> 'blocks') <> 'array'
     or jsonb_array_length(p_suggestion -> 'blocks') < 1 then
    raise exception 'THEORY_INVALID_SUGGESTION' using errcode = '22023';
  end if;
  for v_block in select value from jsonb_array_elements(p_suggestion -> 'blocks') loop
    if jsonb_typeof(v_block) <> 'object' or nullif(trim(v_block ->> 'text'), '') is null then
      raise exception 'THEORY_INVALID_SUGGESTION' using errcode = '22023';
    end if;
  end loop;
end;
$$;

create or replace function public.theory_import_part_signature(
  p_parts jsonb,
  p_parent text,
  p_depth integer default 1
)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_part jsonb;
  v_key text;
  v_label text;
  v_order integer;
  v_out text[] := '{}';
  v_keys text[] := '{}';
  v_orders integer[] := '{}';
  v_child text[];
begin
  if p_parts is null or jsonb_typeof(p_parts) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_parts) <> 'array' then
    raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
  end if;
  if p_depth > 8 and jsonb_array_length(p_parts) > 0 then
    raise exception 'THEORY_TREE_TOO_DEEP' using errcode = '22023';
  end if;

  for v_part in select value from jsonb_array_elements(p_parts) loop
    v_key := nullif(trim(v_part ->> 'stableKey'), '');
    v_label := nullif(trim(v_part ->> 'label'), '');
    v_order := nullif(v_part ->> 'order', '')::integer;
    if v_key is null or v_label is null or v_order is null or v_order < 1
       or nullif(trim(v_part ->> 'prompt'), '') is null
       or v_key !~ '^[a-z0-9][a-z0-9/_-]{0,79}$'
       or (p_parent is null and position('/' in v_key) > 0)
       or (p_parent is not null and v_key <> p_parent || '/' || lower(v_label))
       or v_order = any (v_orders)
       or v_key = any (v_keys) then
      raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
    end if;
    if v_part ? 'marks' and nullif(v_part ->> 'marks', '') is not null
       and (v_part ->> 'marks')::numeric <= 0 then
      raise exception 'THEORY_MARKS_INVALID' using errcode = '23514';
    end if;
    if v_part ? 'suggestion' then
      perform public.theory_import_validate_suggestion(v_part -> 'suggestion');
    end if;
    v_orders := v_orders || v_order;
    v_keys := v_keys || v_key;
    v_out := v_out || (
      v_key || '|' || lower(v_label) || '|' || coalesce(p_parent, '') || '|' || v_order::text || '|'
      || case when jsonb_typeof(v_part -> 'suggestion') = 'object' then 's' else '-' end
    );
    v_child := public.theory_import_part_signature(coalesce(v_part -> 'parts', '[]'::jsonb), v_key, p_depth + 1);
    v_out := v_out || v_child;
  end loop;
  return v_out;
end;
$$;

create or replace function public.theory_import_nodes(p_tree jsonb)
returns table (
  stable_key text,
  parent_key text,
  source_label text,
  prompt text,
  display_order integer,
  marks numeric,
  suggestion jsonb,
  depth integer
)
language sql
stable
set search_path = ''
as $$
  with recursive walk as (
    select
      ''::text as stable_key,
      null::text as parent_key,
      nullif(trim(p_tree ->> 'sourceLabel'), '') as source_label,
      nullif(trim(p_tree ->> 'prompt'), '') as prompt,
      0 as display_order,
      null::numeric as marks,
      case
        when jsonb_typeof(p_tree -> 'suggestion') = 'object' then p_tree -> 'suggestion'
        else null
      end as suggestion,
      0 as depth,
      coalesce(p_tree -> 'parts', '[]'::jsonb) as children
    union all
    select
      nullif(trim(part ->> 'stableKey'), ''),
      nullif(walk.stable_key, ''),
      nullif(trim(part ->> 'label'), ''),
      nullif(trim(part ->> 'prompt'), ''),
      (part ->> 'order')::integer,
      nullif(part ->> 'marks', '')::numeric,
      case
        when jsonb_typeof(part -> 'suggestion') = 'object' then part -> 'suggestion'
        else null
      end,
      walk.depth + 1,
      coalesce(part -> 'parts', '[]'::jsonb)
    from walk
    cross join lateral jsonb_array_elements(walk.children) as elements(part)
    -- Depth 8 is the deepest part returned. theory_import_part_signature rejects anything deeper.
    where walk.depth < 8
  )
  select stable_key, parent_key, source_label, prompt, display_order, marks, suggestion, depth
  from walk;
$$;

revoke all on function public.theory_import_validate_suggestion(jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_part_signature(jsonb, text, integer) from public, anon, authenticated;
revoke all on function public.theory_import_nodes(jsonb) from public, anon, authenticated;

create or replace function public.theory_import_prompt_context(p_tree jsonb, p_stable_key text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_key text := case
    when p_stable_key is null or btrim(p_stable_key) in ('', 'root') then ''
    else btrim(p_stable_key)
  end;
  v_prompt text;
  v_parent text;
  v_chain text[] := '{}';
  v_guard integer := 0;
begin
  loop
    select node.prompt, node.parent_key into v_prompt, v_parent
    from public.theory_import_nodes(p_tree) node
    where node.stable_key = v_key;
    exit when not found;
    v_chain := array[coalesce(v_prompt, '')] || v_chain;
    exit when v_key = '';
    v_key := coalesce(v_parent, '');
    v_guard := v_guard + 1;
    exit when v_guard > 12;
  end loop;
  return array_to_string(v_chain, E'\n');
end;
$$;

create or replace function public.theory_import_suggestion_revision(p_tree jsonb, p_stable_key text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_key text := case
    when p_stable_key is null or btrim(p_stable_key) in ('', 'root') then ''
    else btrim(p_stable_key)
  end;
  v_suggestion jsonb;
  v_text text;
begin
  select node.suggestion into v_suggestion
  from public.theory_import_nodes(p_tree) node
  where node.stable_key = v_key;
  select string_agg(coalesce(block ->> 'text', ''), E'\n' order by ordinality)
    into v_text
  from jsonb_array_elements(coalesce(v_suggestion -> 'blocks', '[]'::jsonb))
    with ordinality as blocks(block, ordinality);
  return public.theory_import_prompt_context(p_tree, v_key) || E'\n' || coalesce(v_text, '');
end;
$$;

create or replace function public.theory_import_rubric_revision(p_tree jsonb, p_rubric jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_point jsonb;
  v_part text;
  v_out text := '';
  v_ordinal integer := 0;
begin
  if jsonb_typeof(p_rubric) is distinct from 'array' then
    return v_out;
  end if;
  for v_point in select value from jsonb_array_elements(p_rubric) loop
    v_ordinal := v_ordinal + 1;
    v_part := coalesce(nullif(btrim(v_point ->> 'partKey'), ''), '');
    v_out := v_out || v_ordinal::text || E'\n'
      || v_part || E'\n'
      || coalesce(btrim(v_point ->> 'pointText'), '') || E'\n'
      || coalesce(v_point ->> 'marks', '') || E'\n'
      || public.theory_import_prompt_context(p_tree, case when v_part = '' then 'root' else v_part end)
      || E'\n';
  end loop;
  return v_out;
end;
$$;

create or replace function public.theory_import_strip_control(p_tree jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_tree jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_part jsonb;
begin
  if jsonb_typeof(p_tree) is distinct from 'object' then
    return p_tree;
  end if;
  v_tree := p_tree - 'approvals' - 'rubric' - 'rubricApproval';
  if jsonb_typeof(v_tree -> 'suggestion') = 'object' then
    v_tree := jsonb_set(v_tree, '{suggestion}', (v_tree -> 'suggestion') - 'approved' - 'approvals', true);
  end if;
  if jsonb_typeof(v_tree -> 'parts') = 'array' then
    for v_part in select value from jsonb_array_elements(v_tree -> 'parts') loop
      v_parts := v_parts || jsonb_build_array(public.theory_import_strip_control(v_part));
    end loop;
    v_tree := jsonb_set(v_tree, '{parts}', v_parts, true);
  end if;
  return v_tree;
end;
$$;

create or replace function public.theory_import_validate_tree(p_tree jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_tree) <> 'object' or nullif(trim(p_tree ->> 'prompt'), '') is null then
    raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
  end if;
  if p_tree ? 'suggestion' then
    perform public.theory_import_validate_suggestion(p_tree -> 'suggestion');
  end if;
  perform public.theory_import_part_signature(coalesce(p_tree -> 'parts', '[]'::jsonb), null);
end;
$$;

create or replace function public.theory_import_retain_approvals(p_old jsonb, p_new jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
  v_node record;
  v_kept jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_old -> 'approvals') is distinct from 'object' then
    return v_kept;
  end if;
  for v_key, v_value in select key, value from jsonb_each(p_old -> 'approvals') loop
    if jsonb_typeof(v_value) <> 'object'
       or nullif(v_value ->> 'by', '') is null
       or nullif(v_value ->> 'at', '') is null
       or nullif(v_value ->> 'revision', '') is null then
      continue;
    end if;
    select * into v_node
    from public.theory_import_nodes(p_new) node
    where node.stable_key = case when v_key = 'root' then '' else v_key end;
    if not found or v_node.suggestion is null then
      continue;
    end if;
    if v_value ->> 'revision' = public.theory_import_suggestion_revision(p_new, v_key) then
      v_kept := v_kept || jsonb_build_object(v_key, v_value);
    end if;
  end loop;
  return v_kept;
end;
$$;

create or replace function public.theory_import_open_write()
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('eps.import_item_internal', '1', true);
  perform set_config('eps.theory_import_internal', '1', true);
end;
$$;

revoke all on function public.theory_import_prompt_context(jsonb, text) from public, anon, authenticated;
revoke all on function public.theory_import_suggestion_revision(jsonb, text) from public, anon, authenticated;
revoke all on function public.theory_import_rubric_revision(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_strip_control(jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_validate_tree(jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_retain_approvals(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_open_write() from public, anon, authenticated;

create or replace function public.theory_import_require_owner(p_batch_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.import_batches
    where id = p_batch_id and created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.theory_import_require_owner(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Stage, correct, approve and save
-- ---------------------------------------------------------------------------

create or replace function public.admin_stage_theory_import(
  p_batch_id uuid,
  p_sections jsonb,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid;
  v_section jsonb;
  v_item jsonb;
  v_existing public.import_batch_sections%rowtype;
  v_existing_item public.import_batch_items%rowtype;
  v_section_id uuid;
  v_item_id uuid;
  v_item_updated timestamptz;
  v_working jsonb;
  v_extracted jsonb;
  v_sections jsonb := '[]'::jsonb;
  v_items jsonb := '[]'::jsonb;
  v_inserted boolean := false;
  v_sig text[];
begin
  if p_batch_id is null or jsonb_typeof(p_sections) <> 'array' or jsonb_typeof(p_items) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  v_uid := public.theory_import_require_owner(p_batch_id);
  perform 1 from public.import_batches where id = p_batch_id for update;
  perform public.theory_import_open_write();

  for v_section in select value from jsonb_array_elements(p_sections) loop
    if coalesce(v_section ->> 'kind', '') not in ('objective', 'theory')
       or nullif(v_section ->> 'ordinal', '')::integer is null
       or (v_section ->> 'ordinal')::integer < 1
       or jsonb_typeof(coalesce(v_section -> 'detected', '{}'::jsonb)) <> 'object' then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    select * into v_existing
    from public.import_batch_sections
    where batch_id = p_batch_id and ordinal = (v_section ->> 'ordinal')::integer;
    if found then
      if v_existing.kind is distinct from (v_section ->> 'kind')
         or v_existing.detected is distinct from coalesce(v_section -> 'detected', '{}'::jsonb) then
        raise exception 'IMPORT_SECTION_IMMUTABLE' using errcode = '42501';
      end if;
      v_section_id := v_existing.id;
    else
      insert into public.import_batch_sections (
        batch_id, kind, ordinal, source_label, source_title, detected
      ) values (
        p_batch_id,
        v_section ->> 'kind',
        (v_section ->> 'ordinal')::integer,
        nullif(trim(v_section ->> 'sourceLabel'), ''),
        nullif(trim(v_section ->> 'sourceTitle'), ''),
        coalesce(v_section -> 'detected', '{}'::jsonb)
      )
      returning id into v_section_id;
      v_inserted := true;
    end if;
    v_sections := v_sections || jsonb_build_array(jsonb_build_object(
      'id', v_section_id,
      'ordinal', (v_section ->> 'ordinal')::integer,
      'kind', v_section ->> 'kind'
    ));
  end loop;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_extracted := public.theory_import_strip_control(v_item -> 'extracted');
    v_working := public.theory_import_strip_control(coalesce(v_item -> 'working', v_extracted));
    v_working := jsonb_set(
      jsonb_set(v_working, '{approvals}', '{}'::jsonb, true),
      '{rubric}',
      '[]'::jsonb,
      true
    );
    if jsonb_typeof(v_extracted) <> 'object' or jsonb_typeof(v_working) <> 'object'
       or nullif(v_item ->> 'sequence', '')::integer is null
       or nullif(v_item ->> 'sectionOrdinal', '')::integer is null then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    perform public.theory_import_validate_tree(v_extracted);
    perform public.theory_import_validate_tree(v_working);
    v_sig := public.theory_import_part_signature(coalesce(v_working -> 'parts', '[]'::jsonb), null);
    if (select array(select unnest(public.theory_import_part_signature(coalesce(v_extracted -> 'parts', '[]'::jsonb), null)) order by 1))
       is distinct from (select array(select unnest(v_sig) order by 1)) then
      raise exception 'THEORY_PART_IDENTITY_CHANGED' using errcode = '23514';
    end if;
    select id into v_section_id
    from public.import_batch_sections
    where batch_id = p_batch_id and ordinal = (v_item ->> 'sectionOrdinal')::integer and kind = 'theory';
    if v_section_id is null then
      raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
    end if;
    select * into v_existing_item
    from public.import_batch_items
    where batch_id = p_batch_id and sequence = (v_item ->> 'sequence')::integer;
    if found then
      if v_existing_item.extracted is distinct from v_extracted then
        raise exception 'IMPORT_EXTRACT_IMMUTABLE' using errcode = '42501';
      end if;
      v_item_id := v_existing_item.id;
      v_item_updated := v_existing_item.updated_at;
    else
      insert into public.import_batch_items (
        batch_id, section_id, item_kind, sequence, source_number, extracted, working, warnings, review_state
      ) values (
        p_batch_id,
        v_section_id,
        'theory',
        (v_item ->> 'sequence')::integer,
        nullif(v_item ->> 'sourceNumber', '')::integer,
        v_extracted,
        v_working,
        coalesce(v_item -> 'warnings', '[]'::jsonb),
        'pending'
      )
      returning id, updated_at into v_item_id, v_item_updated;
      v_inserted := true;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_item_id,
      'sequence', (v_item ->> 'sequence')::integer,
      'updatedAt', v_item_updated
    ));
  end loop;

  if v_inserted then
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid, 'theory_import_stage', 'import_batches', p_batch_id,
      jsonb_build_object('sections', jsonb_array_length(v_sections), 'items', jsonb_array_length(v_items))
    );
  end if;

  return jsonb_build_object('sections', v_sections, 'items', v_items, 'replayed', not v_inserted);
end;
$$;

create or replace function public.admin_link_import_section_paper(
  p_section_id uuid,
  p_paper_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_section public.import_batch_sections%rowtype;
  v_paper public.exam_papers%rowtype;
  v_batch_subject uuid;
begin
  if p_section_id is null or p_paper_id is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_section from public.import_batch_sections where id = p_section_id for update;
  if not found then raise exception 'IMPORT_SECTION_NOT_FOUND' using errcode = 'P0002'; end if;
  perform public.theory_import_require_owner(v_section.batch_id);
  if exists (
    select 1
    from public.import_batch_items item
    where item.section_id = p_section_id
      and (item.saved_question_id is not null or item.review_state = 'saved')
  ) and v_section.exam_paper_id is distinct from p_paper_id then
    raise exception 'IMPORT_SECTION_LOCKED' using errcode = '55000';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.paper_type::text is distinct from v_section.kind then
    raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status is distinct from 'draft' then
    raise exception 'PAPER_NOT_DRAFT' using errcode = '55000';
  end if;
  select p.subject_id into v_batch_subject
  from public.import_batches b
  join public.exam_papers p on p.id = b.exam_paper_id
  where b.id = v_section.batch_id;
  if v_batch_subject is not null and v_batch_subject is distinct from v_paper.subject_id then
    raise exception 'IMPORT_SECTION_SUBJECT' using errcode = '23514';
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_sections
  set exam_paper_id = p_paper_id
  where id = p_section_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_link_section', 'import_batch_sections', p_section_id,
    jsonb_build_object('paperId', p_paper_id, 'kind', v_section.kind)
  );
  return p_paper_id;
end;
$$;

create or replace function public.admin_correct_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_kept jsonb;
  v_rubric jsonb;
  v_rubric_approval jsonb;
  v_updated timestamptz;
  v_state text;
begin
  if p_item_id is null or p_expected_updated_at is null or jsonb_typeof(p_working) <> 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_item.review_state = 'excluded' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  perform public.theory_import_validate_tree(p_working);
  if (select array(select unnest(public.theory_import_part_signature(coalesce(v_item.extracted -> 'parts', '[]'::jsonb), null)) order by 1))
     is distinct from (select array(select unnest(public.theory_import_part_signature(coalesce(p_working -> 'parts', '[]'::jsonb), null)) order by 1)) then
    raise exception 'THEORY_PART_IDENTITY_CHANGED' using errcode = '23514';
  end if;

  v_working := public.theory_import_strip_control(p_working);
  v_kept := public.theory_import_retain_approvals(v_item.working, v_working);
  v_rubric := coalesce(v_item.working -> 'rubric', '[]'::jsonb);
  v_rubric_approval := v_item.working -> 'rubricApproval';
  v_working := jsonb_set(
    jsonb_set(v_working, '{approvals}', v_kept, true),
    '{rubric}',
    v_rubric,
    true
  );
  if jsonb_typeof(v_rubric_approval) = 'object'
     and v_rubric_approval ->> 'revision' = public.theory_import_rubric_revision(v_working, v_rubric) then
    v_working := jsonb_set(v_working, '{rubricApproval}', v_rubric_approval, true);
  end if;
  v_state := case
    when v_item.saved_question_id is null and v_item.review_state = 'approved' then 'pending'
    else v_item.review_state
  end;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = v_working,
      review_state = v_state,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'correction'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'theory_import_correct', 'import_batch_items', p_item_id, jsonb_build_object('reviewState', v_state));
  return v_updated;
end;
$$;

create or replace function public.admin_approve_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_updated timestamptz;
begin
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_item.review_state = 'approved' then
    return v_item.updated_at;
  end if;
  if v_item.review_state <> 'pending' then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set review_state = 'approved',
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'item_approved'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'theory_import_approve_item', 'import_batch_items', p_item_id, '{}'::jsonb);
  return v_updated;
end;
$$;

create or replace function public.admin_approve_theory_suggestion(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_stable_key text
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_key text := nullif(trim(p_stable_key), '');
  v_updated timestamptz;
  v_node record;
  v_existing jsonb;
  v_record jsonb;
  v_revision text;
begin
  if v_key is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  select * into v_node
  from public.theory_import_nodes(v_item.working) node
  where node.stable_key = case when v_key = 'root' then '' else v_key end
    and node.suggestion is not null;
  if not found or not exists (
    select 1
    from public.theory_import_nodes(v_item.extracted) extracted
    where extracted.stable_key = case when v_key = 'root' then '' else v_key end
      and extracted.suggestion is not null
  ) then
    raise exception 'THEORY_SUGGESTION_MISSING' using errcode = '23514';
  end if;
  v_revision := public.theory_import_suggestion_revision(v_item.working, v_key);
  v_existing := v_item.working -> 'approvals' -> v_key;
  if jsonb_typeof(v_existing) = 'object' and v_existing ->> 'revision' = v_revision then
    v_record := v_existing;
  else
    v_record := jsonb_build_object('by', v_uid, 'at', now(), 'revision', v_revision);
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = jsonb_set(
        working,
        '{approvals}',
        coalesce(working -> 'approvals', '{}'::jsonb) || jsonb_build_object(v_key, v_record),
        true
      ),
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', v_record -> 'at', 'by', v_record -> 'by', 'kind', 'suggestion_approved', 'key', v_key
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_approve_suggestion', 'import_batch_items', p_item_id,
    jsonb_build_object('key', v_key)
  );
  return v_updated;
end;
$$;

create or replace function public.admin_set_theory_import_rubric(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_rubric jsonb
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_point jsonb;
  v_rubric jsonb := '[]'::jsonb;
  v_existing jsonb;
  v_record jsonb;
  v_revision text;
  v_updated timestamptz;
  v_keys text[];
begin
  if jsonb_typeof(p_rubric) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(node.stable_key), '{}') into v_keys
  from public.theory_import_nodes(v_item.extracted) node
  where node.depth > 0;

  for v_point in select value from jsonb_array_elements(p_rubric) loop
    if nullif(trim(v_point ->> 'pointText'), '') is null
       or nullif(v_point ->> 'marks', '') is null
       or (v_point ->> 'marks')::numeric <= 0 then
      raise exception 'THEORY_RUBRIC_MARKS_REQUIRED' using errcode = '23514';
    end if;
    if nullif(trim(v_point ->> 'partKey'), '') is not null
       and not (trim(v_point ->> 'partKey') = any (v_keys)) then
      raise exception 'THEORY_PART_NOT_FOUND' using errcode = '23514';
    end if;
  end loop;

  for v_point in select value from jsonb_array_elements(p_rubric) loop
    v_rubric := v_rubric || jsonb_build_array(jsonb_build_object(
      'partKey', nullif(btrim(v_point ->> 'partKey'), ''),
      'pointText', btrim(v_point ->> 'pointText'),
      'marks', to_jsonb((v_point ->> 'marks')::numeric)
    ));
  end loop;
  v_revision := public.theory_import_rubric_revision(v_item.working, v_rubric);
  v_existing := v_item.working -> 'rubricApproval';
  if jsonb_array_length(v_rubric) = 0 then
    v_record := null;
  elsif jsonb_typeof(v_existing) = 'object' and v_existing ->> 'revision' = v_revision then
    v_record := v_existing;
  else
    v_record := jsonb_build_object('by', v_uid, 'at', now(), 'revision', v_revision);
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = case
        when v_record is null then jsonb_set(working, '{rubric}', v_rubric, true) - 'rubricApproval'
        else jsonb_set(
          jsonb_set(working, '{rubric}', v_rubric, true),
          '{rubricApproval}',
          v_record,
          true
        )
      end,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', coalesce(v_record -> 'at', to_jsonb(now())), 'by', coalesce(v_record -> 'by', to_jsonb(v_uid)), 'kind', 'rubric_set'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_set_rubric', 'import_batch_items', p_item_id,
    jsonb_build_object('points', jsonb_array_length(p_rubric))
  );
  return v_updated;
end;
$$;

create or replace function public.admin_save_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_section public.import_batch_sections%rowtype;
  v_paper public.exam_papers%rowtype;
  v_node record;
  v_extracted_node record;
  v_qid uuid;
  v_part_id uuid;
  v_parent_id uuid;
  v_point jsonb;
  v_order integer;
  v_index integer := 0;
  v_key text;
  v_approved boolean;
  v_on_paper boolean;
  v_question_status text;
  v_question_subject uuid;
  v_batch_subject uuid;
  v_entry jsonb;
  v_revision text;
  v_approved_by uuid;
  v_approved_at timestamptz;
  v_rubric_approval jsonb;
  v_rubric_by uuid;
  v_rubric_at timestamptz;
begin
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_item.saved_question_id is null and v_item.review_state is distinct from 'approved' then
    raise exception 'THEORY_ITEM_NOT_APPROVED' using errcode = '23514';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = 'prompt_answer_scope_mismatch'
      and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
  ) then
    raise exception 'THEORY_SCOPE_UNRESOLVED' using errcode = '23514';
  end if;
  if public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings) then
    raise exception 'IMPORT_BLOCKING_WARNINGS' using errcode = '23514';
  end if;
  perform public.theory_import_validate_tree(v_item.extracted);
  perform public.theory_import_validate_tree(v_item.working);
  if (select array(select unnest(public.theory_import_part_signature(coalesce(v_item.extracted -> 'parts', '[]'::jsonb), null)) order by 1))
     is distinct from (select array(select unnest(public.theory_import_part_signature(coalesce(v_item.working -> 'parts', '[]'::jsonb), null)) order by 1)) then
    raise exception 'THEORY_PART_IDENTITY_CHANGED' using errcode = '23514';
  end if;

  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  select * into v_section from public.import_batch_sections where id = v_item.section_id for update;
  if not found
     or v_section.batch_id is distinct from v_item.batch_id
     or v_section.kind is distinct from 'theory' then
    raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
  end if;
  if v_section.exam_paper_id is null then
    raise exception 'IMPORT_PAPER_REQUIRED' using errcode = '23514';
  end if;

  -- Existing question before the paper, matching publication (questions, then paper) and linking (section, then paper).
  v_qid := v_item.saved_question_id;
  if v_qid is not null then
    select status, subject_id into v_question_status, v_question_subject
    from public.questions
    where id = v_qid
    for update;
    if not found then
      raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
    end if;
    if v_question_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
  end if;

  select * into v_paper from public.exam_papers where id = v_section.exam_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status is distinct from 'draft' then
    raise exception 'PAPER_NOT_DRAFT' using errcode = '55000';
  end if;
  if v_paper.paper_type::text is distinct from 'theory' then
    raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
  end if;
  select subject_id into v_batch_subject
  from public.exam_papers
  where id = v_batch.exam_paper_id;
  if v_batch.exam_paper_id is not null and v_batch_subject is distinct from v_paper.subject_id then
    raise exception 'IMPORT_SECTION_SUBJECT' using errcode = '23514';
  end if;
  if v_qid is not null and v_question_subject is distinct from v_paper.subject_id then
    raise exception 'IMPORT_SECTION_SUBJECT' using errcode = '23514';
  end if;
  if v_qid is not null and exists (
    select 1
    from public.exam_paper_questions membership
    where membership.question_id = v_qid
      and membership.paper_id is distinct from v_paper.id
  ) then
    raise exception 'IMPORT_SECTION_LOCKED' using errcode = '55000';
  end if;

  if v_qid is null then
    insert into public.questions (
      subject_id, topic_id, question_type, question_text, year, source, difficulty, explanation, model_answer, status
    ) values (
      v_paper.subject_id,
      null,
      'theory',
      trim(v_item.working ->> 'prompt'),
      v_paper.year,
      v_batch.source_filename,
      null,
      null,
      null,
      'draft'
    )
    returning id into v_qid;
  else
    update public.questions
    set question_text = trim(v_item.working ->> 'prompt')
    where id = v_qid and question_type = 'theory' and status = 'draft';
    if not found then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
  end if;

  if exists (
    select 1 from public.theory_question_parts p
    where p.question_id = v_qid
      and not exists (
        select 1 from public.theory_import_nodes(v_item.working) node
        where node.depth > 0 and node.stable_key = p.stable_key
      )
  ) then
    raise exception 'THEORY_PART_IDENTITY_CHANGED' using errcode = '23514';
  end if;

  perform public.theory_import_open_write();
  for v_node in
    select * from public.theory_import_nodes(v_item.working) node
    where node.depth > 0
    order by node.depth, node.display_order
  loop
    v_parent_id := null;
    if v_node.parent_key is not null then
      select id into v_parent_id
      from public.theory_question_parts
      where question_id = v_qid and stable_key = v_node.parent_key;
    end if;
    insert into public.theory_question_parts (
      question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks
    ) values (
      v_qid, v_parent_id, v_node.stable_key, v_node.source_label, v_node.prompt, v_node.display_order, v_node.marks
    )
    on conflict (question_id, stable_key) do update
    set parent_part_id = excluded.parent_part_id,
        source_label = excluded.source_label,
        prompt = excluded.prompt,
        display_order = excluded.display_order,
        marks = excluded.marks;
  end loop;

  for v_node in select * from public.theory_import_nodes(v_item.working) node where node.suggestion is not null loop
    select * into v_extracted_node
    from public.theory_import_nodes(v_item.extracted) extracted
    where extracted.stable_key = v_node.stable_key;
    v_part_id := null;
    if v_node.stable_key <> '' then
      select id into v_part_id
      from public.theory_question_parts
      where question_id = v_qid and stable_key = v_node.stable_key;
    end if;
    if v_extracted_node.suggestion is null then
      raise exception 'THEORY_SUGGESTION_MISSING' using errcode = '23514';
    end if;
    v_key := case when v_node.stable_key = '' then 'root' else v_node.stable_key end;
    v_entry := v_item.working -> 'approvals' -> v_key;
    v_revision := public.theory_import_suggestion_revision(v_item.working, v_key);
    v_approved := jsonb_typeof(v_entry) = 'object' and v_entry ->> 'revision' = v_revision;
    v_approved_by := case when v_approved then (v_entry ->> 'by')::uuid else null end;
    v_approved_at := case when v_approved then (v_entry ->> 'at')::timestamptz else null end;
    insert into public.theory_suggested_solutions (
      question_id, part_id, stable_key, extracted_content, working_content, provenance,
      approval_status, approved_by, approved_at
    ) values (
      v_qid,
      v_part_id,
      v_node.stable_key,
      v_extracted_node.suggestion,
      v_node.suggestion,
      'extracted_suggestion',
      case when v_approved then 'approved' else 'unapproved' end,
      v_approved_by,
      v_approved_at
    )
    on conflict (question_id, stable_key) do update
    set part_id = excluded.part_id,
        working_content = excluded.working_content,
        approval_status = excluded.approval_status,
        approved_by = excluded.approved_by,
        approved_at = excluded.approved_at;
  end loop;

  v_rubric_approval := v_item.working -> 'rubricApproval';
  if jsonb_typeof(v_rubric_approval) = 'object'
     and v_rubric_approval ->> 'revision' = public.theory_import_rubric_revision(
       v_item.working,
       coalesce(v_item.working -> 'rubric', '[]'::jsonb)
     ) then
    v_rubric_by := (v_rubric_approval ->> 'by')::uuid;
    v_rubric_at := (v_rubric_approval ->> 'at')::timestamptz;
  else
    v_rubric_by := null;
    v_rubric_at := null;
  end if;
  delete from public.theory_marking_points where question_id = v_qid;
  for v_point in select value from jsonb_array_elements(coalesce(v_item.working -> 'rubric', '[]'::jsonb)) loop
    v_index := v_index + 1;
    v_part_id := null;
    if nullif(trim(v_point ->> 'partKey'), '') is not null then
      select id into v_part_id
      from public.theory_question_parts
      where question_id = v_qid and stable_key = trim(v_point ->> 'partKey');
    end if;
    insert into public.theory_marking_points (
      question_id, part_id, point_text, marks, display_order, approved_by, approved_at
    ) values (
      v_qid,
      v_part_id,
      trim(v_point ->> 'pointText'),
      (v_point ->> 'marks')::numeric,
      v_index,
      v_rubric_by,
      v_rubric_at
    );
  end loop;

  select exists (
    select 1 from public.exam_paper_questions
    where paper_id = v_paper.id and question_id = v_qid
  ) into v_on_paper;
  if not v_on_paper then
    if v_item.source_number is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions where paper_id = v_paper.id;
    else
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions
      where paper_id = v_paper.id and source_number < v_item.source_number;
    end if;
    set constraints public.exam_paper_questions_display_order_key deferred;
    update public.exam_paper_questions
    set display_order = display_order + 1
    where paper_id = v_paper.id and display_order >= v_order;
    perform public.admin_save_exam_paper_question(jsonb_build_object(
      'paper_id', v_paper.id,
      'question_id', v_qid,
      'source_number', v_item.source_number,
      'source_label', nullif(trim(v_item.working ->> 'sourceLabel'), ''),
      'display_order', v_order,
      'section', v_section.source_label
    ));
    set constraints public.exam_paper_questions_display_order_key immediate;
  end if;

  update public.import_batch_items
  set review_state = 'saved',
      saved_question_id = v_qid,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'saved', 'questionId', v_qid
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_save', 'import_batch_items', p_item_id,
    jsonb_build_object('questionId', v_qid, 'paperId', v_paper.id, 'sourceNumber', v_item.source_number)
  );
  return v_qid;
exception
  when unique_violation then
    raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_stage_theory_import(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.admin_link_import_section_paper(uuid, uuid) from public, anon;
revoke all on function public.admin_correct_theory_import_item(uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.admin_approve_theory_import_item(uuid, timestamptz) from public, anon;
revoke all on function public.admin_approve_theory_suggestion(uuid, timestamptz, text) from public, anon;
revoke all on function public.admin_set_theory_import_rubric(uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.admin_save_theory_import_item(uuid, timestamptz) from public, anon;

grant execute on function public.admin_stage_theory_import(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.admin_link_import_section_paper(uuid, uuid) to authenticated;
grant execute on function public.admin_correct_theory_import_item(uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.admin_approve_theory_import_item(uuid, timestamptz) to authenticated;
grant execute on function public.admin_approve_theory_suggestion(uuid, timestamptz, text) to authenticated;
grant execute on function public.admin_set_theory_import_rubric(uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.admin_save_theory_import_item(uuid, timestamptz) to authenticated;

comment on function public.admin_save_theory_import_item(uuid, timestamptz) is
  'Saves one reviewed theory item and its parts onto a draft theory paper in one transaction. Retries reuse the saved question and part keys. An existing question is locked before the paper and must still be a draft. Suggested answers stay out of model_answer. Suggestion and rubric approval copy the stored approver and time when the reviewed revision still matches.';
