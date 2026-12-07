-- 030: One publication service for Exam Papers and the Import Centre. Requires 021-029.
-- Does not change 021-029. 027-029 are already applied; this file is the next one.
--
-- Before this, exam_paper_readiness treated every unpublished member as ineligible, so a paper
-- of reviewed drafts reported each of its questions as needing attention and could only be
-- published by opening and publishing every question first. Readiness keeps that meaning,
-- because a published paper is only available while its questions are published. What changes
-- is that a draft is no longer confused with a broken question, and publication publishes the
-- eligible drafts and the paper in one transaction.
--
-- exam_paper_publication_check reports, per question, why it cannot be published. A valid draft
-- is listed separately as awaiting publication, not as a problem. Answer confirmation and
-- unresolved import warnings are checked here, so both entry points enforce them.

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
  elsif v_paper.expected_question_count is null and v_member_count > 0 and not v_paper.questions_confirmed then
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
    else
      if nullif(trim(v_row.model_answer), '') is null then
        v_reasons := array_append(v_reasons, 'missing_model_answer');
      end if;
      if not exists (select 1 from public.theory_marking_points m where m.question_id = v_row.question_id) then
        v_reasons := array_append(v_reasons, 'missing_marking_points');
      end if;
    end if;

    -- A question that came from an import still needs its answer confirmed and its
    -- blocking warnings resolved, whichever screen the publisher is standing on.
    if exists (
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

create or replace function public.admin_exam_paper_publication_check(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_permission('content.view') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return public.exam_paper_publication_check(p_paper_id);
end;
$$;

revoke all on function public.admin_exam_paper_publication_check(uuid) from public, anon;
grant execute on function public.admin_exam_paper_publication_check(uuid) to authenticated;

-- The single publication action. Exam Papers and the Import Centre both call this.
-- Locks are taken before any validation, so a concurrent review cannot change the
-- content or confirmation this call decides on. A failed check writes nothing.
--
-- Lock order matches the applied review writes (028/029): import_batch_items, then
-- questions, then exam_papers. Within each table the rows are taken by id. Taking the
-- paper last means a concurrent save that already holds an item cannot deadlock
-- against this call. If membership or a newly attached import item appears after the
-- first snapshot, the call aborts without writing so the publisher can retry.
create or replace function public.admin_publish_exam_paper(
  p_paper_id uuid,
  p_confirm_questions boolean default false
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
  v_check jsonb;
  v_members uuid[];
  v_members_now uuid[];
  v_item_ids uuid[];
  v_published uuid[] := '{}';
begin
  if not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select coalesce(array_agg(question_id order by question_id), '{}'::uuid[])
    into v_members
  from public.exam_paper_questions
  where paper_id = p_paper_id;

  select coalesce(array_agg(id order by id), '{}'::uuid[])
    into v_item_ids
  from public.import_batch_items
  where saved_question_id = any(v_members);

  perform 1
  from public.import_batch_items i
  where i.id = any(v_item_ids)
  order by i.id
  for update;

  perform 1
  from public.questions q
  where q.id = any(v_members)
  order by q.id
  for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;

  -- 022 takes the paper lock before it adds or removes members. Under that lock the
  -- set of questions is stable. If it changed since the unlocked read, nothing has
  -- been promoted yet; abort rather than locking extra rows after the paper.
  select coalesce(array_agg(question_id order by question_id), '{}'::uuid[])
    into v_members_now
  from public.exam_paper_questions
  where paper_id = p_paper_id;
  if v_members_now is distinct from v_members
     or exists (
       select 1 from public.import_batch_items
       where saved_question_id = any(v_members)
         and not (id = any(v_item_ids))
     )
  then
    raise exception 'PAPER_CHANGED_DURING_PUBLISH' using errcode = '40001';
  end if;

  if v_paper.status = 'published' then
    return jsonb_build_object('ok', false, 'reason', 'already_published', 'check', public.exam_paper_publication_check(p_paper_id));
  end if;
  if v_paper.status = 'archived' then
    return jsonb_build_object('ok', false, 'reason', 'paper_archived', 'check', public.exam_paper_publication_check(p_paper_id));
  end if;

  -- Question text, options, explanations and import confirmation/warnings are all
  -- behind the locks above. The check therefore sees the same rows the promotion
  -- would write.
  v_check := public.exam_paper_publication_check(p_paper_id);
  if not coalesce((v_check ->> 'publishable')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'not_publishable', 'check', v_check);
  end if;

  with promoted as (
    update public.questions q
    set status = 'published', version = q.version + 1
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
      and epq.question_id = q.id
      and q.status = 'draft'
    returning q.id
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into v_published from promoted;

  -- Readiness stays the authoritative gate, and it is checked inside this call after the
  -- drafts above have been promoted. Anything it rejects rolls the promotion back with it.
  perform public.admin_set_exam_paper_status(p_paper_id, 'published', coalesce(p_confirm_questions, false));

  if cardinality(v_published) > 0 then
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid,
      'publish_exam_paper_questions',
      'exam_papers',
      p_paper_id,
      jsonb_build_object('questionIds', to_jsonb(v_published), 'count', cardinality(v_published))
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'paperId', p_paper_id,
    'publishedQuestions', to_jsonb(v_published),
    'check', public.exam_paper_publication_check(p_paper_id)
  );
end;
$$;

revoke all on function public.admin_publish_exam_paper(uuid, boolean) from public, anon;
grant execute on function public.admin_publish_exam_paper(uuid, boolean) to authenticated;

-- The Import Centre publishes through the same service. The only check it still owns is
-- that every item the batch did not exclude actually reached the paper; everything about
-- the questions and the paper itself comes from the shared check, so both entry points
-- apply one set of rules and report the same reasons.
create or replace function public.admin_publish_import_paper(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_batch public.import_batches%rowtype;
  v_paper public.exam_papers%rowtype;
  v_issues jsonb := '[]'::jsonb;
  v_row record;
  v_result jsonb;
  v_check jsonb;
  v_problem jsonb;
  v_reason text;
begin
  if not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- Same order as a concurrent item save: the items first, then the batch. The paper
  -- lock is left to admin_publish_exam_paper so this entry point cannot invert that order.
  perform 1
  from public.import_batch_items i
  where i.batch_id = p_batch_id
  order by i.id
  for update;

  select * into v_batch from public.import_batches where id = p_batch_id for update;
  if not found then raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_batch.created_by <> v_uid then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if v_batch.exam_paper_id is null then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'paper_required')));
  end if;
  select * into v_paper from public.exam_papers where id = v_batch.exam_paper_id;
  if not found then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'paper_required')));
  end if;
  if v_paper.status = 'published' then
    return jsonb_build_object('ok', false, 'issues', jsonb_build_array(jsonb_build_object('code', 'already_published')));
  end if;

  -- An item still in review has no question on the paper yet, so the shared check cannot
  -- see it. That is the one thing this entry point knows and the paper does not.
  for v_row in
    select i.source_number, i.sequence
    from public.import_batch_items i
    where i.batch_id = p_batch_id
      and i.review_state not in ('saved', 'excluded')
    order by i.sequence
  loop
    v_issues := v_issues || jsonb_build_array(jsonb_build_object(
      'code', 'needs_review', 'number', coalesce(v_row.source_number, v_row.sequence)
    ));
  end loop;

  if jsonb_array_length(v_issues) > 0 then
    return jsonb_build_object('ok', false, 'issues', v_issues);
  end if;

  v_result := public.admin_publish_exam_paper(v_batch.exam_paper_id, false);
  if coalesce((v_result ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', true, 'paperId', v_batch.exam_paper_id, 'issues', '[]'::jsonb);
  end if;

  -- Translate the shared check into the batch issue list the Import Centre already shows.
  v_check := v_result -> 'check';
  for v_reason in select jsonb_array_elements_text(coalesce(v_check -> 'missingDetails', '[]'::jsonb)) loop
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', v_reason));
  end loop;
  for v_reason in select jsonb_array_elements_text(coalesce(v_check -> 'paperIssues', '[]'::jsonb)) loop
    if v_reason = 'question_count_mismatch' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object(
        'code', 'count',
        'expected', v_check -> 'expectedQuestionCount',
        'actual', v_check -> 'memberCount'
      ));
    elsif v_reason <> 'confirm_questions' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', v_reason));
    end if;
  end loop;
  for v_problem in select * from jsonb_array_elements(coalesce(v_check -> 'problems', '[]'::jsonb)) loop
    v_reason := v_problem -> 'reasons' ->> 0;
    v_issues := v_issues || jsonb_build_array(jsonb_build_object(
      'code', case v_reason
        when 'missing_explanation' then 'explanation'
        when 'answer_unconfirmed' then 'unconfirmed'
        when 'needs_review' then 'needs_review'
        when 'archived_question' then 'not_publishable'
        else 'question_problem'
      end,
      'number', coalesce(v_problem -> 'sourceNumber', v_problem -> 'displayOrder')
    ));
  end loop;
  if jsonb_array_length(v_issues) = 0 then
    v_issues := jsonb_build_array(jsonb_build_object('code', coalesce(v_result ->> 'reason', 'not_ready')));
  end if;
  return jsonb_build_object('ok', false, 'issues', v_issues);
end;
$$;

revoke all on function public.admin_publish_import_paper(uuid) from public, anon;
grant execute on function public.admin_publish_import_paper(uuid) to authenticated;

comment on function public.exam_paper_publication_check(uuid) is
  'Why a paper cannot be published yet. A valid draft is listed in draftQuestionIds, not as a problem. Readiness still requires published members, because it also governs availability after publication.';
comment on function public.admin_publish_exam_paper(uuid, boolean) is
  'Publishes the eligible draft questions and the paper in one transaction. Requires content.publish. Shared by Exam Papers and the Import Centre. Locks import_batch_items, then questions, then exam_papers before validating, so a concurrent review cannot change the rows this call decides on.';
