-- Block publishing theory questions whose parts still look like marking-point
-- lists under a capped “N ways/reasons” parent. Staff must collapse them into
-- the guide or confirm Keep as separate (sentinel on model_answer).
-- Same rule as the admin review panel / diagnosePaperPublishBlockers helper.

create or replace function public.theory_question_has_ambiguous_answer_shaped_parts(p_question_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_model text;
  v_parent record;
  v_child_count integer;
  v_answer_like integer;
  v_parent_prompt text;
  v_keep_sentinel text;
begin
  select coalesce(q.model_answer, '') into v_model
  from public.questions q
  where q.id = p_question_id;
  if not found then
    return false;
  end if;

  for v_parent in
    select p.id,
           p.stable_key,
           coalesce(nullif(trim(p.prompt), ''), '') as prompt
    from public.theory_question_parts p
    where p.question_id = p_question_id
      and exists (
        select 1
        from public.theory_question_parts c
        where c.question_id = p_question_id
          and c.stable_key like p.stable_key || '/%'
          and c.stable_key !~ (replace(p.stable_key, '/', '\/') || '\/[^/]+\/')
      )
  loop
    v_parent_prompt := v_parent.prompt;
    if v_parent_prompt !~* '\m((any[[:space:]]+)?(one|two|three|four|five|six|seven|eight|[0-9]+)[[:space:]]+(distinct[[:space:]]+)?(justified[[:space:]]+)?(reasons?|ways?|factors?|points?|functions?|uses?|effects?|causes?|advantages?|disadvantages?|benefits?|characteristics?|features?|methods?|measures?|problems?|solutions?|examples?))\M' then
      continue;
    end if;

    v_keep_sentinel := '[[eps:structure:keep:' || lower(replace(v_parent.stable_key, '/', '.')) || ']]';
    if position(v_keep_sentinel in v_model) > 0 then
      continue;
    end if;

    select count(*)::integer,
           count(*) filter (
             where coalesce(c.prompt, '') !~* '\?$'
               and coalesce(c.prompt, '') !~* '^\s*(what|which|who|where|when|why|how|state|explain|describe|define|list|name|give|write|calculate|determine|derive|draw|sketch|compare|contrast|distinguish|differentiate|justify|highlight|discuss|outline|mention|identify|show|prove|find|evaluate|suggest)\M'
               and length(trim(coalesce(c.prompt, ''))) between 12 and 220
           )::integer
      into v_child_count, v_answer_like
    from public.theory_question_parts c
    where c.question_id = p_question_id
      and c.stable_key like v_parent.stable_key || '/%'
      and c.stable_key !~ (replace(v_parent.stable_key, '/', '\/') || '\/[^/]+\/');

    if v_child_count >= 2 and v_answer_like >= 2 then
      return true;
    end if;
  end loop;

  return false;
end;
$function$;

revoke all on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) from public, anon;
grant execute on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) to authenticated;

comment on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) is
  'True when theory children look like answer lists under a capped ways/reasons parent and staff has not confirmed Keep as separate.';

create or replace function public.exam_paper_publication_check(p_paper_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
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
  v_ai_theory boolean := false;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;
  v_ai_theory := coalesce(v_paper.ai_theory_marking, false);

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
    elsif v_row.question_type = 'theory' then
      if not public.theory_question_is_deliverable(v_row.question_id) then
        v_reasons := array_append(v_reasons, 'unusable_prompt');
      end if;
      if public.theory_question_has_ambiguous_answer_shaped_parts(v_row.question_id) then
        v_reasons := array_append(v_reasons, 'ambiguous_prompt_structure');
      end if;
      if not v_ai_theory and v_paper.paper_type is distinct from 'theory' then
        if nullif(trim(v_row.model_answer), '') is null then
          v_reasons := array_append(v_reasons, 'missing_model_answer');
        end if;
        if not exists (select 1 from public.theory_marking_points m where m.question_id = v_row.question_id) then
          v_reasons := array_append(v_reasons, 'missing_marking_points');
        end if;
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
    'aiTheoryMarking', v_ai_theory,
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

comment on function public.exam_paper_publication_check(uuid) is
  'Publication readiness. AI theory marking may omit manual guides; deliverability, ambiguous answer-shaped parts, and unresolved warnings still block.';
