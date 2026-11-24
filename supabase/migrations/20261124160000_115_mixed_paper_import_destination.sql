-- Mixed paper import: one destination for objective+theory, section-scoped source numbers.
-- Objective Q1 and Theory Q1 may share a Mixed paper. Same-kind duplicates stay blocked.
-- Retrying save still no-ops via primary key (paper_id, question_id).

-- ---------------------------------------------------------------------------
-- 1. Membership kind + uniqueness
-- ---------------------------------------------------------------------------
alter table public.exam_paper_questions
  add column if not exists membership_kind text
  constraint exam_paper_questions_membership_kind_check
    check (membership_kind is null or membership_kind in ('objective', 'theory'));

comment on column public.exam_paper_questions.membership_kind is
  'Import/section kind for numbering. On Mixed papers Objective Q1 and Theory Q1 both keep source_number 1.';

update public.exam_paper_questions epq
set membership_kind = case
  when q.question_type::text = 'theory' then 'theory'
  when q.question_type::text = 'objective' then 'objective'
  else membership_kind
end
from public.questions q
where q.id = epq.question_id
  and epq.membership_kind is null;

alter table public.exam_paper_questions
  drop constraint if exists exam_paper_questions_paper_id_source_number_key;

drop index if exists public.exam_paper_questions_paper_id_source_number_key;

create unique index if not exists exam_paper_questions_paper_kind_source_key
  on public.exam_paper_questions (paper_id, membership_kind, source_number)
  where source_number is not null and membership_kind is not null;

-- Legacy rows without membership_kind keep paper-scoped uniqueness.
create unique index if not exists exam_paper_questions_paper_source_legacy_key
  on public.exam_paper_questions (paper_id, source_number)
  where source_number is not null and membership_kind is null;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.import_section_accepts_paper(p_section_kind text, p_paper_type text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_paper_type is not null
    and p_paper_type <> 'practical'
    and (p_paper_type = p_section_kind or p_paper_type = 'mixed');
$$;

revoke all on function public.import_section_accepts_paper(text, text) from public, anon;
grant execute on function public.import_section_accepts_paper(text, text) to authenticated;

-- Mixed display_order layout (exam_paper_questions_display_order_check: 1..500):
--   objective source_number 1..249 → display_order 1..249
--   theory    source_number 1..250 → display_order 251..500
-- Printed source_number is unchanged; exceeding these limits raises IMPORT_MIXED_CAPACITY.
create or replace function public.exam_paper_membership_display_order(
  p_paper_id uuid,
  p_paper_type text,
  p_kind text,
  p_source_number integer
)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  v_order integer;
  v_source integer := p_source_number;
begin
  if p_paper_type = 'mixed' and p_kind = 'theory' then
    if v_source is null then
      select coalesce(count(*), 0) + 1 into v_source
      from public.exam_paper_questions
      where paper_id = p_paper_id and coalesce(membership_kind, '') = 'theory';
    end if;
    if v_source < 1 or v_source > 250 then
      raise exception 'IMPORT_MIXED_CAPACITY' using errcode = '23514';
    end if;
    return 250 + v_source;
  end if;

  if p_paper_type = 'mixed' and p_kind = 'objective' then
    if v_source is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions
      where paper_id = p_paper_id and coalesce(membership_kind, '') = 'objective';
    else
      v_order := v_source;
    end if;
    if v_order < 1 or v_order > 249 then
      raise exception 'IMPORT_MIXED_CAPACITY' using errcode = '23514';
    end if;
    return v_order;
  end if;

  if p_source_number is null then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions where paper_id = p_paper_id;
    return v_order;
  end if;

  select coalesce(max(display_order), 0) + 1 into v_order
  from public.exam_paper_questions
  where paper_id = p_paper_id
    and coalesce(membership_kind, p_kind) = p_kind
    and source_number < p_source_number;
  if v_order is null or v_order < 1 then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and coalesce(membership_kind, p_kind) = p_kind;
  end if;
  return v_order;
end;
$$;

revoke all on function public.exam_paper_membership_display_order(uuid, text, text, integer) from public, anon;
grant execute on function public.exam_paper_membership_display_order(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Membership writer accepts membership_kind (post-114 uses contribute gate)
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_exam_paper_question(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper uuid := nullif(payload ->> 'paper_id', '')::uuid;
  v_question uuid := nullif(payload ->> 'question_id', '')::uuid;
  v_paper_status public.question_status;
  v_existing_order integer;
  v_order integer := nullif(payload ->> 'display_order', '')::integer;
  v_source integer := nullif(payload ->> 'source_number', '')::integer;
  v_kind text := nullif(trim(payload ->> 'membership_kind'), '');
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select status into v_paper_status from public.exam_papers where id = v_paper for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper_status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_paper_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_question is null then raise exception 'QUESTION_REQUIRED' using errcode = '22023'; end if;
  if v_kind is not null and v_kind not in ('objective', 'theory') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select display_order into v_existing_order
  from public.exam_paper_questions
  where paper_id = v_paper and question_id = v_question
  for update;

  if v_existing_order is null then
    if v_order is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions where paper_id = v_paper;
    end if;
    if v_kind is null then
      select case when question_type::text = 'theory' then 'theory' else 'objective' end
        into v_kind
      from public.questions where id = v_question;
    end if;
    insert into public.exam_paper_questions (
      paper_id, question_id, source_number, source_label, display_order, section, marks, membership_kind, added_by
    ) values (
      v_paper, v_question, v_source,
      nullif(trim(payload ->> 'source_label'), ''),
      v_order,
      nullif(trim(payload ->> 'section'), ''),
      nullif(payload ->> 'marks', '')::numeric,
      v_kind,
      v_uid
    );
    update public.exam_papers set questions_confirmed = false, updated_by = v_uid where id = v_paper;
  else
    update public.exam_paper_questions set
      source_number = case when payload ? 'source_number' then v_source else source_number end,
      source_label = case when payload ? 'source_label' then nullif(trim(payload ->> 'source_label'), '') else source_label end,
      display_order = coalesce(v_order, display_order),
      section = case when payload ? 'section' then nullif(trim(payload ->> 'section'), '') else section end,
      marks = case when payload ? 'marks' then nullif(payload ->> 'marks', '')::numeric else marks end,
      membership_kind = case when payload ? 'membership_kind' then v_kind else membership_kind end
    where paper_id = v_paper and question_id = v_question;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    case when v_existing_order is null then 'add_exam_paper_question' else 'update_exam_paper_question' end,
    'exam_papers', v_paper,
    jsonb_build_object('questionId', v_question, 'sourceNumber', v_source, 'membershipKind', v_kind)
  );
  return v_question;
exception
  when unique_violation then
    raise exception 'PAPER_NUMBER_OR_ORDER_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_exam_paper_question(jsonb) from public, anon;
grant execute on function public.admin_save_exam_paper_question(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Link section → allow Mixed papers; link both sections in one call
-- ---------------------------------------------------------------------------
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
  if not public.import_section_accepts_paper(v_section.kind, v_paper.paper_type::text) then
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
    jsonb_build_object('paperId', p_paper_id, 'kind', v_section.kind, 'paperType', v_paper.paper_type::text)
  );
  return p_paper_id;
end;
$$;

revoke all on function public.admin_link_import_section_paper(uuid, uuid) from public, anon;
grant execute on function public.admin_link_import_section_paper(uuid, uuid) to authenticated;

create or replace function public.admin_link_import_mixed_paper(
  p_batch_id uuid,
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
  v_paper public.exam_papers%rowtype;
  v_section public.import_batch_sections%rowtype;
  v_linked integer := 0;
begin
  if p_batch_id is null or p_paper_id is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  perform public.theory_import_require_owner(p_batch_id);
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.paper_type::text is distinct from 'mixed' then
    raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
  end if;
  if v_paper.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_paper.status is distinct from 'draft' then raise exception 'PAPER_NOT_DRAFT' using errcode = '55000'; end if;

  for v_section in
    select * from public.import_batch_sections
    where batch_id = p_batch_id and kind in ('objective', 'theory')
    order by ordinal
    for update
  loop
    -- Never move a section that already has saved questions onto a different paper.
    if exists (
      select 1 from public.import_batch_items item
      where item.section_id = v_section.id
        and (item.saved_question_id is not null or item.review_state = 'saved')
    ) and v_section.exam_paper_id is distinct from p_paper_id then
      raise exception 'IMPORT_SECTION_LOCKED' using errcode = '55000';
    end if;
    perform public.admin_link_import_section_paper(v_section.id, p_paper_id);
    v_linked := v_linked + 1;
  end loop;

  if v_linked < 2 then
    raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
  end if;

  -- Always point the batch (header / Open paper) at the chosen Mixed draft, including when
  -- the upload previously linked an Objective draft that has not been saved yet.
  update public.import_batches
  set exam_paper_id = p_paper_id,
      summary = coalesce(summary, '{}'::jsonb) || jsonb_build_object('destinationMode', 'mixed')
  where id = p_batch_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'import_link_mixed_paper', 'import_batches', p_batch_id,
    jsonb_build_object('paperId', p_paper_id, 'sections', v_linked)
  );
  return p_paper_id;
end;
$$;

revoke all on function public.admin_link_import_mixed_paper(uuid, uuid) from public, anon;
grant execute on function public.admin_link_import_mixed_paper(uuid, uuid) to authenticated;

comment on function public.admin_link_import_mixed_paper(uuid, uuid) is
  'Links both objective and theory import sections to one Mixed draft paper without moving saved memberships.';

-- ---------------------------------------------------------------------------
-- 5. Objective save: membership_kind + Mixed display order
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_import_batch_item(p_item_id uuid)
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
  v_paper public.exam_papers%rowtype;
  v_paper_id uuid;
  v_working jsonb;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_correct text;
  v_qid uuid;
  v_payload jsonb;
  v_order integer;
  v_i integer := 0;
  v_on_paper boolean := false;
  v_occupant uuid;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind = 'theory' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;

  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  v_paper_id := public.import_item_paper_id(v_batch.id, v_item.section_id);
  if v_paper_id is null then
    raise exception 'IMPORT_PAPER_REQUIRED' using errcode = '23514';
  end if;

  if v_item.saved_question_id is not null then
    return v_item.saved_question_id;
  end if;

  if v_item.review_state <> 'approved' then
    raise exception 'IMPORT_ITEM_NOT_APPROVED' using errcode = '23514';
  end if;
  if not v_item.answer_confirmed then
    raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514';
  end if;

  if public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings) then
    raise exception 'IMPORT_BLOCKING_WARNINGS' using errcode = '23514';
  end if;

  if jsonb_array_length(coalesce(v_item.duplicate_matches, '[]'::jsonb)) > 0 then
    if v_item.duplicate_decision is null then
      raise exception 'IMPORT_DUPLICATE_DECISION_REQUIRED' using errcode = '23514';
    end if;
    if v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
  end if;

  v_working := v_item.working;

  if v_item.duplicate_decision = 'link_existing' then
    v_qid := coalesce(v_item.linked_question_id, v_item.saved_question_id);
    if v_qid is null then raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514'; end if;
  else
    v_correct := nullif(trim(v_working ->> 'correctOptionLabel'), '');
    if v_correct is null then raise exception 'IMPORT_ANSWER_NOT_CONFIRMED' using errcode = '23514'; end if;

    for v_opt in select * from jsonb_array_elements(coalesce(v_working -> 'options', '[]'::jsonb)) loop
      v_i := v_i + 1;
      v_options := v_options || jsonb_build_array(jsonb_build_object(
        'option_label', v_opt ->> 'label',
        'option_text', v_opt ->> 'text',
        'is_correct', (upper(v_opt ->> 'label') = upper(v_correct)),
        'display_order', v_i
      ));
    end loop;

    v_payload := jsonb_build_object(
      'subject_id', (select subject_id from public.exam_papers where id = v_paper_id),
      'topic_id', nullif(v_working ->> 'topicId', ''),
      'question_type', 'objective',
      'question_text', trim(v_working ->> 'questionText'),
      'year', (select year from public.exam_papers where id = v_paper_id),
      'source', v_batch.source_filename,
      'difficulty', nullif(v_working ->> 'difficulty', ''),
      'explanation', nullif(trim(v_working ->> 'explanation'), ''),
      'status', 'draft',
      'options', v_options
    );

    v_qid := public.admin_save_question(v_payload);
  end if;

  select * into v_paper from public.exam_papers where id = v_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;

  if v_item.source_number is not null then
    select membership.question_id into v_occupant
    from public.exam_paper_questions membership
    where membership.paper_id = v_paper_id
      and membership.source_number = v_item.source_number
      and coalesce(membership.membership_kind, 'objective') = 'objective'
    for update of membership;
    if found and v_occupant is distinct from v_qid then
      raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
    end if;
  end if;

  select exists (
    select 1 from public.exam_paper_questions
    where paper_id = v_paper_id and question_id = v_qid
  ) into v_on_paper;

  if not v_on_paper then
    v_order := public.exam_paper_membership_display_order(
      v_paper_id, v_paper.paper_type::text, 'objective', v_item.source_number
    );

    set constraints public.exam_paper_questions_display_order_key deferred;
    update public.exam_paper_questions
    set display_order = display_order + 1
    where paper_id = v_paper_id and display_order >= v_order;

    perform public.admin_save_exam_paper_question(jsonb_build_object(
      'paper_id', v_paper_id,
      'question_id', v_qid,
      'source_number', v_item.source_number,
      'source_label', nullif(trim(v_working ->> 'sourceLabel'), ''),
      'display_order', v_order,
      'membership_kind', 'objective'
    ));
    set constraints public.exam_paper_questions_display_order_key immediate;
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
  where id = p_item_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_save_item',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'batchId', v_batch.id,
      'paperId', v_paper_id,
      'sourceNumber', v_item.source_number,
      'questionId', v_qid,
      'membershipKind', 'objective',
      'linked', v_item.duplicate_decision = 'link_existing'
    )
  );

  return v_qid;
exception
  when unique_violation then
    raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_import_batch_item(uuid) from public, anon;
grant execute on function public.admin_save_import_batch_item(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Theory save (patched from 113): Mixed papers + kind-scoped source numbers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_save_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamp with time zone
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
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
  v_question_type text;
  v_question_text text;
  v_batch_subject uuid;
  v_entry jsonb;
  v_revision text;
  v_approved_by uuid;
  v_approved_at timestamptz;
  v_rubric_approval jsonb;
  v_rubric_by uuid;
  v_rubric_at timestamptz;
  v_link_existing boolean := false;
  v_occupant uuid;
  v_occupant_text text;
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

  v_link_existing := v_item.duplicate_decision = 'link_existing';
  if v_link_existing and v_item.linked_question_id is null and v_item.saved_question_id is null then
    raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
  end if;

  -- Existing question before the paper, matching publication (questions, then paper) and linking (section, then paper).
  v_qid := case
    when v_link_existing then coalesce(v_item.linked_question_id, v_item.saved_question_id)
    else v_item.saved_question_id
  end;
  if v_qid is not null then
    select status, subject_id, question_type::text, coalesce(question_text, '')
      into v_question_status, v_question_subject, v_question_type, v_question_text
    from public.questions
    where id = v_qid
    for update;
    if not found then
      raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
    end if;
    if v_question_type is distinct from 'theory' then
      raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
    end if;
    if v_link_existing then
      -- Reuse keeps the bank question as-is; only drafts may be linked from import.
      if v_question_status is distinct from 'draft' and v_question_status is distinct from 'published' then
        raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
      end if;
      -- Full bank reuse fingerprint: subject/type/prompt/parts/marks/solutions/assets.
      perform public.theory_import_assert_bank_reuse_match(
        v_qid,
        v_item.working,
        v_question_subject
      );
    elsif v_question_status is distinct from 'draft' then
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
  if not public.import_section_accepts_paper('theory', v_paper.paper_type::text) then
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

  -- Occupied source numbers within the theory membership kind only (Objective Q1 may share the Mixed paper).
  if v_item.source_number is not null then
    select membership.question_id, coalesce(q.question_text, '')
      into v_occupant, v_occupant_text
    from public.exam_paper_questions membership
    join public.questions q on q.id = membership.question_id
    where membership.paper_id = v_paper.id
      and membership.source_number = v_item.source_number
      and coalesce(membership.membership_kind, 'theory') = 'theory'
    for update of membership;
    if found then
      if v_link_existing and v_qid is not null and v_occupant = v_qid then
        -- Already linked: mark this import item saved without rewriting bank content.
        perform public.theory_import_open_write();
        update public.import_batch_items
        set review_state = 'saved',
            saved_question_id = v_qid,
            duplicate_decision = 'link_existing',
            linked_question_id = v_qid,
            review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'at', now(), 'by', v_uid, 'kind', 'saved', 'questionId', v_qid, 'linked', true
            )),
            updated_by = v_uid,
            updated_at = now()
        where id = p_item_id;
        insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
        values (
          v_uid, 'theory_import_link_existing', 'import_batch_items', p_item_id,
          jsonb_build_object('questionId', v_qid, 'paperId', v_paper.id, 'sourceNumber', v_item.source_number, 'alreadyOnPaper', true)
        );
        return v_qid;
      end if;
      if not v_link_existing or v_qid is null or v_occupant is distinct from v_qid then
        raise exception 'IMPORT_PAPER_LINK_CONFLICT' using errcode = '23505';
      end if;
    end if;
  end if;

  if v_link_existing then
    -- Reuse path: do not create or rewrite the bank question / parts / rubric.
    select exists (
      select 1 from public.exam_paper_questions
      where paper_id = v_paper.id and question_id = v_qid
    ) into v_on_paper;
    if not v_on_paper then
      v_order := public.exam_paper_membership_display_order(v_paper.id, v_paper.paper_type::text, 'theory', v_item.source_number);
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
        'section', v_section.source_label,
        'membership_kind', 'theory'
      ));
      set constraints public.exam_paper_questions_display_order_key immediate;
    end if;

    perform public.theory_import_open_write();
    update public.import_batch_items
    set review_state = 'saved',
        saved_question_id = v_qid,
        duplicate_decision = 'link_existing',
        linked_question_id = v_qid,
        review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', now(), 'by', v_uid, 'kind', 'saved', 'questionId', v_qid, 'linked', true
        )),
        updated_by = v_uid,
        updated_at = now()
    where id = p_item_id;

    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid, 'theory_import_link_existing', 'import_batch_items', p_item_id,
      jsonb_build_object('questionId', v_qid, 'paperId', v_paper.id, 'sourceNumber', v_item.source_number, 'alreadyOnPaper', v_on_paper)
    );
    return v_qid;
  end if;

  if v_qid is null then
    insert into public.questions (
      subject_id, topic_id, question_type, question_text, year, source, difficulty, explanation, model_answer, status
    ) values (
      v_paper.subject_id,
      null,
      'theory',
      nullif(public.theory_import_bank_prompt(v_item.working), ''),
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
    set question_text = nullif(public.theory_import_bank_prompt(v_item.working), '')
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
    v_order := public.exam_paper_membership_display_order(v_paper.id, v_paper.paper_type::text, 'theory', v_item.source_number);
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
      'section', v_section.source_label,
      'membership_kind', 'theory'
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
$function$;

REVOKE ALL ON FUNCTION public.admin_save_theory_import_item(uuid, timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_theory_import_item(uuid, timestamptz) TO authenticated;

COMMENT ON FUNCTION public.admin_save_theory_import_item(uuid, timestamptz) IS
  'Saves a theory import item onto a Theory or Mixed draft. Source numbers are unique per membership_kind so Objective Q1 and Theory Q1 may share a Mixed paper.';