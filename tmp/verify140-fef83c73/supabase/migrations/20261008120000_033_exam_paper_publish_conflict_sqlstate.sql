-- 033: make the deterministic paper-publication race conflict non-retryable.
--
-- Migration 030 correctly aborts before promotion when paper membership changes
-- while publication is acquiring locks. It originally raised SQLSTATE 40001,
-- which marks the whole transaction as automatically retryable to PostgREST.
-- This is an application conflict that requires a fresh review/retry by the
-- administrator, so preserve the message and all publication behaviour while
-- reporting it with the non-retryable PL/pgSQL exception code P0001.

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
    raise exception 'PAPER_CHANGED_DURING_PUBLISH' using errcode = 'P0001';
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

comment on function public.admin_publish_exam_paper(uuid, boolean) is
  'Atomically validates and publishes an exam paper and eligible draft members. Concurrent membership changes raise non-retryable PAPER_CHANGED_DURING_PUBLISH so the administrator can reload and retry.';
