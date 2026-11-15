-- Align import_batch_has_blocking_warnings with staff save gates:
-- unresolved explanation mismatch / displacement warnings (severity = warning)
-- must block confirmation, save, and publication. missing_explanation stays optional.
--
-- Also allow part-only theory trees with an empty root prompt when leaf parts exist.
-- Bank question_text still needs usable wording via theory_import_bank_prompt.

CREATE OR REPLACE FUNCTION public.import_batch_has_blocking_warnings(p_warnings jsonb, p_resolved jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where coalesce(w ->> 'code', '') is distinct from 'missing_answer_candidate'
      and not coalesce(p_resolved, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
      and (
        w ->> 'severity' = 'error'
        or (
          w ->> 'severity' = 'warning'
          and coalesce(w ->> 'code', '') like 'explanation_%'
          and coalesce(w ->> 'code', '') is distinct from 'missing_explanation'
        )
      )
  );
$function$;

COMMENT ON FUNCTION public.import_batch_has_blocking_warnings(jsonb, jsonb) IS
  'True when unresolved error warnings remain, or unresolved explanation mismatch/displacement warnings remain. missing_answer_candidate and missing_explanation do not block.';

-- Bank listing / publication prompt: root wording, else first meaningful part prompt.
CREATE OR REPLACE FUNCTION public.theory_import_bank_prompt(p_tree jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
declare
  v_root text := nullif(trim(coalesce(p_tree ->> 'prompt', '')), '');
  v_label text := nullif(trim(coalesce(p_tree ->> 'sourceLabel', '')), '');
  v_part record;
  v_text text;
begin
  if v_root is not null
     and (v_label is null or v_root is distinct from v_label)
     and v_root !~ '^\d{1,3}[.)]?$' then
    return v_root;
  end if;

  for v_part in
    select prompt, source_label
    from public.theory_import_nodes(p_tree) node
    where node.depth > 0
    order by node.depth, node.display_order
  loop
    v_text := nullif(trim(coalesce(v_part.prompt, '')), '');
    if v_text is null then
      continue;
    end if;
    if v_part.source_label is not null and v_text = trim(v_part.source_label) then
      continue;
    end if;
    if v_text ~ '^\d{1,3}[.)]?$' then
      continue;
    end if;
    return v_text;
  end loop;

  return coalesce(v_root, v_label, '');
end;
$function$;

REVOKE ALL ON FUNCTION public.theory_import_bank_prompt(jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.theory_import_bank_prompt(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.theory_import_validate_tree(p_tree jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
declare
  v_root text;
  v_parts jsonb;
begin
  if jsonb_typeof(p_tree) <> 'object' then
    raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
  end if;

  v_root := nullif(trim(coalesce(p_tree ->> 'prompt', '')), '');
  v_parts := coalesce(p_tree -> 'parts', '[]'::jsonb);

  -- Empty root is allowed when the source is part-only and parts carry the prompts.
  if v_root is null then
    if jsonb_typeof(v_parts) <> 'array' or jsonb_array_length(v_parts) < 1 then
      raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
    end if;
  end if;

  if p_tree ? 'suggestion' then
    perform public.theory_import_validate_suggestion(p_tree -> 'suggestion');
  end if;
  perform public.theory_import_part_signature(v_parts, null);
end;
$function$;

COMMENT ON FUNCTION public.theory_import_validate_tree(jsonb) IS
  'Validates a theory import tree. Root prompt may be empty when at least one part exists.';

-- Use bank prompt fallback when root is empty (part-only source).
CREATE OR REPLACE FUNCTION public.admin_save_theory_import_item(p_item_id uuid, p_expected_updated_at timestamp with time zone)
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
$function$



