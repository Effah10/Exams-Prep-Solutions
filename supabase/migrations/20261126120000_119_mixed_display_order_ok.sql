-- Mixed papers intentionally place theory after a 250+ band (obj 1..n, theory 251..).
-- The old max(display_order)=count(*) check false-flagged that gap as display_order_gaps.
-- Repair preview/apply renumbers within kind only; source_number and relative staff order stay.

create or replace function public.exam_paper_display_order_ok(p_paper_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper_type text;
  v_total integer;
  v_distinct integer;
  v_obj_count integer;
  v_obj_min integer;
  v_obj_max integer;
  v_thy_count integer;
  v_thy_min integer;
  v_thy_max integer;
begin
  select paper_type::text into v_paper_type from public.exam_papers where id = p_paper_id;
  if not found then
    return false;
  end if;

  select count(*)::integer, count(distinct display_order)::integer
    into v_total, v_distinct
  from public.exam_paper_questions
  where paper_id = p_paper_id;

  if v_total = 0 then
    return true;
  end if;
  if v_total <> v_distinct then
    return false;
  end if;

  if v_paper_type is distinct from 'mixed' then
    return (
      select coalesce(min(display_order) = 1 and max(display_order) = count(*), false)
      from public.exam_paper_questions
      where paper_id = p_paper_id
    );
  end if;

  select count(*)::integer, min(epq.display_order), max(epq.display_order)
    into v_obj_count, v_obj_min, v_obj_max
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  where epq.paper_id = p_paper_id
    and coalesce(
      epq.membership_kind,
      case when q.question_type = 'theory' then 'theory' else 'objective' end
    ) = 'objective';

  select count(*)::integer, min(epq.display_order), max(epq.display_order)
    into v_thy_count, v_thy_min, v_thy_max
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  where epq.paper_id = p_paper_id
    and coalesce(
      epq.membership_kind,
      case when q.question_type = 'theory' then 'theory' else 'objective' end
    ) = 'theory';

  if v_obj_count > 0 and (v_obj_min is distinct from 1 or v_obj_max is distinct from v_obj_count) then
    return false;
  end if;

  if v_thy_count > 0 then
    if (v_thy_max - v_thy_min + 1) is distinct from v_thy_count then
      return false;
    end if;
    if v_obj_count > 0 and v_thy_min <= v_obj_max then
      return false;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.exam_paper_display_order_ok(uuid) from public, anon;
grant execute on function public.exam_paper_display_order_ok(uuid) to authenticated;

comment on function public.exam_paper_display_order_ok(uuid) is
  'True when paper member display_order has no duplicates or within-band gaps. Mixed objective/theory section gap is intentional.';

create or replace function public.admin_exam_paper_order_repair_preview(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_changes jsonb := '[]'::jsonb;
  v_row record;
  v_obj_seq integer := 0;
  v_thy_seq integer := 0;
  v_target integer;
  v_kind text;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then
    return null;
  end if;

  for v_row in
    select epq.question_id,
           epq.display_order,
           epq.source_number,
           coalesce(
             epq.membership_kind,
             case when q.question_type = 'theory' then 'theory' else 'objective' end
           ) as kind
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id
    order by
      case
        when coalesce(
          epq.membership_kind,
          case when q.question_type = 'theory' then 'theory' else 'objective' end
        ) = 'objective' then 0
        else 1
      end,
      epq.display_order,
      epq.source_number nulls last
  loop
    v_kind := v_row.kind;
    if v_paper.paper_type = 'mixed' and v_kind = 'theory' then
      v_thy_seq := v_thy_seq + 1;
      v_target := 250 + v_thy_seq;
    elsif v_paper.paper_type = 'mixed' and v_kind = 'objective' then
      v_obj_seq := v_obj_seq + 1;
      v_target := v_obj_seq;
    else
      v_obj_seq := v_obj_seq + 1;
      v_target := v_obj_seq;
    end if;
    if v_target is distinct from v_row.display_order then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'questionId', v_row.question_id,
        'sourceNumber', v_row.source_number,
        'kind', v_kind,
        'from', v_row.display_order,
        'to', v_target
      ));
    end if;
  end loop;

  return jsonb_build_object(
    'paperId', p_paper_id,
    'needed', jsonb_array_length(v_changes) > 0,
    'changes', v_changes
  );
end;
$$;

revoke all on function public.admin_exam_paper_order_repair_preview(uuid) from public, anon;
grant execute on function public.admin_exam_paper_order_repair_preview(uuid) to authenticated;

create or replace function public.admin_apply_exam_paper_order_repair(p_paper_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_preview jsonb;
  v_change jsonb;
  v_temp integer := 100000;
  v_applied integer := 0;
begin
  if not public.admin_can_contribute_content() then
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

  v_preview := public.admin_exam_paper_order_repair_preview(p_paper_id);
  if v_preview is null or coalesce((v_preview ->> 'needed')::boolean, false) is not true then
    return jsonb_build_object('paperId', p_paper_id, 'applied', 0, 'needed', false);
  end if;

  set constraints public.exam_paper_questions_display_order_key deferred;

  for v_change in
    select value from jsonb_array_elements(coalesce(v_preview -> 'changes', '[]'::jsonb))
  loop
    v_temp := v_temp + 1;
    update public.exam_paper_questions
      set display_order = v_temp
    where paper_id = p_paper_id
      and question_id = (v_change ->> 'questionId')::uuid;
  end loop;

  for v_change in
    select value from jsonb_array_elements(coalesce(v_preview -> 'changes', '[]'::jsonb))
  loop
    update public.exam_paper_questions
      set display_order = (v_change ->> 'to')::integer
    where paper_id = p_paper_id
      and question_id = (v_change ->> 'questionId')::uuid;
    v_applied := v_applied + 1;
  end loop;

  set constraints public.exam_paper_questions_display_order_key immediate;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'repair_exam_paper_order',
    'exam_papers',
    p_paper_id,
    jsonb_build_object('applied', v_applied, 'changes', v_preview -> 'changes')
  );

  return jsonb_build_object('paperId', p_paper_id, 'applied', v_applied, 'needed', true);
end;
$$;

revoke all on function public.admin_apply_exam_paper_order_repair(uuid) from public, anon;
grant execute on function public.admin_apply_exam_paper_order_repair(uuid) to authenticated;

-- Patch readiness order check
create or replace function public.exam_paper_readiness(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_member_count integer;
  v_ineligible integer;
  v_order_ok boolean;
  v_referenced boolean;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
  v_attention jsonb := '[]'::jsonb;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;

  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;
  if v_paper.paper_type = 'theory' then
    if v_paper.expected_question_count is null then
      v_missing := array_append(v_missing, 'expected_question_count');
    end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null then
      v_missing := array_append(v_missing, 'question_selection_rule');
    else
      v_issues := v_issues || public.exam_paper_selection_issues(p_paper_id);
    end if;
  end if;

  select count(*)::integer into v_member_count
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_order_ok := public.exam_paper_display_order_ok(p_paper_id);

  if v_member_count = 0 then
    v_issues := array_append(v_issues, 'no_questions');
  elsif not v_order_ok then
    v_issues := array_append(v_issues, 'display_order_gaps');
  end if;
  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  elsif v_paper.paper_type is distinct from 'theory'
     and v_paper.expected_question_count is null
     and v_member_count > 0
     and not v_paper.questions_confirmed then
    v_issues := array_append(v_issues, 'confirm_questions');
  end if;

  select count(*)::integer,
         coalesce(jsonb_agg(epq.question_id order by epq.display_order), '[]'::jsonb)
    into v_ineligible, v_attention
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  join public.subjects s on s.id = q.subject_id
  left join public.topics t on t.id = q.topic_id
  where epq.paper_id = p_paper_id
    and (
      q.subject_id <> v_paper.subject_id
      or q.status <> 'published'
      or not s.is_active
      or (q.topic_id is not null and not coalesce(t.is_active, false))
      or (v_paper.paper_type = 'objective' and q.question_type <> 'objective')
      or (v_paper.paper_type = 'theory' and q.question_type <> 'theory')
      or v_paper.paper_type = 'practical'
      or (
        q.question_type = 'objective'
        and (
          nullif(trim(q.explanation), '') is null
          or (select count(*) from public.question_options qo where qo.question_id = q.id) < 2
          or (select count(*) from public.question_options qo where qo.question_id = q.id and qo.is_correct) <> 1
        )
      )
      or (
        q.question_type = 'theory'
        and v_paper.paper_type = 'theory'
        and not public.theory_question_is_deliverable(q.id)
      )
      or (
        q.question_type = 'theory'
        and v_paper.paper_type is distinct from 'theory'
        and (
          nullif(trim(q.model_answer), '') is null
          or not exists (select 1 from public.theory_marking_points mp where mp.question_id = q.id)
        )
      )
    );

  if v_ineligible > 0 then v_issues := array_append(v_issues, 'ineligible_questions'); end if;
  v_referenced := public.exam_paper_is_referenced(p_paper_id);

  return jsonb_build_object(
    'ready', cardinality(v_missing) = 0 and cardinality(v_issues) = 0,
    'missingDetails', to_jsonb(v_missing),
    'issues', to_jsonb(v_issues),
    'memberCount', v_member_count,
    'ineligibleCount', v_ineligible,
    'expectedQuestionCount', v_paper.expected_question_count,
    'questionsConfirmed', v_paper.questions_confirmed,
    'referenced', v_referenced,
    'attentionQuestionIds', v_attention,
    'deleteBlocker', case
      when v_paper.status = 'published' then 'published'
      when v_referenced then 'referenced'
      when v_paper.status = 'archived' then 'archived'
      else null
    end
  );
end;
$$;

revoke all on function public.exam_paper_readiness(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.exam_paper_publication_check(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paper public.exam_papers%rowtype;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
  v_member_count integer := 0;
  v_order_ok boolean;
  v_drafts jsonb := '[]'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_row record;
  v_reasons text[];
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;

  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;
  if v_paper.paper_type = 'theory' then
    if v_paper.expected_question_count is null then
      v_missing := array_append(v_missing, 'expected_question_count');
    end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null then
      v_missing := array_append(v_missing, 'question_selection_rule');
    else
      v_issues := v_issues || public.exam_paper_selection_issues(p_paper_id);
    end if;
  end if;

  select count(*)::integer into v_member_count
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_order_ok := public.exam_paper_display_order_ok(p_paper_id);

  if v_member_count = 0 then
    v_issues := array_append(v_issues, 'no_questions');
  elsif not v_order_ok then
    v_issues := array_append(v_issues, 'display_order_gaps');
  end if;
  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  elsif v_paper.paper_type is distinct from 'theory'
     and v_paper.expected_question_count is null
     and v_member_count > 0
     and not v_paper.questions_confirmed then
    v_issues := array_append(v_issues, 'confirm_questions');
  end if;

  for v_row in
    select epq.question_id,
           epq.display_order,
           epq.source_number,
           q.status,
           q.question_type,
           q.subject_id,
           q.explanation,
           q.model_answer,
           s.is_active as subject_active,
           t.is_active as topic_active,
           q.topic_id
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    join public.subjects s on s.id = q.subject_id
    left join public.topics t on t.id = q.topic_id
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    v_reasons := '{}';

    if v_row.subject_id <> v_paper.subject_id then
      v_reasons := array_append(v_reasons, 'subject_mismatch');
    end if;
    if not v_row.subject_active then
      v_reasons := array_append(v_reasons, 'inactive_subject');
    end if;
    if v_row.topic_id is not null and not coalesce(v_row.topic_active, false) then
      v_reasons := array_append(v_reasons, 'inactive_topic');
    end if;
    if (v_paper.paper_type = 'objective' and v_row.question_type <> 'objective')
       or (v_paper.paper_type = 'theory' and v_row.question_type <> 'theory')
       or v_paper.paper_type = 'practical' then
      v_reasons := array_append(v_reasons, 'question_type');
    end if;
    if v_row.status = 'archived' then
      v_reasons := array_append(v_reasons, 'archived_question');
    end if;

    if v_row.question_type = 'objective' then
      if (select count(*) from public.question_options o where o.question_id = v_row.question_id) < 2 then
        v_reasons := array_append(v_reasons, 'option_count');
      end if;
      if (select count(*) from public.question_options o where o.question_id = v_row.question_id and o.is_correct) <> 1 then
        v_reasons := array_append(v_reasons, 'correct_option');
      end if;
    elsif v_row.question_type = 'theory' and v_paper.paper_type = 'theory' then
      if not public.theory_question_is_deliverable(v_row.question_id) then
        v_reasons := array_append(v_reasons, 'unusable_prompt');
      end if;
    else
      if nullif(trim(v_row.model_answer), '') is null then
        v_reasons := array_append(v_reasons, 'missing_model_answer');
      end if;
      if not exists (select 1 from public.theory_marking_points m where m.question_id = v_row.question_id) then
        v_reasons := array_append(v_reasons, 'missing_marking_points');
      end if;
    end if;

    if v_row.question_type is distinct from 'theory' and exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id and not i.answer_confirmed
    ) then
      v_reasons := array_append(v_reasons, 'answer_unconfirmed');
    end if;
    if exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id
        and public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings)
    ) then
      v_reasons := array_append(v_reasons, 'unresolved_warnings');
    end if;
    if exists (
      select 1 from public.import_batch_items i
      where i.saved_question_id = v_row.question_id
        and i.review_state not in ('saved', 'excluded')
    ) then
      v_reasons := array_append(v_reasons, 'needs_review');
    end if;

    if cardinality(v_reasons) > 0 then
      v_problems := v_problems || jsonb_build_array(jsonb_build_object(
        'questionId', v_row.question_id,
        'displayOrder', v_row.display_order,
        'sourceNumber', v_row.source_number,
        'reasons', to_jsonb(v_reasons)
      ));
    elsif v_row.status = 'draft' then
      v_drafts := v_drafts || jsonb_build_array(v_row.question_id);
    end if;
  end loop;

  return jsonb_build_object(
    'paperId', p_paper_id,
    'status', v_paper.status,
    'memberCount', v_member_count,
    'expectedQuestionCount', v_paper.expected_question_count,
    'questionsConfirmed', v_paper.questions_confirmed,
    'missingDetails', to_jsonb(v_missing),
    'paperIssues', to_jsonb(v_issues),
    'draftQuestionIds', v_drafts,
    'problems', v_problems,
    'publishable',
      cardinality(v_missing) = 0
      and cardinality(array_remove(v_issues, 'confirm_questions')) = 0
      and jsonb_array_length(v_problems) = 0
      and v_member_count > 0
  );
end;
$function$;

COMMENT ON FUNCTION public.exam_paper_publication_check(uuid) IS
  'Publication readiness. Explanations are optional; Mixed objective/theory display_order bands are valid.';
