-- Align exam_paper_readiness content blockers with exam_paper_publication_check,
-- and gate admin_set_exam_paper_status publishing on publication_check (same as
-- admin_publish_exam_paper). Draft status alone is no longer treated as a
-- content “attention” blocker — drafts are promoted during publish.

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
  v_ai_theory boolean := false;
  v_pub jsonb;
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

  -- Content blockers match exam_paper_publication_check.problems (not draft status).
  v_pub := public.exam_paper_publication_check(p_paper_id);
  select coalesce(jsonb_array_length(v_pub -> 'problems'), 0)::integer,
         coalesce(
           (
             select jsonb_agg(prob ->> 'questionId')
             from jsonb_array_elements(coalesce(v_pub -> 'problems', '[]'::jsonb)) prob
           ),
           '[]'::jsonb
         )
    into v_ineligible, v_attention;

  if v_ineligible > 0 then v_issues := array_append(v_issues, 'ineligible_questions'); end if;
  v_referenced := public.exam_paper_is_referenced(p_paper_id);

  return jsonb_build_object(
    'ready', cardinality(v_missing) = 0 and cardinality(array_remove(v_issues, 'confirm_questions')) = 0,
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

comment on function public.exam_paper_readiness(uuid) is
  'Paper readiness summary. Content attention IDs match exam_paper_publication_check problems; draft status alone is not an attention blocker. ready ignores confirm_questions so staff can confirm and publish.';

create or replace function public.admin_set_exam_paper_status(
  p_paper_id uuid,
  p_status public.question_status,
  p_confirm_questions boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_before public.exam_papers%rowtype;
  v_check jsonb;
  v_action text;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_before from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_status = v_before.status then raise exception 'PAPER_STATUS_UNCHANGED' using errcode = '22023'; end if;
  if p_status = 'published' or v_before.status = 'published' then
    if not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;
  end if;
  if p_status = 'published' and v_before.expected_question_count is null and p_confirm_questions then
    update public.exam_papers set questions_confirmed = true where id = p_paper_id;
  end if;
  if p_status = 'published' then
    -- Same content gate as admin_publish_exam_paper / the admin banner.
    v_check := public.exam_paper_publication_check(p_paper_id);
    if not coalesce((v_check ->> 'publishable')::boolean, false) then
      raise exception 'PAPER_NOT_READY:%', v_check::text using errcode = '23514';
    end if;
    -- publishable ignores confirm_questions; staff must still confirm when required.
    if coalesce(v_check -> 'paperIssues', '[]'::jsonb) ? 'confirm_questions'
       and not coalesce((select questions_confirmed from public.exam_papers where id = p_paper_id), false)
    then
      raise exception 'PAPER_NOT_READY:%', v_check::text using errcode = '23514';
    end if;
  end if;

  update public.exam_papers set status = p_status, updated_by = v_uid where id = p_paper_id;
  v_action := case
    when p_status = 'published' then 'publish_exam_paper'
    when p_status = 'archived' then 'archive_exam_paper'
    when v_before.status = 'published' then 'withdraw_exam_paper'
    else 'restore_exam_paper'
  end;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', p_paper_id, jsonb_build_object('previousStatus', v_before.status, 'status', p_status));
  return p_paper_id;
end;
$$;

revoke all on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) to authenticated;

comment on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) is
  'Set paper status. Publishing uses exam_paper_publication_check (same readiness rules as admin_publish_exam_paper).';
