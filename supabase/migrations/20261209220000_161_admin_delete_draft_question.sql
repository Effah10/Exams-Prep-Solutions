-- 161: Permanent delete for unused draft bank questions (content.delete).

create or replace function public.draft_question_delete_usages(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_usages jsonb := '[]'::jsonb;
  v_row record;
begin
  if p_question_id is null then
    return v_usages;
  end if;

  for v_row in
    select
      p.id,
      coalesce(nullif(btrim(p.title), ''), 'Untitled paper') as title,
      p.status::text as status
    from public.exam_paper_questions epq
    join public.exam_papers p on p.id = epq.paper_id
    where epq.question_id = p_question_id
    order by p.title, p.id
  loop
    v_usages := v_usages || jsonb_build_array(jsonb_build_object(
      'kind', 'exam_paper',
      'id', v_row.id,
      'title', v_row.title,
      'status', v_row.status,
      'action', case when v_row.status = 'draft' then 'remove_draft_paper_link' else 'withdraw_published' end
    ));
  end loop;

  for v_row in
    select
      i.id,
      b.status::text as batch_status,
      coalesce(
        nullif(left(btrim(coalesce(i.working ->> 'questionText', i.working ->> 'prompt', '')), ''), 140),
        b.source_filename,
        'Import item'
      ) as title
    from public.import_batch_items i
    join public.import_batches b on b.id = i.batch_id
    where i.saved_question_id = p_question_id
       or i.linked_question_id = p_question_id
    order by i.batch_id, i.sequence
  loop
    v_usages := v_usages || jsonb_build_array(jsonb_build_object(
      'kind', 'import_item',
      'id', v_row.id,
      'title', v_row.title,
      'status', v_row.batch_status,
      'action', 'remove_draft_paper_link'
    ));
  end loop;

  for v_row in
    select
      ea.id,
      ea.status::text as status,
      coalesce(nullif(btrim(e.title), ''), 'Student attempt') as title
    from public.attempt_questions aq
    join public.exam_attempts ea on ea.id = aq.attempt_id
    left join public.exams e on e.id = ea.exam_id
    where aq.question_id = p_question_id
    order by ea.started_at desc nulls last, ea.id
    limit 50
  loop
    v_usages := v_usages || jsonb_build_array(jsonb_build_object(
      'kind', 'attempt',
      'id', v_row.id,
      'title', v_row.title,
      'status', v_row.status,
      'action', 'retain_history'
    ));
  end loop;

  for v_row in
    select
      e.id,
      coalesce(nullif(btrim(e.title), ''), 'Exam') as title,
      case when e.is_published then 'published' else 'draft' end as status
    from public.exam_questions eq
    join public.exams e on e.id = eq.exam_id
    where eq.question_id = p_question_id
    order by e.title, e.id
  loop
    v_usages := v_usages || jsonb_build_array(jsonb_build_object(
      'kind', 'exam',
      'id', v_row.id,
      'title', v_row.title,
      'status', v_row.status,
      'action', 'retain_history'
    ));
  end loop;

  return v_usages;
end;
$$;

revoke all on function public.draft_question_delete_usages(uuid) from public, anon, authenticated;

create or replace function public.admin_preview_draft_question_delete(p_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q public.questions%rowtype;
  v_usages jsonb;
  v_preview text;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_question_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select * into v_q from public.questions where id = p_question_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_q.status is distinct from 'draft' then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_draft',
      'status', v_q.status::text
    );
  end if;

  v_usages := public.draft_question_delete_usages(p_question_id);
  if coalesce(jsonb_array_length(v_usages), 0) > 0 then
    return jsonb_build_object('ok', false, 'error', 'in_use', 'usages', v_usages);
  end if;

  v_preview := left(btrim(coalesce(v_q.question_text, '')), 140);
  if v_preview = '' then
    v_preview := 'Draft question';
  end if;

  return jsonb_build_object(
    'ok', true,
    'question', jsonb_build_object(
      'id', v_q.id,
      'preview', v_preview,
      'status', v_q.status::text,
      'questionType', v_q.question_type::text,
      'version', v_q.version
    )
  );
end;
$$;

revoke all on function public.admin_preview_draft_question_delete(uuid) from public, anon;
grant execute on function public.admin_preview_draft_question_delete(uuid) to authenticated;

create or replace function public.admin_confirm_draft_question_delete(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_uid uuid := auth.uid();
  v_q public.questions%rowtype;
  v_usages jsonb;
  v_deleted uuid;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_question_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select * into v_q from public.questions where id = p_question_id for update;
  if not found then
    return jsonb_build_object('ok', true, 'alreadyDeleted', true, 'questionId', p_question_id);
  end if;
  if v_q.status is distinct from 'draft' then
    return jsonb_build_object('ok', false, 'error', 'not_draft', 'status', v_q.status::text);
  end if;

  v_usages := public.draft_question_delete_usages(p_question_id);
  if coalesce(jsonb_array_length(v_usages), 0) > 0 then
    return jsonb_build_object('ok', false, 'error', 'in_use', 'usages', v_usages);
  end if;

  delete from public.questions q
  where q.id = p_question_id
    and q.status = 'draft'
  returning q.id into v_deleted;

  if v_deleted is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  perform public.admin_write_audit(
    v_uid,
    'delete_draft_question',
    'questions',
    v_deleted,
    jsonb_build_object(
      'questionType', v_q.question_type,
      'subjectId', v_q.subject_id,
      'topicId', v_q.topic_id,
      'version', v_q.version,
      'preview', left(btrim(coalesce(v_q.question_text, '')), 140)
    )
  );

  return jsonb_build_object('ok', true, 'questionId', v_deleted);
end;
$$;

revoke all on function public.admin_confirm_draft_question_delete(uuid) from public, anon;
grant execute on function public.admin_confirm_draft_question_delete(uuid) to authenticated;

comment on function public.admin_preview_draft_question_delete(uuid) is
  'Preview permanent delete of an unused draft question. Requires content.delete.';
comment on function public.admin_confirm_draft_question_delete(uuid) is
  'Permanently deletes a draft question with no paper, import, attempt or exam links. Requires content.delete.';