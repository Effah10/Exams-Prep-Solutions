-- Theory paper selection rules and canonical paper marks.
-- 043 remains immutable. answer_all delivery, autosave and objective scoring stay in place.

alter table public.exam_papers
  add column question_selection_config jsonb;

alter table public.exam_papers
  add constraint exam_papers_question_selection_config_object
  check (question_selection_config is null or jsonb_typeof(question_selection_config) = 'object');

comment on column public.exam_papers.question_selection_rule is
  'Delivery discriminator: answer_all, answer_any, or required_plus_any. NULL means the admin has not chosen a rule.';

comment on column public.exam_papers.question_selection_config is
  'Structured rule settings. answer_any stores {count}. required_plus_any stores {requiredQuestionIds, additionalCount}. Never a display sentence.';

alter table public.attempt_questions
  add column selected_for_submission boolean not null default true;

comment on column public.attempt_questions.selected_for_submission is
  'Whether this frozen question is included in submission. Deselecting keeps any typed response. Objective attempts stay selected.';

-- ---------------------------------------------------------------------------
-- Selection-rule problems. Missing rule is reported separately as a missing detail.
-- Membership changes are not rewritten here; callers block publication instead.
-- ---------------------------------------------------------------------------

create or replace function public.exam_paper_selection_issues(p_paper_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_members integer := 0;
  v_member_ids uuid[] := '{}';
  v_rule text;
  v_config jsonb;
  v_count integer;
  v_additional integer;
  v_required uuid[] := '{}';
  v_raw_count integer := 0;
  v_distinct integer := 0;
  v_on_paper integer := 0;
  v_issues text[] := '{}';
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found or v_paper.paper_type is distinct from 'theory' then
    return '{}';
  end if;

  v_rule := nullif(trim(v_paper.question_selection_rule), '');
  if v_rule is null then
    return '{}';
  end if;
  if v_rule not in ('answer_all', 'answer_any', 'required_plus_any') then
    return array['unsupported_selection_rule'];
  end if;

  select count(*)::integer, coalesce(array_agg(epq.question_id), '{}'::uuid[])
    into v_members, v_member_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  v_config := v_paper.question_selection_config;

  if v_rule = 'answer_all' then
    if v_config is not null and v_config <> '{}'::jsonb then
      v_issues := array_append(v_issues, 'selection_config_invalid');
    end if;
    return v_issues;
  end if;

  if v_config is null or jsonb_typeof(v_config) is distinct from 'object' then
    return array['selection_config_invalid'];
  end if;

  if v_rule = 'answer_any' then
    begin
      v_count := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return array['selection_count_invalid'];
    end;
    if v_count is null or v_count < 1 or v_count > v_members then
      v_issues := array_append(v_issues, 'selection_count_invalid');
    end if;
    return v_issues;
  end if;

  if jsonb_typeof(v_config -> 'requiredQuestionIds') is distinct from 'array' then
    return array['selection_required_missing'];
  end if;

  v_raw_count := jsonb_array_length(v_config -> 'requiredQuestionIds');
  begin
    select coalesce(array_agg(value::uuid), '{}'::uuid[])
      into v_required
    from jsonb_array_elements_text(v_config -> 'requiredQuestionIds') as value;
  exception
    when invalid_text_representation then
      return array['selection_required_missing'];
  end;

  if cardinality(v_required) is distinct from v_raw_count or cardinality(v_required) < 1 then
    v_issues := array_append(v_issues, 'selection_required_missing');
  end if;

  select count(distinct required_id)::integer
    into v_distinct
  from unnest(v_required) as required_id;
  if v_distinct is distinct from cardinality(v_required) then
    v_issues := array_append(v_issues, 'selection_required_duplicate');
  end if;

  select count(distinct required_id)::integer
    into v_on_paper
  from unnest(v_required) as required_id
  where required_id = any(v_member_ids);
  if v_on_paper is distinct from v_distinct then
    v_issues := array_append(v_issues, 'selection_required_missing');
  end if;

  begin
    v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
  exception
    when invalid_text_representation then
      v_additional := null;
  end;
  if v_additional is null or v_additional < 1 or v_additional > greatest(v_members - v_on_paper, 0) then
    v_issues := array_append(v_issues, 'selection_additional_invalid');
  end if;
  if coalesce(cardinality(v_required), 0) + coalesce(v_additional, 0) > v_members then
    v_issues := array_append(v_issues, 'selection_total_exceeds');
  end if;
  return v_issues;
end;
$$;

revoke all on function public.exam_paper_selection_issues(uuid) from public, anon, authenticated;

create or replace function public.student_theory_selection_ready(p_attempt_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_config jsonb;
  v_selected integer;
  v_required_total integer;
  v_required_selected integer;
  v_optional_selected integer;
  v_additional integer;
  v_target integer;
begin
  select
    coalesce(paper_snapshot ->> 'questionSelectionRule', 'answer_all'),
    coalesce(paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb)
  into v_rule, v_config
  from public.exam_attempts
  where id = p_attempt_id;
  if not found then
    return false;
  end if;

  select count(*) filter (where selected_for_submission)::integer
    into v_selected
  from public.attempt_questions
  where attempt_id = p_attempt_id;

  if v_rule in ('answer_all', '') then
    return not exists (
      select 1 from public.attempt_questions
      where attempt_id = p_attempt_id and not selected_for_submission
    );
  end if;

  if v_rule = 'answer_any' then
    begin
      v_target := nullif(v_config ->> 'count', '')::integer;
    exception
      when invalid_text_representation then
        return false;
    end;
    return v_target is not null and v_selected = v_target;
  end if;

  if v_rule = 'required_plus_any' then
    begin
      v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
    exception
      when invalid_text_representation then
        return false;
    end;
    select count(*)::integer into v_required_total
    from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb));
    select
      count(*) filter (
        where aq.selected_for_submission
          and aq.question_id::text in (
            select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
          )
      )::integer,
      count(*) filter (
        where aq.selected_for_submission
          and aq.question_id::text not in (
            select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
          )
      )::integer
    into v_required_selected, v_optional_selected
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id;
    return v_additional is not null
      and v_required_selected = v_required_total
      and v_optional_selected = v_additional;
  end if;

  return false;
end;
$$;

revoke all on function public.student_theory_selection_ready(uuid) from public, anon, authenticated;

create or replace function public.attempt_questions_protect_selection()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
begin
  select status into v_status from public.exam_attempts where id = new.attempt_id;
  if v_status is distinct from 'in_progress' then
    raise exception 'THEORY_SELECTION_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.attempt_questions_protect_selection() from public, anon, authenticated;

create trigger attempt_questions_protect_selection
  before update of selected_for_submission on public.attempt_questions
  for each row
  when (new.selected_for_submission is distinct from old.selected_for_submission)
  execute function public.attempt_questions_protect_selection();

create or replace function public.student_learning_set_theory_selection(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_selected boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_rule text;
  v_config jsonb;
  v_required boolean := false;
  v_selected integer;
  v_limit integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_selected is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;
  v_uid := public.student_practice_assert_access();
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id and student_id = v_uid
  for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.learning_mode is distinct from 'past_paper'
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id
  for update;
  if not found then
    raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002';
  end if;

  v_rule := coalesce(v_attempt.paper_snapshot ->> 'questionSelectionRule', 'answer_all');
  v_config := coalesce(v_attempt.paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb);
  if v_rule in ('answer_all', '') then
    raise exception 'THEORY_SELECTION_LOCKED' using errcode = 'P0001';
  end if;

  v_required := v_rule = 'required_plus_any' and v_question.question_id::text in (
    select value from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb))
  );
  if v_required and not p_selected then
    raise exception 'THEORY_SELECTION_REQUIRED' using errcode = 'P0001';
  end if;

  select count(*) filter (where selected_for_submission)::integer
    into v_selected
  from public.attempt_questions
  where attempt_id = p_attempt_id;

  if v_rule = 'answer_any' then
    v_limit := nullif(v_config ->> 'count', '')::integer;
  else
    v_limit := coalesce(jsonb_array_length(v_config -> 'requiredQuestionIds'), 0)
      + coalesce(nullif(v_config ->> 'additionalCount', '')::integer, 0);
  end if;
  if v_limit is null or v_limit < 1 then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;
  if p_selected and not v_question.selected_for_submission and v_selected >= v_limit then
    raise exception 'THEORY_SELECTION_LIMIT' using errcode = 'P0001';
  end if;

  if v_question.selected_for_submission is distinct from p_selected then
    update public.attempt_questions
    set selected_for_submission = p_selected
    where id = v_question.id;
    v_selected := v_selected + case when p_selected then 1 else -1 end;
  end if;

  return jsonb_build_object(
    'selected', p_selected,
    'required', v_required,
    'selectedCount', v_selected,
    'limit', v_limit
  );
end;
$$;

revoke all on function public.student_learning_set_theory_selection(uuid, uuid, boolean) from public, anon;
grant execute on function public.student_learning_set_theory_selection(uuid, uuid, boolean) to authenticated;

create or replace function public.admin_set_exam_paper_question_marks(
  p_paper_id uuid,
  p_question_ids uuid[],
  p_all boolean,
  p_marks numeric,
  p_confirm_overwrite boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.question_status;
  v_targets uuid[];
  v_existing integer;
  v_updated integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_marks is null or p_marks <= 0 or p_marks > 9999.99 then
    raise exception 'PAPER_MARKS_INVALID' using errcode = '22023';
  end if;

  select status into v_status from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if coalesce(p_all, false) then
    select coalesce(array_agg(question_id), '{}'::uuid[])
      into v_targets
    from public.exam_paper_questions
    where paper_id = p_paper_id;
  else
    v_targets := coalesce(p_question_ids, '{}'::uuid[]);
    if cardinality(v_targets) < 1
       or exists (
         select 1 from unnest(v_targets) as wanted
         where not exists (
           select 1 from public.exam_paper_questions epq
           where epq.paper_id = p_paper_id and epq.question_id = wanted
         )
       ) then
      raise exception 'QUESTION_NOT_ON_PAPER' using errcode = 'P0002';
    end if;
  end if;

  if cardinality(v_targets) < 1 then
    raise exception 'QUESTION_NOT_ON_PAPER' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_existing
  from public.exam_paper_questions
  where paper_id = p_paper_id
    and question_id = any(v_targets)
    and marks is not null;

  if v_existing > 0 and not coalesce(p_confirm_overwrite, false) then
    return jsonb_build_object(
      'ok', false,
      'needsOverwrite', true,
      'existingCount', v_existing,
      'targetCount', cardinality(v_targets)
    );
  end if;

  update public.exam_paper_questions
  set marks = p_marks, updated_at = clock_timestamp()
  where paper_id = p_paper_id and question_id = any(v_targets);
  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'ok', true,
    'needsOverwrite', false,
    'existingCount', v_existing,
    'targetCount', cardinality(v_targets),
    'updated', v_updated
  );
end;
$$;

revoke all on function public.admin_set_exam_paper_question_marks(uuid, uuid[], boolean, numeric, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_question_marks(uuid, uuid[], boolean, numeric, boolean) to authenticated;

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

  select count(*)::integer,
         coalesce(min(epq.display_order) = 1 and max(epq.display_order) = count(*), false)
    into v_member_count, v_order_ok
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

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

create or replace function public.exam_paper_publication_check(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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

  select count(*)::integer,
         coalesce(min(epq.display_order) = 1 and max(epq.display_order) = count(*), false)
    into v_member_count, v_order_ok
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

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
      if nullif(trim(v_row.explanation), '') is null then
        v_reasons := array_append(v_reasons, 'missing_explanation');
      end if;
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
$$;

revoke all on function public.exam_paper_publication_check(uuid) from public, anon, authenticated;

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

  if v_id is null then
    insert into public.exam_papers (
      subject_id, title, exam_body, examination, year, paper_number, paper_type, session,
      country_code, duration_minutes, instructions, expected_question_count, question_selection_rule, question_selection_config,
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
      nullif(payload ->> 'duration_minutes', '')::integer,
      nullif(trim(payload ->> 'instructions'), ''),
      nullif(payload ->> 'expected_question_count', '')::integer,
      case when payload ? 'question_selection_rule' then v_rule else null end,
      case when payload ? 'question_selection_rule' then v_stored_config else null end,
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
      duration_minutes = nullif(payload ->> 'duration_minutes', '')::integer,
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
  values (v_uid, v_action, 'exam_papers', v_saved, jsonb_build_object('subjectId', v_subject));
  return v_saved;
exception
  when unique_violation then
    raise exception 'PAPER_DUPLICATE' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_exam_paper(jsonb) from public, anon;

grant execute on function public.admin_save_exam_paper(jsonb) to authenticated;

create or replace function public.student_learning_close_theory(
  p_attempt_id uuid,
  p_status public.attempt_status,
  p_reason public.submission_reason
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_row record;
  v_answered integer := 0;
  v_unanswered integer := 0;
  v_complete boolean;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    return;
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if exists (
    select 1
    from public.attempt_questions aq
    join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
  ) then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  for v_row in
    select aq.question_snapshot, aa.theory_responses
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
      and aq.selected_for_submission
    order by aq.display_order
  loop
    select bool_and(nullif(trim(coalesce(v_row.theory_responses -> (node ->> 'key') ->> 'text', '')), '') is not null)
      into v_complete
    from jsonb_array_elements(coalesce(v_row.question_snapshot -> 'nodes', '[]'::jsonb)) node
    where coalesce((node ->> 'answerable')::boolean, false);

    if coalesce(v_complete, false) then
      v_answered := v_answered + 1;
    else
      v_unanswered := v_unanswered + 1;
    end if;
  end loop;

  if (select count(*) from public.attempt_questions where attempt_id = p_attempt_id) < 1 then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  update public.exam_attempts
  set status = p_status,
      submitted_at = v_now,
      submission_reason = p_reason,
      objective_score = null,
      maximum_score = null,
      percentage = null,
      time_used_seconds = greatest(0, floor(extract(epoch from (v_now - started_at)))::integer),
      practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'resultCounts', jsonb_build_object('answered', v_answered, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;
end;
$$;

revoke all on function public.student_learning_close_theory(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;

create or replace function public.student_theory_learning_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_answered integer := 0;
  v_unanswered integer := 0;
  v_selected integer := 0;
  v_target integer := 0;
  v_complete boolean;
  v_rule text;
  v_config jsonb;
  v_required_ids text[];
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_rule := coalesce(v_attempt.paper_snapshot ->> 'questionSelectionRule', 'answer_all');
  v_config := coalesce(v_attempt.paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb);
  select coalesce(array_agg(value), '{}'::text[])
    into v_required_ids
  from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
  if v_rule = 'answer_any' then
    v_target := coalesce(nullif(v_config ->> 'count', '')::integer, 0);
  elsif v_rule = 'required_plus_any' then
    v_target := coalesce(cardinality(v_required_ids), 0) + coalesce(nullif(v_config ->> 'additionalCount', '')::integer, 0);
  else
    select count(*)::integer into v_target from public.attempt_questions where attempt_id = p_attempt_id;
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_id, aq.selected_for_submission, aq.question_snapshot,
           aa.theory_responses, aa.answered_at, aa.flagged_at,
           (
             q.id is null
             or q.status is distinct from 'published'
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    select bool_and(nullif(trim(coalesce(v_row.theory_responses -> (node ->> 'key') ->> 'text', '')), '') is not null)
      into v_complete
    from jsonb_array_elements(coalesce(v_row.question_snapshot -> 'nodes', '[]'::jsonb)) node
    where coalesce((node ->> 'answerable')::boolean, false);
    if v_row.selected_for_submission then
      v_selected := v_selected + 1;
      if coalesce(v_complete, false) then v_answered := v_answered + 1; else v_unanswered := v_unanswered + 1; end if;
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'selection', null,
      'selectionRevision', 0,
      'answeredAt', v_row.answered_at,
      'checkedAt', null,
      'included', v_row.selected_for_submission,
      'required', v_row.question_id::text = any(v_required_ids),
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', null
    ));
  end loop;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'subjectId', v_attempt.subject_id,
    'mode', v_attempt.mode,
    'learningMode', v_attempt.learning_mode,
    'status', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'expiresAt', v_attempt.expires_at,
    'serverNow', clock_timestamp(),
    'submittedAt', v_attempt.submitted_at,
    'practiceSetup', v_attempt.practice_setup,
    'paper', v_attempt.paper_snapshot,
    'objectiveScore', null,
    'maximumScore', null,
    'percentage', null,
    'questions', v_items,
    'counts', jsonb_build_object('answered', v_answered, 'unanswered', v_unanswered, 'selected', v_selected, 'selectionTarget', v_target),
    'review', null
  );
end;
$$;

revoke all on function public.student_theory_learning_payload(uuid) from public, anon, authenticated;

create or replace function public.student_past_paper_reason(p_paper_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_members integer := 0;
  v_ready integer := 0;
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return 'not_found'; end if;
  if not exists (select 1 from public.subjects s where s.id = v_paper.subject_id and s.is_active) then
    return 'inactive_subject';
  end if;
  if v_paper.status is distinct from 'published' then return 'not_published'; end if;

  if v_paper.paper_type = 'theory' then
    if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;
    if nullif(trim(v_paper.question_selection_rule), '') is null
       or cardinality(public.exam_paper_selection_issues(p_paper_id)) > 0 then
      return 'selection_rule';
    end if;
    if v_paper.expected_question_count is null then return 'incomplete'; end if;

    select count(*)::integer into v_members
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id;
    if v_members < 1 or v_members is distinct from v_paper.expected_question_count then
      return 'incomplete';
    end if;

    select count(*)::integer into v_ready
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    left join public.topics t on t.id = q.topic_id
    where epq.paper_id = p_paper_id
      and q.subject_id = v_paper.subject_id
      and q.status = 'published'
      and q.question_type = 'theory'
      and public.theory_question_is_deliverable(q.id)
      and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active));
    if v_ready is distinct from v_members then return 'not_ready'; end if;
    return null;
  end if;

  if v_paper.paper_type is distinct from 'objective' then return 'unsupported'; end if;
  if v_paper.year is null or v_paper.duration_minutes is null then return 'incomplete'; end if;

  select count(*)::integer into v_members
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  if v_members < 1 then return 'incomplete'; end if;
  if v_paper.expected_question_count is not null and v_members is distinct from v_paper.expected_question_count then
    return 'incomplete';
  end if;

  select count(*)::integer into v_ready
  from public.exam_paper_questions epq
  join public.questions q on q.id = epq.question_id
  left join public.topics t on t.id = q.topic_id
  where epq.paper_id = p_paper_id
    and q.subject_id = v_paper.subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and (q.topic_id is null or (t.subject_id = q.subject_id and t.is_active))
    and nullif(trim(q.explanation), '') is not null
    and (select count(*) from public.question_options o where o.question_id = q.id) >= 2
    and (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct) = 1;

  if v_ready is distinct from v_members then return 'not_ready'; end if;
  return null;
end;
$$;

revoke all on function public.student_past_paper_reason(uuid) from public, anon, authenticated;

create or replace function public.student_start_past_paper(p_paper_id uuid, p_client_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_paper public.exam_papers%rowtype;
  v_reason text;
  v_started timestamptz := clock_timestamp();
  v_attempt uuid;
  v_row record;
  v_order integer := 0;
  v_ids uuid[] := '{}';
  v_ids_now uuid[] := '{}';
  v_type text;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select id into v_existing
  from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return public.student_learning_payload(v_existing);
  end if;

  select array_agg(epq.question_id order by epq.question_id) into v_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_ids := coalesce(v_ids, '{}'::uuid[]);
  perform 1 from public.questions where id = any(v_ids) order by id for update;
  perform 1 from public.theory_question_parts where question_id = any(v_ids) order by id for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(epq.question_id order by epq.question_id), '{}'::uuid[])
    into v_ids_now
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  if v_ids_now is distinct from v_ids then
    raise exception 'LEARNING_PAPER_CHANGED' using errcode = 'P0001';
  end if;

  v_reason := public.student_past_paper_reason(p_paper_id);
  if v_reason is not null then
    raise exception 'LEARNING_PAPER_%', upper(v_reason) using errcode = 'P0002';
  end if;
  v_started := clock_timestamp();
  v_type := case when v_paper.paper_type = 'theory' then 'theory' else 'objective' end;

  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup
  ) values (
    v_uid, v_paper.subject_id, 'practice', 'past_paper', 'in_progress', p_client_request_id,
    v_started, v_started + make_interval(mins => v_paper.duration_minutes), p_paper_id,
    jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', v_paper.paper_type,
      'durationMinutes', v_paper.duration_minutes,
      'instructions', v_paper.instructions,
      'questionCount', cardinality(v_ids),
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_paper.paper_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end,
      'expectedQuestionCount', v_paper.expected_question_count
    ),
    jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', v_type,
      'untimed', false,
      'requestedCount', cardinality(v_ids),
      'actualCount', cardinality(v_ids),
      'availableCount', cardinality(v_ids),
      'durationMinutes', v_paper.duration_minutes,
      'paperId', v_paper.id,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end
    )
  )
  returning id into v_attempt;

  for v_row in
    select epq.question_id, epq.source_number, epq.marks
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    if v_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if v_order is distinct from cardinality(v_ids) then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  if v_type = 'theory' and v_paper.question_selection_rule = 'answer_any' then
    update public.attempt_questions
    set selected_for_submission = false
    where attempt_id = v_attempt;
  elsif v_type = 'theory' and v_paper.question_selection_rule = 'required_plus_any' then
    update public.attempt_questions aq
    set selected_for_submission = aq.question_id::text in (
      select value from jsonb_array_elements_text(coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb))
    )
    where aq.attempt_id = v_attempt;
  end if;

  return public.student_learning_payload(v_attempt);
exception
  when unique_violation then
    select id into v_existing
    from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return public.student_learning_payload(v_existing);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_past_paper(uuid, uuid) from public, anon;

grant execute on function public.student_start_past_paper(uuid, uuid) to authenticated;

create or replace function public.student_learning_submit(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= clock_timestamp()
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory'
     and not public.student_theory_selection_ready(p_attempt_id) then
    raise exception 'THEORY_SELECTION_INCOMPLETE' using errcode = 'P0001';
  end if;
  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_learning_submit(uuid) from public, anon;

grant execute on function public.student_learning_submit(uuid) to authenticated;
