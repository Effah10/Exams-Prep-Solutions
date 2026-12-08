-- Import Centre: hide archived mistakes from history, explain shell-protect
-- reasons, and correct published/reused questions via a new draft revision.

alter table public.import_batches
  add column if not exists history_hidden_at timestamptz;

comment on column public.import_batches.history_hidden_at is
  'When set, the abandoned import is omitted from Import Centre history while bank, paper, answer and audit rows remain.';

create or replace function public.admin_hide_imports_from_history(p_batch_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  results jsonb := '[]'::jsonb;
  hidden_count integer := 0;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for batch_id in select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    select * into b from public.import_batches where id = batch_id for update;
    if b.id is null or b.created_by is distinct from auth.uid() or b.status is distinct from 'abandoned' then
      results := results || jsonb_build_array(jsonb_build_object('id', batch_id, 'outcome', 'skipped'));
      continue;
    end if;
    if b.history_hidden_at is not null then
      results := results || jsonb_build_array(jsonb_build_object('id', batch_id, 'outcome', 'hidden'));
      continue;
    end if;
    update public.import_batches
      set history_hidden_at = now()
      where id = b.id;
    perform public.admin_write_audit(
      auth.uid(),
      'import_hide_from_history',
      'import_batches',
      b.id,
      jsonb_build_object('filename', b.source_filename, 'sha256', b.source_sha256)
    );
    hidden_count := hidden_count + 1;
    results := results || jsonb_build_array(jsonb_build_object('id', batch_id, 'outcome', 'hidden'));
  end loop;

  return jsonb_build_object('hidden', hidden_count, 'outcomes', results);
end;
$$;

revoke all on function public.admin_hide_imports_from_history(uuid[]) from public, anon;
grant execute on function public.admin_hide_imports_from_history(uuid[]) to authenticated;

create or replace function public.admin_cleanup_import_shells(p_batch_ids uuid[], p_confirm boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  outcome text;
  reason text;
  results jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for batch_id in select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    if p_confirm then
      select * into b from public.import_batches where id = batch_id for update;
    else
      select * into b from public.import_batches where id = batch_id;
    end if;

    outcome := 'protected';
    reason := 'unknown';

    if b.id is null then
      reason := 'unknown';
    elsif b.created_by is distinct from auth.uid() then
      reason := 'not_owner';
    elsif b.status is distinct from 'abandoned' then
      reason := 'not_abandoned';
    elsif b.exam_paper_id is not null then
      reason := 'has_paper';
    elsif b.import_group_id is not null then
      reason := 'has_paper';
    elsif b.storage_path is not null then
      reason := 'has_storage';
    elsif b.answer_key is not null or b.answer_match_summary is not null then
      reason := 'has_answers';
    elsif exists (select 1 from public.import_batch_items i where i.batch_id = b.id) then
      reason := 'has_items';
    elsif exists (select 1 from public.import_batch_sections s where s.batch_id = b.id) then
      reason := 'has_sections';
    elsif b.extracted_at is not null or b.completed_at is not null then
      reason := 'has_items';
    else
      outcome := 'eligible';
      reason := null;
      if p_confirm then
        perform public.admin_write_audit(
          auth.uid(),
          'import_delete_abandoned',
          'import_batches',
          b.id,
          jsonb_build_object('filename', b.source_filename, 'sha256', b.source_sha256, 'emptyShell', true)
        );
        delete from public.import_batches where id = b.id;
        outcome := 'deleted';
      end if;
    end if;

    results := results || jsonb_build_array(
      case
        when reason is null then jsonb_build_object('id', batch_id, 'outcome', outcome)
        else jsonb_build_object('id', batch_id, 'outcome', outcome, 'reason', reason)
      end
    );
  end loop;

  return results;
end;
$$;

revoke all on function public.admin_cleanup_import_shells(uuid[], boolean) from public, anon;
grant execute on function public.admin_cleanup_import_shells(uuid[], boolean) to authenticated;

-- Exclude history-hidden abandoned imports from the Import Centre list.
create or replace function public.admin_import_workspace_page(
  p_archived boolean, p_search text, p_subject uuid, p_year integer,
  p_status text, p_paper uuid, p_page integer, p_size integer
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with visible as materialized (
    select id, import_group_id, exam_paper_id, source_filename, status, updated_at, document_role, extracted_at
    from public.import_batches
    where history_hidden_at is null
  ), links as (
    select id batch_id, exam_paper_id paper_id from visible where exam_paper_id is not null
    union
    select s.batch_id, s.exam_paper_id
    from public.import_batch_sections s join visible b on b.id = s.batch_id
    where s.exam_paper_id is not null
  ), group_links as (
    select coalesce(b.import_group_id,b.id) document_group,
          array_agg(distinct l.paper_id order by l.paper_id) paper_ids
    from visible b join links l on l.batch_id = b.id
    group by coalesce(b.import_group_id,b.id)
  ), batches as (
    select b.*, g.paper_ids,
          case when g.paper_ids is not null then 'papers:' || array_to_string(g.paper_ids,',')
                else 'unassigned:' || coalesce(b.import_group_id,b.id)::text end workspace_id
    from visible b left join group_links g on g.document_group = coalesce(b.import_group_id,b.id)
    where (b.status = 'abandoned') = coalesce(p_archived,false)
  ), grouped as (
    select b.workspace_id, b.paper_ids,
          array_agg(b.id order by b.updated_at desc,b.id) batch_ids,
          max(greatest(b.updated_at, items.latest)) updated_at,
          public.import_workspace_lifecycle(array_agg(b.id order by b.updated_at desc,b.id)) as lifecycle,
          string_agg(b.source_filename,' ') filenames,
          exists (
            select 1
            from public.exam_papers p
            where p.id = any(b.paper_ids)
              and p.status = 'published'
          ) as has_published_paper
    from batches b
    left join lateral (
      select max(i.updated_at) latest from public.import_batch_items i where i.batch_id = b.id
    ) items on true
    group by b.workspace_id,b.paper_ids
  ), filtered as (
    select g.* from grouped g
    where (p_paper is null or p_paper = any(g.paper_ids))
      and (
        p_status is null
        or (p_status = 'completed' and g.lifecycle in ('saved_unlinked','saved_linked','published','answers_only'))
        or (p_status = 'in_review' and g.lifecycle in ('in_review','awaiting_extraction'))
        or (p_status = g.lifecycle)
      )
      and (
        (p_subject is null and p_year is null
          and (nullif(btrim(p_search),'') is null or strpos(lower(g.filenames), lower(btrim(p_search))) > 0))
        or exists (
          select 1 from public.exam_papers p
          join public.subjects s on s.id = p.subject_id
          where p.id = any(g.paper_ids)
            and (p_subject is null or p.subject_id = p_subject)
            and (p_year is null or p.year = p_year)
            and (nullif(btrim(p_search),'') is null or strpos(lower(concat_ws(' ',
              g.filenames,s.name,p.title,p.year,p.exam_body,p.examination,p.session,p.country_code,p.paper_type,p.paper_number
            )), lower(btrim(p_search))) > 0)
        )
      )
  ), paging as (select case when p_size in (5,10,20) then p_size else 5 end size), page as (
    select * from filtered order by updated_at desc, workspace_id
    limit (select size from paging) offset (greatest(1, least(coalesce(p_page,1),100000)) - 1) * (select size from paging)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'workspaces', coalesce((select jsonb_agg(jsonb_build_object(
      'id', workspace_id, 'batchIds', batch_ids, 'paperIds', coalesce(paper_ids,'{}'::uuid[]),
      'lifecycle', lifecycle,
      'completed', lifecycle in ('saved_unlinked','saved_linked','published','answers_only'),
      'hasPublishedPaper', has_published_paper,
      'updatedAt', updated_at,
      'papers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'subject', s.name, 'title', p.title, 'year', p.year,
          'type', p.paper_type, 'number', p.paper_number, 'body', p.exam_body,
          'examination', p.examination, 'session', p.session, 'country', p.country_code,
          'status', p.status
        ) order by p.id)
        from public.exam_papers p join public.subjects s on s.id = p.subject_id
        where p.id = any(page.paper_ids)
      ), '[]'::jsonb)
    ) order by updated_at desc, workspace_id) from page), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) from public, anon;
grant execute on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) to authenticated;


-- Correct saved objective items: draft updates in place; published/reused/attempt-tied
-- questions keep the bank row and get a new draft revision on draft papers only.
CREATE OR REPLACE FUNCTION public.admin_save_import_item(p_item_id uuid, p_expected_updated_at timestamp with time zone, p_working jsonb, p_answer_confirmed boolean, p_acknowledge_warnings text[] DEFAULT NULL::text[], p_duplicate_decision text DEFAULT NULL::text, p_linked_question_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_batch public.import_batches%rowtype;
  v_paper_id uuid;
  v_status public.question_status;
  v_confirmed boolean;
  v_event text;
  v_ready boolean;
  v_qid uuid;
  v_options jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_i integer := 0;
  v_correct text;
  v_content_valid boolean := false;
  v_bank_current boolean := false;
  v_checked timestamptz;
  v_ack text[] := coalesce(p_acknowledge_warnings, '{}'::text[]);
  v_auto text[];
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if not public.import_working_payload_valid(p_working) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  if not public.import_option_labels_unique(p_working -> 'options') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
  end if;

  if coalesce(p_answer_confirmed, false)
     and not public.import_selected_option_unambiguous(p_working -> 'options', p_working ->> 'correctOptionLabel') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind = 'theory' then
    raise exception 'THEORY_IMPORT_RPC_REQUIRED' using errcode = '23514';
  end if;
  select * into v_batch from public.import_batches where id = v_item.batch_id for update;
  if not found or not public.admin_can_view_import_batch(v_batch.id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  v_paper_id := public.import_item_paper_id(v_batch.id, v_item.section_id);

  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  v_checked := v_item.updated_at;

  if v_item.saved_question_id is not null then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if not found then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;
    -- Drafts reopen in place. Published / reused / attempt-tied questions keep
    -- their bank row and are corrected via a new draft revision later.
    if v_item.review_state = 'saved' then
      perform set_config('eps.import_item_internal', '1', true);
      update public.import_batch_items set review_state = 'pending' where id = p_item_id;
      select updated_at into v_checked from public.import_batch_items where id = p_item_id;
    end if;
  end if;

  -- Keep only structure codes that the current working options still clear.
  v_auto := coalesce(
    public.import_working_option_structure_resolutions(p_working, v_item.warnings),
    '{}'::text[]
  );
  select coalesce(array_agg(x order by ord), '{}'::text[])
    into v_ack
  from (
    select x, min(ord) as ord
    from (
      select u.x, u.ord
      from unnest(v_ack) with ordinality as u(x, ord)
      where not (
          u.x = any (array[
            'too_few_options',
            'unexpected_option_count',
            'option_labels_irregular',
            'explicit_answer_not_an_option',
            'text_between_options'
          ]::text[])
        )
         or u.x = any (v_auto)
      union all
      select a.x, 100000 + a.ord
      from unnest(v_auto) with ordinality as a(x, ord)
    ) merged
    group by x
  ) d;

  -- Selection alone is never confirmation — staff must pass p_answer_confirmed
  -- (covers a different answer from extraction, or a selection when none was extracted).
  v_confirmed := coalesce(p_answer_confirmed, false);
  v_event := case when v_confirmed then 'answer_confirmed' else 'correction' end;

  if public.import_working_answer_content_changed(v_item.working, p_working)
     and not v_confirmed then
    v_confirmed := false;
    v_event := 'correction';
  end if;

  if v_confirmed
     and not public.import_selected_option_unambiguous(p_working -> 'options', p_working ->> 'correctOptionLabel') then
    raise exception 'IMPORT_OPTIONS_AMBIGUOUS' using errcode = '22023';
  end if;

  perform public.admin_update_import_batch_item(
    p_item_id,
    v_checked,
    p_working,
    'pending',
    p_duplicate_decision,
    p_linked_question_id,
    v_confirmed,
    v_event,
    null,
    v_ack
  );

  -- admin_update_import_batch_item only appends acknowledgements; drop structure
  -- codes that the current working options no longer clear (e.g. after removing C).
  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set resolved_warnings = coalesce((
        select jsonb_agg(to_jsonb(x) order by ord)
        from (
          select x, min(ord) as ord
          from jsonb_array_elements_text(coalesce(resolved_warnings, '[]'::jsonb))
               with ordinality as t(x, ord)
          where not (
              x = any (array[
                'too_few_options',
                'unexpected_option_count',
                'option_labels_irregular',
                'explicit_answer_not_an_option',
                'text_between_options'
              ]::text[])
            )
             or x = any (v_auto)
          group by x
        ) d
      ), '[]'::jsonb)
  where id = p_item_id;

  select * into v_item from public.import_batch_items where id = p_item_id;

  v_ready := v_item.review_state <> 'excluded'
    and v_item.answer_confirmed
    and v_paper_id is not null
    and public.import_option_labels_unique(coalesce(v_item.working -> 'options', 'null'::jsonb))
    and public.import_selected_option_unambiguous(
      coalesce(v_item.working -> 'options', 'null'::jsonb),
      v_item.working ->> 'correctOptionLabel'
    )
    and not public.import_batch_has_blocking_warnings(v_item.warnings, v_item.resolved_warnings)
    and not (
      nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is null
      and exists (
        select 1
        from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
        where w ->> 'code' = 'missing_answer_candidate'
          and not coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array('missing_answer_candidate')
      )
    )
    and (
      case
        when jsonb_typeof(coalesce(v_item.duplicate_matches, 'null'::jsonb)) is distinct from 'array' then true
        when jsonb_array_length(v_item.duplicate_matches) = 0 then true
        when v_item.duplicate_decision = 'new' then true
        when v_item.duplicate_decision = 'link_existing' and v_item.linked_question_id is not null then true
        else false
      end
    )
    and nullif(trim(v_item.working ->> 'correctOptionLabel'), '') is not null;

  if v_ready and v_item.saved_question_id is null then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items set review_state = 'approved' where id = p_item_id;
    v_qid := public.admin_save_import_batch_item(p_item_id);
  elsif v_item.saved_question_id is not null and v_item.duplicate_decision is distinct from 'link_existing' then
    select status into v_status from public.questions where id = v_item.saved_question_id for update;
    if not found then
      raise exception 'IMPORT_QUESTION_PROTECTED' using errcode = '55000';
    end if;

    v_correct := nullif(trim(v_item.working ->> 'correctOptionLabel'), '');
    v_i := 0;
    v_options := '[]'::jsonb;
    if jsonb_typeof(coalesce(v_item.working -> 'options', 'null'::jsonb)) = 'array' then
      for v_opt in select value from jsonb_array_elements(v_item.working -> 'options') loop
        v_i := v_i + 1;
        v_options := v_options || jsonb_build_array(jsonb_build_object(
          'option_label', v_opt ->> 'label',
          'option_text', v_opt ->> 'text',
          'is_correct', (upper(coalesce(v_opt ->> 'label', '')) = upper(coalesce(v_correct, ''))),
          'display_order', v_i
        ));
      end loop;
    end if;
    v_content_valid := v_correct is not null
      and v_i between 2 and 8
      and (select count(*) from jsonb_array_elements(v_options) o where coalesce((o ->> 'is_correct')::boolean, false)) = 1
      and nullif(trim(v_item.working ->> 'questionText'), '') is not null
      and public.import_option_labels_unique(v_item.working -> 'options');
    if v_content_valid then
      if v_status = 'draft'
         and not exists (select 1 from public.attempt_questions aq where aq.question_id = v_item.saved_question_id)
         and (
           select count(distinct epq.paper_id)::int
           from public.exam_paper_questions epq
           where epq.question_id = v_item.saved_question_id
         ) <= 1
      then
        v_qid := public.admin_save_question(jsonb_build_object(
          'id', v_item.saved_question_id,
          'subject_id', (select subject_id from public.exam_papers where id = v_paper_id),
          'topic_id', nullif(v_item.working ->> 'topicId', ''),
          'question_type', 'objective',
          'question_text', trim(v_item.working ->> 'questionText'),
          'year', (select year from public.exam_papers where id = v_paper_id),
          'source', v_batch.source_filename,
          'difficulty', nullif(v_item.working ->> 'difficulty', ''),
          'explanation', nullif(trim(v_item.working ->> 'explanation'), ''),
          'status', 'draft',
          'options', v_options
        ));
      else
        -- Preserve published / multi-paper / attempt-tied bank rows; edit a draft revision.
        v_qid := public.admin_save_question(jsonb_build_object(
          'subject_id', (select subject_id from public.exam_papers where id = v_paper_id),
          'topic_id', nullif(v_item.working ->> 'topicId', ''),
          'question_type', 'objective',
          'question_text', trim(v_item.working ->> 'questionText'),
          'year', (select year from public.exam_papers where id = v_paper_id),
          'source', v_batch.source_filename,
          'difficulty', nullif(v_item.working ->> 'difficulty', ''),
          'explanation', nullif(trim(v_item.working ->> 'explanation'), ''),
          'status', 'draft',
          'options', v_options
        ));
        if v_qid is not null and v_paper_id is not null then
          update public.exam_paper_questions epq
             set question_id = v_qid
            from public.exam_papers p
           where epq.paper_id = p.id
             and epq.paper_id = v_paper_id
             and epq.question_id = v_item.saved_question_id
             and p.status = 'draft';
        end if;
      end if;
      v_bank_current := v_qid is not null;
    end if;
    perform set_config('eps.import_item_internal', '1', true);
    if v_ready and v_bank_current then
      update public.import_batch_items
      set review_state = 'saved', saved_question_id = v_qid, updated_by = v_uid, updated_at = now()
      where id = p_item_id;
    else
      update public.import_batch_items
      set review_state = 'pending',
          review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
          )),
          updated_by = v_uid,
          updated_at = now()
      where id = p_item_id;
    end if;
  elsif not v_ready then
    perform set_config('eps.import_item_internal', '1', true);
    update public.import_batch_items
    set review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', now(), 'by', v_uid, 'kind', 'held', 'note', null
        )),
        updated_by = v_uid,
        updated_at = now()
    where id = p_item_id and review_state <> 'excluded';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id;
  return jsonb_build_object(
    'updatedAt', v_item.updated_at,
    'reviewState', v_item.review_state,
    'answerConfirmed', v_item.answer_confirmed,
    'savedQuestionId', v_item.saved_question_id,
    'resolvedWarnings', coalesce(v_item.resolved_warnings, '[]'::jsonb),
    'explanation', v_item.working ->> 'explanation',
    'held', v_item.review_state = 'pending'
      and coalesce(v_item.review_history -> (jsonb_array_length(v_item.review_history) - 1) ->> 'kind', '') = 'held'
  );
end;
$function$

