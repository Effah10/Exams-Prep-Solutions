create function public.import_item_has_exclusion_reason(p_history jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select coalesce((
    select e.value ->> 'kind' = 'excluded'
      and nullif(btrim(e.value ->> 'note'), '') is not null
      and nullif(e.value ->> 'by', '') is not null
    from jsonb_array_elements(coalesce(p_history, '[]'::jsonb)) with ordinality e(value, position)
    where e.value ->> 'kind' in ('excluded', 'restored')
    order by e.position desc limit 1
  ), false);
$$;

create function public.exam_paper_import_blockers(p_paper_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'batchId', b.id, 'itemId', i.id, 'number', coalesce(i.source_number, i.sequence),
    'kind', coalesce(i.item_kind, 'objective'), 'reason', case
      when i.review_state = 'excluded' then 'exclusion_reason'
      when i.review_state = 'saved' then 'not_attached'
      else 'pending' end
  ) order by b.id, i.sequence, i.id), '[]'::jsonb)
  from public.exam_papers p
  join public.import_batches b on b.exam_paper_id = p.id or exists (
    select 1 from public.import_batch_sections section
    where section.batch_id = b.id and section.exam_paper_id = p.id
  )
  join public.import_batch_items i on i.batch_id = b.id
  left join public.import_batch_sections s on s.id = i.section_id
  where p.id = p_paper_id
    and b.document_role is distinct from 'answers'
    and (s.exam_paper_id = p.id or (s.exam_paper_id is null and b.exam_paper_id = p.id
      and (p.paper_type = 'mixed' or p.paper_type::text = coalesce(i.item_kind, 'objective'))))
    and not (
      (i.review_state = 'excluded' and public.import_item_has_exclusion_reason(i.review_history))
      or (i.review_state = 'saved' and exists (
        select 1 from public.exam_paper_questions q
        where q.paper_id = p.id and q.question_id = coalesce(i.saved_question_id, i.linked_question_id)
      ))
    );
$$;

alter function public.exam_paper_publication_check(uuid) rename to exam_paper_content_publication_check;
revoke all on function public.exam_paper_content_publication_check(uuid) from public, anon, authenticated;

create function public.exam_paper_publication_check(p_paper_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb := public.exam_paper_content_publication_check(p_paper_id);
  blockers jsonb;
begin
  if result is null then return null; end if;
  blockers := case when result ->> 'status' = 'published' then '[]'::jsonb
    else public.exam_paper_import_blockers(p_paper_id) end;
  return result || jsonb_build_object('importBlockers', blockers, 'publishable',
    (result ->> 'publishable')::boolean and jsonb_array_length(blockers) = 0);
end;
$$;

create function public.guard_import_item_exclusion_reason()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.review_state = 'excluded'
     and (tg_op = 'INSERT' or old.review_state is distinct from new.review_state
       or old.review_history is distinct from new.review_history)
     and not public.import_item_has_exclusion_reason(new.review_history) then
    raise exception 'IMPORT_EXCLUSION_REASON_REQUIRED' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger import_item_exclusion_reason
before insert or update of review_state, review_history on public.import_batch_items
for each row execute function public.guard_import_item_exclusion_reason();

create function public.guard_exam_paper_import_publication()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  blockers jsonb;
begin
  if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then
    return new;
  end if;

  -- Stabilise the predicates, including inserts. NOWAIT avoids lock-order
  -- inversions with item saves and makes a concurrent write a retryable UI conflict.
  begin
    lock table public.import_batches, public.import_batch_sections,
      public.import_batch_items, public.exam_paper_questions in share mode nowait;
  exception when lock_not_available then
    raise exception 'PAPER_CHANGED_DURING_PUBLISH' using errcode = 'P0001';
  end;
  blockers := public.exam_paper_import_blockers(new.id);
  if jsonb_array_length(blockers) > 0 then
    raise exception 'PAPER_NOT_READY: %', jsonb_build_object('importBlockers', blockers) using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger exam_paper_import_publication
before insert or update of status on public.exam_papers
for each row execute function public.guard_exam_paper_import_publication();

revoke all on function public.exam_paper_publication_check(uuid),
  public.exam_paper_import_blockers(uuid),
  public.guard_exam_paper_import_publication() from public, anon, authenticated;

create or replace function public.admin_publish_import_paper(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_batch public.import_batches%rowtype;
  v_paper public.exam_papers%rowtype;
  v_issues jsonb := '[]'::jsonb;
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
  if not public.admin_can_view_import_batch(v_batch.id) then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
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

  v_result := public.admin_publish_exam_paper(v_batch.exam_paper_id, false);
  if coalesce((v_result ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', true, 'paperId', v_batch.exam_paper_id, 'issues', '[]'::jsonb);
  end if;

  -- Translate the shared check into the batch issue list the Import Centre already shows.
  v_check := v_result -> 'check';
  for v_problem in select * from jsonb_array_elements(coalesce(v_check -> 'importBlockers', '[]'::jsonb)) loop
    v_issues := v_issues || jsonb_build_array(v_problem || jsonb_build_object('code', 'needs_review'));
  end loop;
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


