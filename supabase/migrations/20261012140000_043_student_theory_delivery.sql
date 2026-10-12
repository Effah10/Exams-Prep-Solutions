-- 043: Theory Past Paper delivery. Requires 042 and the theory import hardening migration.
-- Does not edit applied migrations.
--
-- A theory paper publishes only when delivery settings are explicit: duration, membership,
-- expected question count, the question-selection rule, and a usable prompt on every
-- answerable node. Missing values stay missing. "Answer all" is never assumed.
-- Model answers, suggested solutions and marking guides are not delivery requirements
-- and are not copied into a student attempt.
--
-- A started attempt freezes prompts, original numbers, nested parts, explicit marks and
-- the paper's delivery settings. Students save one response per answerable node.
-- Submission records answered and unanswered counts and leaves scores null.

-- ---------------------------------------------------------------------------
-- Delivery settings
-- ---------------------------------------------------------------------------

comment on column public.exam_papers.question_selection_rule is
  'Explicit delivery rule. NULL means unset. Imports and publication must not infer it. answer_all is the only rule this delivery accepts.';

create or replace function public.theory_question_is_deliverable(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.questions q
    where q.id = p_question_id
      and q.question_type = 'theory'
      and (
        (
          not exists (select 1 from public.theory_question_parts p where p.question_id = q.id)
          and nullif(trim(q.question_text), '') is not null
        )
        or exists (
          select 1
          from public.theory_question_parts leaf
          where leaf.question_id = q.id
            and nullif(trim(leaf.prompt), '') is not null
            and not exists (
              select 1 from public.theory_question_parts child
              where child.question_id = leaf.question_id
                and child.parent_part_id = leaf.id
            )
        )
      )
  );
$$;

revoke all on function public.theory_question_is_deliverable(uuid) from public, anon, authenticated;

create or replace function public.theory_delivery_nodes(p_question_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (select 1 from public.theory_question_parts p where p.question_id = p_question_id) then
      jsonb_build_array(jsonb_build_object(
        'key', '',
        'parentKey', null,
        'label', null,
        'prompt', q.question_text,
        'marks', null,
        'answerable', true,
        'depth', 0,
        'displayOrder', 1
      ))
    else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'key', part.stable_key,
        'parentKey', parent.stable_key,
        'label', part.source_label,
        'prompt', part.prompt,
        'marks', part.marks,
        'answerable', not exists (
          select 1 from public.theory_question_parts child
          where child.question_id = part.question_id and child.parent_part_id = part.id
        ),
        'depth', array_length(string_to_array(part.stable_key, '/'), 1),
        'displayOrder', part.display_order
      ) order by part.stable_key, part.display_order), '[]'::jsonb)
      from public.theory_question_parts part
      left join public.theory_question_parts parent on parent.id = part.parent_part_id
      where part.question_id = q.id
    )
  end
  from public.questions q
  where q.id = p_question_id;
$$;

revoke all on function public.theory_delivery_nodes(uuid) from public, anon, authenticated;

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
    elsif v_paper.question_selection_rule is distinct from 'answer_all' then
      v_issues := array_append(v_issues, 'unsupported_selection_rule');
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
    elsif v_paper.question_selection_rule is distinct from 'answer_all' then
      v_issues := array_append(v_issues, 'unsupported_selection_rule');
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
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_subject is null or not exists (select 1 from public.subjects where id = v_subject) then
    raise exception 'SUBJECT_REQUIRED' using errcode = '22023';
  end if;
  if payload ? 'question_selection_rule' and v_rule is not null and v_rule is distinct from 'answer_all' then
    raise exception 'THEORY_SELECTION_RULE_UNSUPPORTED' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.exam_papers (
      subject_id, title, exam_body, examination, year, paper_number, paper_type, session,
      country_code, duration_minutes, instructions, expected_question_count, question_selection_rule,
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
      updated_by = v_uid
    where id = v_id returning id into v_saved;
    v_action := 'update_exam_paper';
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', v_saved, jsonb_build_object('subjectId', v_subject));
  return v_saved;
exception
  when unique_violation then
    raise exception 'PAPER_DUPLICATE' using errcode = '23505';
end;
$$;

-- ---------------------------------------------------------------------------
-- Frozen theory responses. One row per attempt question. Node text lives in JSON.
-- ---------------------------------------------------------------------------

alter table public.attempt_questions
  alter column maximum_marks drop not null;

alter table public.attempt_questions
  drop constraint if exists attempt_questions_maximum_marks_check;

alter table public.attempt_questions
  add constraint attempt_questions_maximum_marks_check
  check (maximum_marks is null or maximum_marks > 0);

comment on column public.attempt_questions.maximum_marks is
  'Explicit question total when the paper supplied one. NULL means marks were not configured. Objective attempts still store 1.';

alter table public.attempt_answers
  add column theory_responses jsonb not null default '{}'::jsonb;

alter table public.attempt_answers
  add constraint attempt_answers_theory_responses_object
  check (jsonb_typeof(theory_responses) = 'object');

comment on column public.attempt_answers.theory_responses is
  'Map of frozen answerable-node key to {text, revision}. Blank text is unanswered. Contains no marking guide or suggestion.';

create or replace function public.attempt_answers_protect_theory()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
begin
  select ea.status into v_status
  from public.attempt_questions aq
  join public.exam_attempts ea on ea.id = aq.attempt_id
  where aq.id = new.attempt_question_id;

  if v_status is distinct from 'in_progress' then
    raise exception 'THEORY_RESPONSE_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.attempt_answers_protect_theory() from public, anon, authenticated;

create trigger attempt_answers_protect_theory_insert
  before insert on public.attempt_answers
  for each row
  when (new.theory_responses is distinct from '{}'::jsonb)
  execute function public.attempt_answers_protect_theory();

create trigger attempt_answers_protect_theory_update
  before update of theory_responses on public.attempt_answers
  for each row
  when (new.theory_responses is distinct from old.theory_responses)
  execute function public.attempt_answers_protect_theory();

-- ---------------------------------------------------------------------------
-- Capture, close and student payload
-- ---------------------------------------------------------------------------

create or replace function public.student_learning_capture_theory(
  p_attempt_id uuid,
  p_question_id uuid,
  p_display_order integer,
  p_source_number integer,
  p_marks numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
  v_version integer;
  v_topic uuid;
  v_topic_name text;
  v_nodes jsonb;
begin
  perform 1 from public.questions where id = p_question_id for update;
  perform 1 from public.theory_question_parts where question_id = p_question_id order by id for update;

  if not public.theory_question_is_deliverable(p_question_id) then
    raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
  end if;
  if p_marks is not null and p_marks <= 0 then
    raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
  end if;

  select q.question_text, q.version, q.topic_id, t.name
    into v_text, v_version, v_topic, v_topic_name
  from public.questions q
  left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.id = p_question_id;

  v_nodes := public.theory_delivery_nodes(p_question_id);

  insert into public.attempt_questions (attempt_id, question_id, display_order, question_snapshot, maximum_marks)
  values (
    p_attempt_id,
    p_question_id,
    p_display_order,
    jsonb_build_object(
      'questionId', p_question_id,
      'version', v_version,
      'questionType', 'theory',
      'questionText', v_text,
      'topicId', v_topic,
      'topicName', v_topic_name,
      'sourceNumber', p_source_number,
      'marks', p_marks,
      'nodes', v_nodes
    ),
    p_marks
  );
end;
$$;

revoke all on function public.student_learning_capture_theory(uuid, uuid, integer, integer, numeric) from public, anon, authenticated;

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

  if v_answered + v_unanswered < 1 then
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

create or replace function public.student_learning_score(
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
  v_score numeric(8, 2) := 0;
  v_max numeric(8, 2) := 0;
  v_correct integer := 0;
  v_incorrect integer := 0;
  v_unanswered integer := 0;
  v_count integer := 0;
  v_selected text;
  v_key text;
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

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    perform public.student_learning_close_theory(p_attempt_id, p_status, p_reason);
    return;
  end if;

  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  if v_count < 1
     or (select count(*) from public.attempt_questions aq
         join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
         where aq.attempt_id = p_attempt_id) is distinct from v_count
     or coalesce((v_attempt.practice_setup ->> 'actualCount')::integer, -1) is distinct from v_count
  then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.maximum_marks, aq.question_snapshot,
           aa.id as answer_id, aa.selection_snapshot, ak.answer_key_snapshot
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_key := v_row.answer_key_snapshot ->> 'correctOptionId';
    if coalesce(v_row.maximum_marks, 0) <= 0 or v_key is null
       or not exists (
         select 1 from jsonb_array_elements(v_row.question_snapshot -> 'options') opt
         where opt ->> 'id' = v_key
       )
    then
      raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;

    v_max := v_max + v_row.maximum_marks;
    v_selected := nullif(v_row.selection_snapshot ->> 'optionId', '');
    if v_selected is null then
      v_unanswered := v_unanswered + 1;
      if v_row.answer_id is not null then
        update public.attempt_answers
        set is_correct = null, marks_awarded = 0, updated_at = v_now
        where id = v_row.answer_id;
      end if;
    elsif v_selected = v_key then
      v_correct := v_correct + 1;
      v_score := v_score + v_row.maximum_marks;
      update public.attempt_answers
      set is_correct = true, marks_awarded = v_row.maximum_marks, updated_at = v_now
      where id = v_row.answer_id;
    else
      v_incorrect := v_incorrect + 1;
      update public.attempt_answers
      set is_correct = false, marks_awarded = 0, updated_at = v_now
      where id = v_row.answer_id;
    end if;
  end loop;

  update public.exam_attempts
  set status = p_status,
      submitted_at = v_now,
      submission_reason = p_reason,
      objective_score = v_score,
      maximum_score = v_max,
      percentage = round((v_score / v_max) * 100, 2),
      time_used_seconds = greatest(0, floor(extract(epoch from (v_now - started_at)))::integer),
      practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'resultCounts', jsonb_build_object('correct', v_correct, 'incorrect', v_incorrect, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;
end;
$$;

revoke all on function public.student_learning_score(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;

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
  v_complete boolean;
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

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_snapshot,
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
    if coalesce(v_complete, false) then v_answered := v_answered + 1; else v_unanswered := v_unanswered + 1; end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'selection', null,
      'selectionRevision', 0,
      'answeredAt', v_row.answered_at,
      'checkedAt', null,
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
    'counts', jsonb_build_object('answered', v_answered, 'unanswered', v_unanswered),
    'review', null
  );
end;
$$;

revoke all on function public.student_theory_learning_payload(uuid) from public, anon, authenticated;

create or replace function public.student_learning_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_review jsonb := '[]'::jsonb;
  v_row record;
  v_done boolean;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory'
     or coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'theory' then
    return public.student_theory_learning_payload(p_attempt_id);
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', 'objective') is distinct from 'objective' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_done := v_attempt.status in ('submitted', 'auto_submitted');

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_snapshot,
           aa.selection_snapshot, aa.selection_revision, aa.answered_at, aa.checked_at, aa.flagged_at,
           aa.is_correct, aa.marks_awarded,
           case when aa.checked_at is not null or v_done then ak.answer_key_snapshot end as revealed_key,
           (
             q.id is null
             or q.status is distinct from 'published'
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'selection', v_row.selection_snapshot,
      'selectionRevision', coalesce(v_row.selection_revision, 0),
      'answeredAt', v_row.answered_at,
      'checkedAt', v_row.checked_at,
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', case
        when v_row.checked_at is null then null
        else jsonb_build_object(
          'isCorrect', v_row.is_correct,
          'correctOptionId', v_row.revealed_key ->> 'correctOptionId',
          'correctLabel', v_row.revealed_key ->> 'correctLabel',
          'explanation', v_row.revealed_key ->> 'explanation'
        )
      end
    ));

    if v_done then
      v_review := v_review || jsonb_build_array(jsonb_build_object(
        'attemptQuestionId', v_row.attempt_question_id,
        'displayOrder', v_row.display_order,
        'question', v_row.question_snapshot,
        'selection', v_row.selection_snapshot,
        'isCorrect', v_row.is_correct,
        'marksAwarded', v_row.marks_awarded,
        'correctOptionId', v_row.revealed_key ->> 'correctOptionId',
        'correctLabel', v_row.revealed_key ->> 'correctLabel',
        'explanation', v_row.revealed_key ->> 'explanation',
        'contentChanged', v_row.content_changed
      ));
    end if;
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
    'objectiveScore', v_attempt.objective_score,
    'maximumScore', v_attempt.maximum_score,
    'percentage', v_attempt.percentage,
    'questions', v_items,
    'counts', v_attempt.practice_setup -> 'resultCounts',
    'review', case when v_done then v_review else null end
  );
end;
$$;

revoke all on function public.student_learning_payload(uuid) from public, anon, authenticated;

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
       or v_paper.question_selection_rule is distinct from 'answer_all' then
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
      'questionSelectionRule', v_paper.question_selection_rule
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

create or replace function public.student_learning_save_answer(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_selected_option_id uuid,
  p_selection_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_aq public.attempt_questions%rowtype;
  v_option jsonb;
  v_existing public.attempt_answers%rowtype;
  v_selection jsonb;
  v_now timestamptz;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object(
      'closed', true,
      'reason', 'expired',
      'session', public.student_learning_payload(p_attempt_id)
    );
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object(
      'closed', true,
      'reason', 'closed',
      'session', public.student_learning_payload(p_attempt_id)
    );
  end if;
  if coalesce(v_attempt.practice_setup ->> 'feedbackMode', '') is distinct from 'end' then
    raise exception 'LEARNING_USE_CHECK' using errcode = 'P0001';
  end if;
  if p_selection_revision is null or p_selection_revision < 1 or p_selected_option_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select opt into v_option
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'options', '[]'::jsonb)) opt
  where opt ->> 'id' = p_selected_option_id::text
  limit 1;
  if v_option is null then raise exception 'PRACTICE_INVALID_OPTION' using errcode = '22023'; end if;

  v_selection := jsonb_build_object('optionId', v_option ->> 'id', 'label', v_option ->> 'label', 'text', v_option ->> 'text');
  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    if v_existing.checked_at is not null then
      raise exception 'PRACTICE_ANSWER_LOCKED' using errcode = 'P0001';
    end if;
    if p_selection_revision <= coalesce(v_existing.selection_revision, 0) then
      return jsonb_build_object(
        'selection', v_existing.selection_snapshot,
        'selectionRevision', v_existing.selection_revision,
        'ignoredStale', true
      );
    end if;
    update public.attempt_answers
    set selection_snapshot = v_selection,
        selection_revision = p_selection_revision,
        answered_at = v_now,
        updated_at = v_now
    where id = v_existing.id;
  else
    insert into public.attempt_answers (
      attempt_question_id, student_id, selection_snapshot, selection_revision, answered_at
    ) values (
      p_attempt_question_id, v_uid, v_selection, p_selection_revision, v_now
    );
  end if;

  return jsonb_build_object('selection', v_selection, 'selectionRevision', p_selection_revision, 'ignoredStale', false);
end;
$$;

revoke all on function public.student_learning_save_answer(uuid, uuid, uuid, bigint) from public, anon;
grant execute on function public.student_learning_save_answer(uuid, uuid, uuid, bigint) to authenticated;

create or replace function public.student_learning_save_theory_response(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_node_key text,
  p_text text,
  p_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
  v_aq public.attempt_questions%rowtype;
  v_existing public.attempt_answers%rowtype;
  v_now timestamptz;
  v_text text := coalesce(p_text, '');
  v_stored jsonb;
  v_prev bigint;
  v_answerable boolean := false;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper'
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  v_now := clock_timestamp();
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= v_now
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    return jsonb_build_object('closed', true, 'reason', 'expired', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    return jsonb_build_object('closed', true, 'reason', 'closed', 'session', public.student_learning_payload(p_attempt_id));
  end if;
  if p_revision is null or p_revision < 1 or p_node_key is null
     or (p_node_key <> '' and p_node_key !~ '^[a-z0-9][a-z0-9/_-]{0,79}$')
     or char_length(v_text) > 20000 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select * into v_aq from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select coalesce((node ->> 'answerable')::boolean, false)
    into v_answerable
  from jsonb_array_elements(coalesce(v_aq.question_snapshot -> 'nodes', '[]'::jsonb)) node
  where node ->> 'key' = p_node_key
  limit 1;
  if not coalesce(v_answerable, false) then
    raise exception 'THEORY_RESPONSE_NODE' using errcode = '22023';
  end if;

  select * into v_existing from public.attempt_answers where attempt_question_id = p_attempt_question_id for update;
  if found then
    v_prev := coalesce((v_existing.theory_responses -> p_node_key ->> 'revision')::bigint, 0);
    if p_revision <= v_prev then
      return jsonb_build_object(
        'nodeKey', p_node_key,
        'text', coalesce(v_existing.theory_responses -> p_node_key ->> 'text', ''),
        'revision', v_prev,
        'ignoredStale', true
      );
    end if;
    v_stored := coalesce(v_existing.theory_responses, '{}'::jsonb)
      || jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision));
    update public.attempt_answers
    set theory_responses = v_stored,
        answered_at = case when nullif(trim(v_text), '') is null then answered_at else v_now end,
        updated_at = v_now
    where id = v_existing.id;
  else
    v_stored := jsonb_build_object(p_node_key, jsonb_build_object('text', v_text, 'revision', p_revision));
    insert into public.attempt_answers (
      attempt_question_id, student_id, theory_responses, selection_revision, answered_at
    ) values (
      p_attempt_question_id, v_uid, v_stored, 0,
      case when nullif(trim(v_text), '') is null then null else v_now end
    );
  end if;

  return jsonb_build_object('nodeKey', p_node_key, 'text', v_text, 'revision', p_revision, 'ignoredStale', false);
end;
$$;

revoke all on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) from public, anon;
grant execute on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) to authenticated;

create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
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
    'durationMinutes', p.duration_minutes,
    'questionCount', (select count(*) from public.exam_paper_questions epq where epq.paper_id = p.id),
    'startable', public.student_past_paper_reason(p.id) is null,
    'reason', public.student_past_paper_reason(p.id),
    'resumeAttemptId', (
      select ea.id from public.exam_attempts ea
      where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
      order by ea.started_at desc limit 1
    )
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  where p.status = 'published' and p.paper_type in ('objective', 'theory');

  return jsonb_build_object('entitled', public.has_active_entitlement(v_uid), 'papers', v_items);
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

comment on function public.student_exams_catalogue() is
  'Published objective and theory Past Papers. Drafts are excluded. The listing has no prompts, suggestions or marking guides.';

comment on function public.student_start_past_paper(uuid, uuid) is
  'Snapshots a published objective or ready theory paper and starts the admin duration from the database clock.';

comment on function public.student_learning_save_theory_response(uuid, uuid, text, text, bigint) is
  'Upserts one theory response for an answerable node owned by the signed-in student. Stale revisions are ignored.';
