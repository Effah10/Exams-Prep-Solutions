-- Theory import hardening. Requires 042. Does not edit 042.
-- Reset and removal of theory staging rows use the same owner and content.edit
-- gate as the other theory RPCs. Removing a staging row does not delete a bank
-- question unless the admin explicitly asks and the existing keep rules allow it.
-- An approved suggestion remains theory_suggested_solutions. It is not
-- questions.model_answer. A future publication step must not copy it across
-- unless that step is a separate, explicit decision. This migration does not
-- publish theory papers.
-- The individual/nation warning is cleared only after the admin changes the
-- working prompt or suggestion heading so the conflict is gone. Extraction stays.
-- Objective items in a mixed batch are stamped onto their detected section.
-- A sectioned item saves to that section's paper. An item with no section still
-- uses the batch paper, so objective-only imports are unchanged.
-- Incomplete paper identity (null exam body, examination or country) is guarded
-- on new writes. Existing rows are not rewritten, and an update that does not
-- change identity is allowed even when an older duplicate remains.

comment on table public.theory_suggested_solutions is
  'Imported suggested answers. extracted_content is immutable. Approval records a review of the suggestion. It does not create a rubric, and it is not questions.model_answer. Publication must not copy an approved suggestion into questions.model_answer unless a later explicit publication step says so.';

-- ---------------------------------------------------------------------------
-- Scope comparison. Same words as the extractor: individual versus nation.
-- ---------------------------------------------------------------------------

create or replace function public.theory_import_scope_mismatch(p_tree jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select (
        bool_or(coalesce(node.prompt, '') ~* '\mindividual\M')
        and bool_or(coalesce(node.suggestion #>> '{blocks,0,text}', '') ~* '\mnation\M')
      )
      or (
        bool_or(coalesce(node.prompt, '') ~* '\mnation\M')
        and bool_or(coalesce(node.suggestion #>> '{blocks,0,text}', '') ~* '\mindividual\M')
      )
    from public.theory_import_nodes(p_tree) node
  ), false);
$$;

create or replace function public.theory_import_scope_text(p_tree jsonb)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select string_agg(
      coalesce(node.prompt, '') || E'\n' || coalesce(node.suggestion #>> '{blocks,0,text}', ''),
      E'\n' order by node.depth, node.display_order, node.stable_key
    )
    from public.theory_import_nodes(p_tree) node
  ), '');
$$;

revoke all on function public.theory_import_scope_mismatch(jsonb) from public, anon, authenticated;
revoke all on function public.theory_import_scope_text(jsonb) from public, anon, authenticated;

create or replace function public.import_item_paper_id(p_batch_id uuid, p_section_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_section_id is not null then (
      select section.exam_paper_id
      from public.import_batch_sections section
      where section.id = p_section_id
        and section.batch_id = p_batch_id
    )
    else (
      select batch.exam_paper_id
      from public.import_batches batch
      where batch.id = p_batch_id
    )
  end;
$$;

revoke all on function public.import_item_paper_id(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Paper identity for rows the existing index does not cover.
-- Existing duplicates stay. A later edit that keeps the same identity still works.
-- ---------------------------------------------------------------------------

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
     and new.country_code is not distinct from old.country_code then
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
  ) then
    raise exception 'PAPER_IDENTITY_DUPLICATE' using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists exam_papers_reject_duplicate_identity_trg on public.exam_papers;
create trigger exam_papers_reject_duplicate_identity_trg
  before insert or update on public.exam_papers
  for each row execute function public.exam_papers_reject_duplicate_identity();

-- ---------------------------------------------------------------------------
-- Mixed batches: objective rows belong to the detected objective section.
-- ---------------------------------------------------------------------------

create or replace function public.admin_attach_objective_import_section(
  p_batch_id uuid,
  p_ordinal integer,
  p_sequences integer[]
)
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid;
  v_section_id uuid;
  v_sequence integer;
  v_item public.import_batch_items%rowtype;
  v_count integer := 0;
begin
  if p_batch_id is null or p_ordinal is null or p_ordinal < 1 or p_sequences is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  v_uid := public.theory_import_require_owner(p_batch_id);
  perform 1 from public.import_batches where id = p_batch_id for update;
  select id into v_section_id
  from public.import_batch_sections
  where batch_id = p_batch_id and ordinal = p_ordinal and kind = 'objective';
  if v_section_id is null then
    raise exception 'IMPORT_SECTION_REQUIRED' using errcode = '23514';
  end if;

  foreach v_sequence in array p_sequences loop
    select * into v_item
    from public.import_batch_items
    where batch_id = p_batch_id and sequence = v_sequence
    for update;
    if not found then
      raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_item.item_kind = 'theory' then
      raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
    end if;
    if v_item.section_id is not null and v_item.section_id is distinct from v_section_id then
      raise exception 'IMPORT_SECTION_LOCKED' using errcode = '55000';
    end if;
    if v_item.section_id is not distinct from v_section_id and v_item.item_kind = 'objective' then
      continue;
    end if;
    perform public.theory_import_open_write();
    update public.import_batch_items
    set section_id = v_section_id,
        item_kind = 'objective',
        updated_by = v_uid,
        updated_at = now()
    where id = v_item.id;
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid, 'import_attach_objective_section', 'import_batches', p_batch_id,
      jsonb_build_object('sectionId', v_section_id, 'ordinal', p_ordinal, 'items', v_count)
    );
  end if;
  return v_count;
end;
$$;

revoke all on function public.admin_attach_objective_import_section(uuid, integer, integer[]) from public, anon;
grant execute on function public.admin_attach_objective_import_section(uuid, integer, integer[]) to authenticated;

-- Stamp objective rows already staged against the only objective section in their batch.
select set_config('eps.import_item_internal', '1', true);
select set_config('eps.theory_import_internal', '1', true);
update public.import_batch_items item
set item_kind = 'objective',
    section_id = section.id
from public.import_batch_sections section
where item.batch_id = section.batch_id
  and section.kind = 'objective'
  and item.section_id is null
  and item.item_kind is distinct from 'theory'
  and (
    select count(*)
    from public.import_batch_sections other
    where other.batch_id = item.batch_id
      and other.kind = 'objective'
  ) = 1;

-- ---------------------------------------------------------------------------
-- Objective save follows the item section when one is stamped.
-- Items with no section keep using import_batches.exam_paper_id.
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
begin
  if not public.admin_has_permission('content.edit') then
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

  perform 1 from public.exam_papers where id = v_paper_id for update;

  select exists (
    select 1 from public.exam_paper_questions
    where paper_id = v_paper_id and question_id = v_qid
  ) into v_on_paper;

  if not v_on_paper then
    if v_item.source_number is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions where paper_id = v_paper_id;
    else
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions
      where paper_id = v_paper_id and source_number < v_item.source_number;
    end if;

    set constraints public.exam_paper_questions_display_order_key deferred;
    update public.exam_paper_questions
    set display_order = display_order + 1
    where paper_id = v_paper_id and display_order >= v_order;

    perform public.admin_save_exam_paper_question(jsonb_build_object(
      'paper_id', v_paper_id,
      'question_id', v_qid,
      'source_number', v_item.source_number,
      'source_label', nullif(trim(v_working ->> 'sourceLabel'), ''),
      'display_order', v_order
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

create or replace function public.admin_save_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb,
  p_answer_confirmed boolean,
  p_acknowledge_warnings text[] default null,
  p_duplicate_decision text default null,
  p_linked_question_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_paper_id uuid;
  v_status public.question_status;
  v_extracted text;
  v_selected text;
  v_confirmed boolean;
  v_event text;
  v_ready boolean;
  v_qid uuid;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_i integer := 0;
  v_correct text;
  v_content_valid boolean := false;
  v_bank_current boolean := false;
  v_checked timestamptz;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind = 'theory' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found or v_batch.created_by <> v_uid then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  v_paper_id := public.import_item_paper_id(v_batch.id, v_item.section_id);

  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  v_checked := v_item.updated_at;

  if v_item.review_state = 'saved' and v_item.saved_question_id is not null then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if v_status is distinct from 'draft' then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'pending' where id = p_item_id;
    select updated_at into v_checked from public.import_batch_items where id = p_item_id;
  end if;

  v_extracted := upper(coalesce(v_item.extracted #>> '{answer,label}', ''));
  v_selected := upper(coalesce(nullif(trim(p_working ->> 'correctOptionLabel'), ''), ''));
  if v_selected <> '' and v_selected is distinct from v_extracted then
    v_confirmed := true;
    v_event := 'answer_confirmed';
  else
    v_confirmed := coalesce(p_answer_confirmed, false);
    v_event := case when v_confirmed then 'answer_confirmed' else 'correction' end;
  end if;

  perform public.admin_update_import_batch_item(
    p_item_id,
    v_checked,
    p_working,
    'pending',
    p_duplicate_decision,
    p_linked_question_id,
    v_confirmed,
    v_event,
    null,
    p_acknowledge_warnings
  );

  select * into v_item from public.import_batch_items where id = p_item_id;

  v_ready := v_item.review_state <> 'excluded'
    and v_item.answer_confirmed
    and v_paper_id is not null
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
      where (
        w ->> 'severity' = 'error'
        or (
          w ->> 'severity' = 'warning'
          and (w ->> 'code' = 'missing_explanation' or coalesce(w ->> 'code', '') like 'explanation_%')
        )
      )
      and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
    )
    and (
      jsonb_array_length(coalesce(v_item.duplicate_matches, '[]'::jsonb)) = 0
      or (
        v_item.duplicate_decision = 'new'
        or (v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is not null)
      )
    )
    and nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is not null;

  if v_ready and v_item.saved_question_id is null then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'approved' where id = p_item_id;
    v_qid := public.admin_save_import_batch_item(p_item_id);
  elsif v_item.saved_question_id is not null and v_item.duplicate_decision is distinct from 'link_existing' then
    v_correct := nullif(trim(v_item.working ->> 'correctOptionLabel'), '');
    for v_opt in select * from jsonb_array_elements(coalesce(v_item.working -> 'options', '[]'::jsonb)) loop
      v_i := v_i + 1;
      v_options := v_options || jsonb_build_array(jsonb_build_object(
        'option_label', v_opt ->> 'label',
        'option_text', v_opt ->> 'text',
        'is_correct', (upper(coalesce(v_opt ->> 'label', '')) = upper(coalesce(v_correct, ''))),
        'display_order', v_i
      ));
    end loop;
    v_content_valid := v_correct is not null
      and v_i between 2 and 8
      and (select count(*) from jsonb_array_elements(v_options) o where coalesce((o ->> 'is_correct')::boolean, false)) = 1
      and nullif(trim(v_item.working ->> 'questionText'), '') is not null;
    if v_content_valid then
      v_qid := public.admin_save_question(jsonb_build_object(
        'id', v_item.saved_question_id,
        'subject_id', (select subject_id from public.exam_papers where id = v_paper_id),
        'topic_id', nullif(v_item.working ->> 'topicId', ''),
        'question_type', 'objective',
        'question_text', trim(v_item.working ->> 'questionText'),
        'year', (select year from public.exam_papers where id = v_paper_id),
        'source', v_batch.source_filename,
        'difficulty', nullif(v_item.working ->> 'difficulty', ''),
        'explanation', nullif(trim(v_item.working ->> 'explanation'), ''),
        'status', 'draft',
        'options', v_options
      ));
      v_bank_current := v_qid is not null;
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    if v_ready and v_bank_current then
      update public.import_batch_items
      set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
      where id = p_item_id;
    else
      update public.import_batch_items
      set review_state = 'pending',
          review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
          )),
          updated_by = v_uid,
          updated_at = now()
      where id = p_item_id;
    end if;
  elsif not v_ready then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items
    set review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
        )),
        updated_by = v_uid,
        updated_at = now()
    where id = p_item_id and review_state <> 'excluded';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id;
  return jsonb_build_object(
    'updatedAt', v_item.updated_at,
    'reviewState', v_item.review_state,
    'answerConfirmed', v_item.answer_confirmed,
    'savedQuestionId', v_item.saved_question_id,
    'resolvedWarnings', coalesce(v_item.resolved_warnings, '[]'::jsonb),
    'explanation', v_item.working ->> 'explanation',
    'held', v_item.review_state = 'pending'
      and coalesce(v_item.review_history -> (jsonb_array_length(v_item.review_history) - 1) ->> 'kind', '') = 'held'
  );
end;
$$;

revoke all on function public.admin_save_import_item(uuid, timestamptz, jsonb, boolean, text[], text, uuid) from public, anon;
grant execute on function public.admin_save_import_item(uuid, timestamptz, jsonb, boolean, text[], text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Theory correction drops a stale scope resolution when the conflict returns.
-- It does not record a resolution by itself.
-- ---------------------------------------------------------------------------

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
  v_resolved jsonb;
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
  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  if public.theory_import_scope_mismatch(v_working) then
    select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_resolved
    from jsonb_array_elements(v_resolved) elem
    where elem <> to_jsonb('prompt_answer_scope_mismatch'::text);
  end if;
  v_state := case
    when v_item.saved_question_id is null and v_item.review_state = 'approved' then 'pending'
    else v_item.review_state
  end;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = v_working,
      resolved_warnings = v_resolved,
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

revoke all on function public.admin_correct_theory_import_item(uuid, timestamptz, jsonb) from public, anon;
grant execute on function public.admin_correct_theory_import_item(uuid, timestamptz, jsonb) to authenticated;

create or replace function public.admin_record_theory_scope_correction(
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
  v_resolved jsonb;
  v_updated timestamptz;
begin
  if p_item_id is null or p_expected_updated_at is null then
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
  if not exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) warning
    where warning ->> 'code' = 'prompt_answer_scope_mismatch'
  ) then
    return v_item.updated_at;
  end if;
  if public.theory_import_scope_text(v_item.extracted) = public.theory_import_scope_text(v_item.working) then
    raise exception 'THEORY_SCOPE_UNCHANGED' using errcode = '23514';
  end if;
  if public.theory_import_scope_mismatch(v_item.working) then
    raise exception 'THEORY_SCOPE_STILL_PRESENT' using errcode = '23514';
  end if;

  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  if not v_resolved @> jsonb_build_array('prompt_answer_scope_mismatch'::text) then
    v_resolved := v_resolved || jsonb_build_array('prompt_answer_scope_mismatch'::text);
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set resolved_warnings = v_resolved,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'scope_corrected'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_scope_corrected', 'import_batch_items', p_item_id,
    jsonb_build_object('preservedExtraction', true)
  );
  return v_updated;
end;
$$;

comment on function public.admin_record_theory_scope_correction(uuid, timestamptz) is
  'Records an explicit working-copy correction of an individual/nation scope conflict. Does not change extracted JSON and does not write questions.model_answer.';

revoke all on function public.admin_record_theory_scope_correction(uuid, timestamptz) from public, anon;
grant execute on function public.admin_record_theory_scope_correction(uuid, timestamptz) to authenticated;

-- Save still requires the recorded resolution. A live conflict blocks save even if that record is stale.
create or replace function public.admin_commit_theory_import_item(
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
  v_item public.import_batch_items%rowtype;
begin
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) warning
    where warning ->> 'code' = 'prompt_answer_scope_mismatch'
  ) and (
    public.theory_import_scope_mismatch(v_item.working)
    or not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array('prompt_answer_scope_mismatch'::text)
  ) then
    raise exception 'THEORY_SCOPE_UNRESOLVED' using errcode = '23514';
  end if;
  return public.admin_save_theory_import_item(p_item_id, p_expected_updated_at);
end;
$$;

revoke all on function public.admin_commit_theory_import_item(uuid, timestamptz) from public, anon;
grant execute on function public.admin_commit_theory_import_item(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Reset an unsaved theory item. Saved bank questions are refused.
-- ---------------------------------------------------------------------------

create or replace function public.admin_reset_theory_import_item(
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
  v_working jsonb;
  v_updated timestamptz;
begin
  if p_item_id is null or p_expected_updated_at is null then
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
  if v_item.saved_question_id is not null or v_item.review_state = 'saved' then
    raise exception 'THEORY_RESET_SAVED' using errcode = '55000';
  end if;
  if v_item.review_state = 'excluded' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;

  v_working := public.theory_import_strip_control(v_item.extracted);
  v_working := jsonb_set(
    jsonb_set(v_working, '{approvals}', '{}'::jsonb, true),
    '{rubric}',
    '[]'::jsonb,
    true
  );
  v_working := v_working - 'rubricApproval';

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = v_working,
      resolved_warnings = '[]'::jsonb,
      review_state = 'pending',
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'reset_extracted'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'theory_import_reset_item', 'import_batch_items', p_item_id,
    jsonb_build_object('batchId', v_item.batch_id, 'sourceNumber', v_item.source_number, 'bankUntouched', true)
  );
  return v_updated;
end;
$$;

revoke all on function public.admin_reset_theory_import_item(uuid, timestamptz) from public, anon;
grant execute on function public.admin_reset_theory_import_item(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Remove a theory staging item. Bank deletion is explicit and uses the
-- existing keep rules against the section paper.
-- ---------------------------------------------------------------------------

create or replace function public.admin_remove_theory_import_item(
  p_item_id uuid,
  p_delete_draft boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_paper_id uuid;
  v_reason text;
  v_qid uuid;
  v_deleted boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;

  v_paper_id := public.import_item_paper_id(v_batch.id, v_item.section_id);
  v_qid := v_item.saved_question_id;
  if v_qid is not null then
    perform 1 from public.questions where id = v_qid for update;
  end if;
  v_reason := public.import_question_keep_reason(v_qid, v_batch.id, v_paper_id, false);

  perform public.theory_import_open_write();
  delete from public.import_batch_items where id = p_item_id;

  if p_delete_draft and v_reason is null and v_qid is not null then
    if v_paper_id is not null and exists (
      select 1 from public.exam_paper_questions
      where paper_id = v_paper_id and question_id = v_qid
    ) then
      perform public.admin_remove_exam_paper_question(v_paper_id, v_qid);
    end if;
    delete from public.questions where id = v_qid and status = 'draft';
    if not found then
      raise exception 'IMPORT_DELETE_BLOCKED' using errcode = 'P0001';
    end if;
    v_deleted := true;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'theory_import_remove_item',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'batchId', v_batch.id,
      'sourceNumber', v_item.source_number,
      'filename', v_batch.source_filename,
      'questionId', v_qid,
      'deletedDraft', v_deleted,
      'keepReason', v_reason,
      'preview', left(coalesce(v_item.working ->> 'prompt', ''), 140)
    )
  );

  return jsonb_build_object('removedItemId', p_item_id, 'deletedDraft', v_deleted, 'keepReason', v_reason);
end;
$$;

revoke all on function public.admin_remove_theory_import_item(uuid, boolean) from public, anon;
grant execute on function public.admin_remove_theory_import_item(uuid, boolean) to authenticated;

-- Preview and whole-batch removal follow the section paper and can delete theory rows.
create or replace function public.admin_preview_import_removal(p_batch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_reason text;
  v_linked boolean;
  v_paper_id uuid;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;

  for v_row in
    select * from public.import_batch_items where batch_id = p_batch_id order by sequence
  loop
    v_linked := v_row.duplicate_decision = 'link_existing' or (
      v_row.saved_question_id is null and v_row.linked_question_id is not null
    );
    v_paper_id := public.import_item_paper_id(p_batch_id, v_row.section_id);
    v_reason := public.import_question_keep_reason(
      coalesce(v_row.saved_question_id, case when v_linked then v_row.linked_question_id else null end),
      p_batch_id,
      v_paper_id,
      v_linked and coalesce(v_row.saved_question_id, v_row.linked_question_id) is not null
    );
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'itemId', v_row.id,
      'sourceNumber', v_row.source_number,
      'sequence', v_row.sequence,
      'preview', left(coalesce(nullif(v_row.working ->> 'questionText', ''), v_row.working ->> 'prompt', ''), 140),
      'questionId', coalesce(v_row.saved_question_id, v_row.linked_question_id),
      'disposition', case
        when v_reason is null and v_row.saved_question_id is not null then 'delete_draft'
        else 'remove_item'
      end,
      'reason', v_reason
    ));
  end loop;

  return jsonb_build_object(
    'batchId', v_batch.id,
    'filename', v_batch.source_filename,
    'storagePath', v_batch.storage_path,
    'itemCount', jsonb_array_length(v_items),
    'items', v_items
  );
end;
$$;

revoke all on function public.admin_preview_import_removal(uuid) from public, anon;
grant execute on function public.admin_preview_import_removal(uuid) to authenticated;

create or replace function public.admin_remove_import_batch(
  p_batch_id uuid,
  p_delete_drafts boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_row record;
  v_reason text;
  v_linked boolean;
  v_qid uuid;
  v_paper_id uuid;
  v_deleted uuid[] := '{}';
  v_kept jsonb := '[]'::jsonb;
  v_removed integer := 0;
  v_path text;
  v_doomed jsonb := '[]'::jsonb;
  v_entry jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.status = 'abandoned' then
    raise exception 'IMPORT_BATCH_ALREADY_REMOVED' using errcode = 'P0001';
  end if;

  for v_row in
    select * from public.import_batch_items where batch_id = p_batch_id order by sequence for update
  loop
    v_removed := v_removed + 1;
    v_linked := v_row.duplicate_decision = 'link_existing';
    v_qid := case when v_linked then v_row.linked_question_id else v_row.saved_question_id end;
    v_paper_id := public.import_item_paper_id(p_batch_id, v_row.section_id);
    if v_qid is not null then
      perform 1 from public.questions where id = v_qid for update;
    end if;
    v_reason := public.import_question_keep_reason(v_qid, v_batch.id, v_paper_id, v_linked and v_qid is not null);

    if p_delete_drafts and v_reason is null and v_row.saved_question_id is not null then
      v_doomed := v_doomed || jsonb_build_array(jsonb_build_object(
        'questionId', v_row.saved_question_id,
        'paperId', v_paper_id
      ));
    elsif v_qid is not null then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object(
        'questionId', v_qid,
        'sourceNumber', v_row.source_number,
        'reason', coalesce(v_reason, 'not_saved_here')
      ));
    end if;
  end loop;

  v_path := v_batch.storage_path;
  perform public.theory_import_open_write();
  delete from public.import_batch_items where batch_id = p_batch_id;

  for v_entry in select value from jsonb_array_elements(v_doomed) loop
    v_qid := (v_entry ->> 'questionId')::uuid;
    v_paper_id := nullif(v_entry ->> 'paperId', '')::uuid;
    if v_paper_id is not null and exists (
      select 1 from public.exam_paper_questions
      where paper_id = v_paper_id and question_id = v_qid
    ) then
      perform public.admin_remove_exam_paper_question(v_paper_id, v_qid);
    end if;
    delete from public.questions where id = v_qid and status = 'draft';
    if not found then
      raise exception 'IMPORT_DELETE_BLOCKED' using errcode = 'P0001';
    end if;
    v_deleted := v_deleted || v_qid;
  end loop;

  update public.import_batches
  set status = 'abandoned', storage_path = null, updated_at = now()
  where id = p_batch_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_remove_batch',
    'import_batches',
    p_batch_id,
    jsonb_build_object(
      'filename', v_batch.source_filename,
      'sha256', v_batch.source_sha256,
      'removedItems', v_removed,
      'deletedQuestions', to_jsonb(v_deleted),
      'keptQuestions', v_kept,
      'storagePath', v_path
    )
  );

  return jsonb_build_object(
    'batchId', p_batch_id,
    'storagePath', v_path,
    'removedItems', v_removed,
    'deletedQuestions', to_jsonb(v_deleted),
    'keptQuestions', v_kept
  );
end;
$$;

revoke all on function public.admin_remove_import_batch(uuid, boolean) from public, anon;
grant execute on function public.admin_remove_import_batch(uuid, boolean) to authenticated;
 