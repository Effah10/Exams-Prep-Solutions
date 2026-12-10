-- 162: Fix draft-question delete usage preview.
-- nullif() arguments were reversed, so left(..., 140) was compared as an integer
-- against an empty string and raised 22P02 on every preview/confirm.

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
        nullif(left(btrim(coalesce(i.working ->> 'questionText', i.working ->> 'prompt', '')), 140), ''),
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
