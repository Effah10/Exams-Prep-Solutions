-- 184: import reconciliation, one publication check, and safe paper replacement.
--
-- Uploading a corrected document for a paper that already had questions left the new
-- import items "approved but not saved" for ever, because only exact copies could be
-- linked. Mixed documents could also leave theory questions pointing at an objective
-- paper. Both kept the paper unpublishable with no way to say what had happened.
--
-- This migration adds that missing decision. It deletes nothing, changes no paper,
-- question, attempt or import row, and does not relax any content check: an item only
-- stops blocking when a named administrator records what it is, and a match counts only
-- while the matched question is really on the paper.

create table public.import_item_resolutions (
  item_id uuid primary key references public.import_batch_items(id) on delete cascade,
  -- Plain ids: a decision must never prevent a draft paper or question from being deleted.
  paper_id uuid not null,
  question_id uuid,
  decision text not null check (decision in ('matched', 'not_needed')),
  reason text check (reason is null or char_length(btrim(reason)) between 3 and 500),
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object'),
  -- Wording that was replaced, when the imported wording was applied to the question.
  previous jsonb,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz not null default now(),
  check (decision <> 'matched' or question_id is not null),
  check (decision <> 'not_needed' or reason is not null)
);
create index import_item_resolutions_paper_idx on public.import_item_resolutions (paper_id);
alter table public.import_item_resolutions enable row level security;
revoke all on public.import_item_resolutions from public, anon, authenticated;
grant select on public.import_item_resolutions to authenticated;
create policy import_item_resolutions_select on public.import_item_resolutions for select to authenticated
  using (exists (
    select 1 from public.import_batch_items i
    where i.id = item_id and public.admin_can_view_import_batch(i.batch_id)
  ));
comment on table public.import_item_resolutions is
  'What an administrator decided about an import item that was not saved as a new question: it matches a question already on the paper, or it is not needed.';

-- ---------------------------------------------------------------------------
-- One list of import problems, used by the publish check, the publish guard and the page
-- ---------------------------------------------------------------------------
create or replace function public.exam_paper_import_blockers(p_paper_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'batchId', b.id, 'itemId', i.id, 'number', coalesce(i.source_number, i.sequence),
    'kind', coalesce(i.item_kind, 'objective'),
    'filename', b.source_filename,
    'preview', left(regexp_replace(coalesce(nullif(i.working ->> 'questionText', ''), i.working ->> 'prompt', ''), '\s+', ' ', 'g'), 160),
    'reason', case
      when p.paper_type in ('objective', 'theory') and p.paper_type::text <> coalesce(i.item_kind, 'objective') then 'wrong_component'
      when i.review_state = 'excluded' then 'exclusion_reason'
      when i.review_state = 'saved' then 'not_attached'
      else 'pending' end
  ) order by b.created_at desc, b.id, i.sequence, i.id), '[]'::jsonb)
  from public.exam_papers p
  join public.import_batches b on b.exam_paper_id = p.id or exists (
    select 1 from public.import_batch_sections section
    where section.batch_id = b.id and section.exam_paper_id = p.id
  )
  join public.import_batch_items i on i.batch_id = b.id
  left join public.import_batch_sections s on s.id = i.section_id
  left join public.import_item_resolutions r on r.item_id = i.id and r.paper_id = p.id
  where p.id = p_paper_id
    and b.status is distinct from 'abandoned'
    and b.document_role is distinct from 'answers'
    and (s.exam_paper_id = p.id or (s.exam_paper_id is null and b.exam_paper_id = p.id
      and (p.paper_type = 'mixed' or p.paper_type::text = coalesce(i.item_kind, 'objective'))))
    and not (
      (i.review_state = 'excluded' and public.import_item_has_exclusion_reason(i.review_history))
      or (i.review_state = 'saved' and exists (
        select 1 from public.exam_paper_questions q
        where q.paper_id = p.id and q.question_id = coalesce(i.saved_question_id, i.linked_question_id)
      ))
      or r.decision is not distinct from 'not_needed'
      -- A match stops counting as soon as the question leaves the paper.
      or (r.decision is not distinct from 'matched' and exists (
        select 1 from public.exam_paper_questions q where q.paper_id = p.id and q.question_id = r.question_id
      ))
    );
$$;

-- ---------------------------------------------------------------------------
-- Decisions
-- ---------------------------------------------------------------------------
create function public.import_resolution_guard(p_paper_id uuid, p_item_ids uuid[])
returns public.exam_papers language plpgsql security definer set search_path = '' as $$
declare v_paper public.exam_papers%rowtype; v_open uuid[];
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if cardinality(p_item_ids) not between 1 and 500 or array_position(p_item_ids, null) is not null
     or cardinality(p_item_ids) <> (select count(distinct id) from unnest(p_item_ids) id) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  -- Items first, then the paper: the same order as publishing.
  perform 1 from public.import_batch_items where id = any (p_item_ids) order by id for update;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  select coalesce(array_agg((value ->> 'itemId')::uuid), '{}') into v_open
  from jsonb_array_elements(public.exam_paper_import_blockers(p_paper_id));
  if not p_item_ids <@ v_open then raise exception 'IMPORT_CONFLICT' using errcode = 'P0001'; end if;
  return v_paper;
end;
$$;

create function public.import_resolution_match(p_paper_id uuid, p_item public.import_batch_items, p_question_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.exam_paper_questions epq join public.questions q on q.id = epq.question_id
    where epq.paper_id = p_paper_id and epq.question_id = p_question_id
      and q.question_type::text = coalesce(p_item.item_kind, 'objective') and q.status <> 'archived'
  ) then
    raise exception 'IMPORT_MATCH_NOT_ON_PAPER' using errcode = '23514';
  end if;
  -- One source question is one question: two items of the same document cannot share a match.
  if exists (
    select 1 from public.import_batch_items other
    left join public.import_item_resolutions r on r.item_id = other.id
    where other.batch_id = p_item.batch_id and other.id <> p_item.id
      and p_question_id in (r.question_id, case when other.review_state = 'saved' then coalesce(other.saved_question_id, other.linked_question_id) end)
  ) then
    raise exception 'IMPORT_MATCH_ALREADY_USED' using errcode = '23505';
  end if;
end;
$$;

-- p_items: [{itemId, updatedAt, decision: matched|not_needed, questionId, reason, evidence}]
create function public.admin_resolve_import_items(p_paper_id uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_ids uuid[]; v_entry jsonb; v_item public.import_batch_items%rowtype; v_question uuid; v_count integer := 0;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023'; end if;
  select coalesce(array_agg((value ->> 'itemId')::uuid), '{}') into v_ids from jsonb_array_elements(p_items);
  perform public.import_resolution_guard(p_paper_id, v_ids);
  for v_entry in select value from jsonb_array_elements(p_items) order by value ->> 'itemId' loop
    select * into v_item from public.import_batch_items where id = (v_entry ->> 'itemId')::uuid;
    if v_item.updated_at is distinct from (v_entry ->> 'updatedAt')::timestamptz then
      raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
    end if;
    v_question := null;
    if v_entry ->> 'decision' = 'matched' then
      v_question := (v_entry ->> 'questionId')::uuid;
      perform public.import_resolution_match(p_paper_id, v_item, v_question);
    elsif v_entry ->> 'decision' is distinct from 'not_needed' or char_length(btrim(coalesce(v_entry ->> 'reason', ''))) < 3 then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    insert into public.import_item_resolutions (item_id, paper_id, question_id, decision, reason, evidence, decided_by)
    values (v_item.id, p_paper_id, v_question, v_entry ->> 'decision', nullif(btrim(v_entry ->> 'reason'), ''),
      coalesce(v_entry -> 'evidence', '{}'::jsonb), auth.uid())
    on conflict (item_id) do update set paper_id = excluded.paper_id, question_id = excluded.question_id, decision = excluded.decision,
      reason = excluded.reason, evidence = excluded.evidence, previous = null, decided_by = excluded.decided_by, decided_at = now();
    v_count := v_count + 1;
  end loop;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'import_items_reconciled', 'exam_papers', p_paper_id, jsonb_build_object('items', (
    select jsonb_agg(value - 'evidence') from jsonb_array_elements(p_items))));
  return v_count;
end;
$$;

-- Applies the wording of a corrected document to the question it matches. Attempts keep
-- their own frozen copy, and the replaced wording is stored with the decision.
create function public.admin_use_imported_wording(
  p_paper_id uuid, p_item_id uuid, p_item_updated_at timestamptz, p_question_id uuid, p_question_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_item public.import_batch_items%rowtype; v_question public.questions%rowtype; v_old jsonb; v_new jsonb; v_correct text;
begin
  perform public.import_resolution_guard(p_paper_id, array[p_item_id]);
  select * into v_item from public.import_batch_items where id = p_item_id;
  perform public.import_resolution_match(p_paper_id, v_item, p_question_id);
  select * into v_question from public.questions where id = p_question_id for update;
  if v_item.updated_at is distinct from p_item_updated_at or v_question.updated_at is distinct from p_question_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if coalesce(v_item.item_kind, 'objective') <> 'objective' or nullif(btrim(v_item.working ->> 'questionText'), '') is null
     or v_item.working::text like '%eps-asset:%' or v_question.question_text like '%eps-asset:%' then
    raise exception 'IMPORT_WORDING_NEEDS_EDITOR' using errcode = '23514';
  end if;
  if v_question.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- A question shared with another paper is edited in the question editor, where that is visible.
  if exists (select 1 from public.exam_paper_questions where question_id = p_question_id and paper_id <> p_paper_id) then
    raise exception 'IMPORT_QUESTION_SHARED' using errcode = '23514';
  end if;
  select jsonb_object_agg(option_label, option_text), max(option_label) filter (where is_correct) into v_old, v_correct
  from public.question_options where question_id = p_question_id;
  select jsonb_object_agg(value ->> 'label', value ->> 'text') into v_new from jsonb_array_elements(v_item.working -> 'options');
  if v_item.working ->> 'correctOptionLabel' is distinct from v_correct
     or array(select jsonb_object_keys(v_old) order by 1) is distinct from array(select jsonb_object_keys(v_new) order by 1)
     or exists (select 1 from jsonb_each_text(v_new) where nullif(btrim(value), '') is null) then
    raise exception 'IMPORT_ANSWER_CONFLICT' using errcode = '23514';
  end if;
  update public.question_options set option_text = v_new ->> option_label
  where question_id = p_question_id and option_text is distinct from v_new ->> option_label;
  update public.questions set question_text = btrim(v_item.working ->> 'questionText'), version = version + 1 where id = p_question_id;
  insert into public.import_item_resolutions (item_id, paper_id, question_id, decision, evidence, previous, decided_by)
  values (p_item_id, p_paper_id, p_question_id, 'matched', '{"wording":"imported"}'::jsonb,
    jsonb_build_object('questionText', v_question.question_text, 'options', v_old), auth.uid())
  on conflict (item_id) do update set paper_id = excluded.paper_id, question_id = excluded.question_id, decision = excluded.decision, reason = null,
    evidence = excluded.evidence, previous = excluded.previous, decided_by = excluded.decided_by, decided_at = now();
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'import_wording_applied', 'questions', p_question_id, jsonb_build_object(
    'paperId', p_paper_id, 'itemId', p_item_id, 'previousText', v_question.question_text, 'previousOptions', v_old));
end;
$$;

create function public.admin_reopen_import_item(p_paper_id uuid, p_item_id uuid)
returns boolean language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_row public.import_item_resolutions%rowtype;
begin
  if not public.admin_has_permission('content.edit') then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  perform 1 from public.exam_papers where id = p_paper_id for update;
  delete from public.import_item_resolutions where item_id = p_item_id and paper_id = p_paper_id returning * into v_row;
  if not found then return false; end if;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'import_item_reopened', 'exam_papers', p_paper_id, to_jsonb(v_row) - 'evidence');
  return true;
end;
$$;

-- A mixed document stored every question against one paper. This gives the other component
-- its own draft paper with the same exam details, or uses the draft that already exists.
create function public.admin_separate_import_component(p_paper_id uuid, p_batch_id uuid, p_target_paper_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_paper public.exam_papers%rowtype; v_target public.exam_papers%rowtype; v_kind text; v_section record; v_item record;
  v_order integer; v_added integer := 0; v_created boolean := false;
begin
  if not public.admin_has_permission('content.edit') then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  perform 1 from public.import_batches where id = p_batch_id for update;
  perform 1 from public.import_batch_items where batch_id = p_batch_id order by id for update;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.paper_type not in ('objective', 'theory') then raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514'; end if;
  v_kind := case v_paper.paper_type when 'objective' then 'theory' else 'objective' end;
  if not exists (select 1 from public.import_batch_sections where batch_id = p_batch_id and exam_paper_id = p_paper_id and kind = v_kind) then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if p_target_paper_id is not null then
    select * into v_target from public.exam_papers where id = p_target_paper_id for update;
    if not found or v_target.status <> 'draft' or v_target.paper_type::text <> v_kind or v_target.subject_id <> v_paper.subject_id
       or v_target.year is distinct from v_paper.year or v_target.session is distinct from v_paper.session then
      raise exception 'IMPORT_SECTION_PAPER_KIND' using errcode = '23514';
    end if;
  else
    insert into public.exam_papers (subject_id, exam_body, examination, year, session, country_code, source_classification, candidate_category,
      exam_version, paper_type, instructions, created_by, updated_by)
    values (v_paper.subject_id, v_paper.exam_body, v_paper.examination, v_paper.year, v_paper.session, v_paper.country_code,
      v_paper.source_classification, v_paper.candidate_category, v_paper.exam_version, v_kind::public.exam_paper_type,
      (select nullif(left(btrim(s.detected ->> 'instructions'), 4000), '') from public.import_batch_sections s
       where s.batch_id = p_batch_id and s.kind = v_kind order by s.ordinal limit 1), auth.uid(), auth.uid())
    returning * into v_target;
    v_created := true;
  end if;
  perform public.theory_import_open_write();
  update public.import_batch_sections set exam_paper_id = v_target.id
  where batch_id = p_batch_id and exam_paper_id = p_paper_id and kind = v_kind;
  select coalesce(max(display_order), 0) into v_order from public.exam_paper_questions where paper_id = v_target.id;
  for v_item in
    select coalesce(i.saved_question_id, i.linked_question_id) as question_id, i.source_number, i.working
    from public.import_batch_items i join public.import_batch_sections s on s.id = i.section_id
    where i.batch_id = p_batch_id and s.exam_paper_id = v_target.id and i.review_state = 'saved'
    order by i.source_number nulls last, i.sequence
  loop
    continue when v_item.question_id is null or exists (
      select 1 from public.exam_paper_questions where paper_id = v_target.id and question_id = v_item.question_id);
    v_order := v_order + 1;
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks)
    values (v_target.id, v_item.question_id,
      case when exists (select 1 from public.exam_paper_questions where paper_id = v_target.id and source_number = v_item.source_number)
        then null else v_item.source_number end, v_order,
      case when v_item.working ->> 'totalMarks' ~ '^\d{1,4}(\.\d{1,2})?$' then nullif((v_item.working ->> 'totalMarks')::numeric, 0) end);
    v_added := v_added + 1;
  end loop;
  if v_created and v_order > 0 then
    update public.exam_papers set expected_question_count = v_order where id = v_target.id;
  end if;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'import_component_separated', 'exam_papers', p_paper_id, jsonb_build_object(
    'batchId', p_batch_id, 'kind', v_kind, 'targetPaperId', v_target.id, 'created', v_created, 'questions', v_added));
  return jsonb_build_object('paperId', v_target.id, 'created', v_created, 'questions', v_added);
end;
$$;

-- Keeps the import and everything saved from it as history, and stops it blocking the paper.
create function public.admin_discard_superseded_import(p_paper_id uuid, p_batch_id uuid, p_expected_status text, p_reason text)
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_open integer;
begin
  if not public.admin_has_permission('content.edit') then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023'; end if;
  perform 1 from public.import_batches where id = p_batch_id for update;
  perform 1 from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if not public.draft_reset_batch_links_paper(p_batch_id, p_paper_id) then raise exception 'IMPORT_CONFLICT' using errcode = 'P0001'; end if;
  select count(*) into v_open from jsonb_array_elements(public.exam_paper_import_blockers(p_paper_id))
  where value ->> 'batchId' = p_batch_id::text;
  perform public.admin_set_import_archive_state(p_batch_id, true, p_expected_status);
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'import_superseded', 'exam_papers', p_paper_id,
    jsonb_build_object('batchId', p_batch_id, 'reason', btrim(p_reason), 'openItems', v_open));
  return v_open;
end;
$$;

-- ---------------------------------------------------------------------------
-- What uses a paper, and replacing one that students have already taken
-- ---------------------------------------------------------------------------
create function public.admin_exam_paper_usage(p_paper_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.admin_has_permission('content.view') then raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'status', p.status,
      'questions', (select count(*) from public.exam_paper_questions where paper_id = p.id),
      'publishedQuestions', (select count(*) from public.exam_paper_questions e join public.questions q on q.id = e.question_id
        where e.paper_id = p.id and q.status = 'published'),
      'sharedQuestions', (select count(*) from public.exam_paper_questions e where e.paper_id = p.id and exists (
        select 1 from public.exam_paper_questions o where o.question_id = e.question_id and o.paper_id <> p.id)),
      'attempts', (select count(*) from public.exam_attempts where exam_paper_id = p.id),
      'openAttempts', (select count(*) from public.exam_attempts where exam_paper_id = p.id and status = 'in_progress'),
      'imports', (select count(*) from public.import_batches b where public.draft_reset_batch_links_paper(b.id, p.id)),
      'fullExam', exists (select 1 from public.exam_group_members where paper_id = p.id),
      'fullExamTaken', exists (select 1 from public.exam_sitting_steps where paper_id = p.id)
    )
    from public.exam_papers p where p.id = p_paper_id
  );
end;
$$;

create function public.admin_replace_exam_paper(p_paper_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_paper public.exam_papers%rowtype; v_group uuid; v_new uuid;
begin
  if not public.admin_has_permission('content.edit') or not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023'; end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if exists (select 1 from public.exam_attempts where exam_paper_id = p_paper_id and status = 'in_progress') then
    raise exception 'PAPER_IN_PROGRESS' using errcode = '55000';
  end if;
  select group_id into v_group from public.exam_group_members where paper_id = p_paper_id;
  -- Refuses when students have taken the full exam with this paper.
  if v_group is not null then perform public.admin_detach_exam_group_member(v_group, p_paper_id); end if;
  -- The old copy keeps its questions, attempts and results. Its version label frees the exam identity.
  update public.exam_papers set exam_version = 'superseded ' || to_char(now(), 'YYYY-MM-DD HH24MISS') where id = p_paper_id;
  perform public.admin_set_exam_paper_status(p_paper_id, 'archived', false);
  insert into public.exam_papers (subject_id, title, exam_body, examination, year, paper_number, paper_type, session, country_code,
    duration_minutes, section_a_duration_minutes, section_b_duration_minutes, instructions, expected_question_count,
    source_classification, candidate_category, exam_version, created_by, updated_by)
  values (v_paper.subject_id, v_paper.title, v_paper.exam_body, v_paper.examination, v_paper.year, v_paper.paper_number, v_paper.paper_type,
    v_paper.session, v_paper.country_code, v_paper.duration_minutes, v_paper.section_a_duration_minutes, v_paper.section_b_duration_minutes,
    v_paper.instructions, v_paper.expected_question_count, v_paper.source_classification, v_paper.candidate_category,
    v_paper.exam_version, auth.uid(), auth.uid())
  returning id into v_new;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'exam_paper_replaced', 'exam_papers', p_paper_id, jsonb_build_object('replacementId', v_new, 'reason', btrim(p_reason)));
  return v_new;
end;
$$;

revoke all on function public.import_resolution_guard(uuid, uuid[]),
  public.import_resolution_match(uuid, public.import_batch_items, uuid) from public, anon, authenticated;
revoke all on function public.admin_resolve_import_items(uuid, jsonb),
  public.admin_use_imported_wording(uuid, uuid, timestamptz, uuid, timestamptz),
  public.admin_reopen_import_item(uuid, uuid),
  public.admin_separate_import_component(uuid, uuid, uuid),
  public.admin_discard_superseded_import(uuid, uuid, text, text),
  public.admin_exam_paper_usage(uuid),
  public.admin_replace_exam_paper(uuid, text) from public, anon;
grant execute on function public.admin_resolve_import_items(uuid, jsonb),
  public.admin_use_imported_wording(uuid, uuid, timestamptz, uuid, timestamptz),
  public.admin_reopen_import_item(uuid, uuid),
  public.admin_separate_import_component(uuid, uuid, uuid),
  public.admin_discard_superseded_import(uuid, uuid, text, text),
  public.admin_exam_paper_usage(uuid),
  public.admin_replace_exam_paper(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Existing functions that must agree with the decisions above
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.guard_exam_paper_import_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      public.import_batch_items, public.import_item_resolutions, public.exam_paper_questions in share mode nowait;
  exception when lock_not_available then
    raise exception 'PAPER_CHANGED_DURING_PUBLISH' using errcode = 'P0001';
  end;
  blockers := public.exam_paper_import_blockers(new.id);
  if jsonb_array_length(blockers) > 0 then
    raise exception 'PAPER_NOT_READY: %', jsonb_build_object('importBlockers', blockers) using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_batch_lifecycle(p_batch_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with batch as (
    select b.*
    from public.import_batches b
    where b.id = p_batch_id
  ),
  progress as (
    select
      count(*)::integer as total,
      count(*) filter (where r.decision = 'matched' or (r.decision is null and i.review_state = 'saved'))::integer as saved,
      count(*) filter (where r.decision = 'not_needed' or (r.decision is null and i.review_state = 'excluded'))::integer as skipped,
      count(*) filter (
        where i.review_state not in ('saved', 'excluded')
          and coalesce(i.answer_confirmed, false)
          and not public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings)
      )::integer as ready
    from public.import_batch_items i
    left join public.import_item_resolutions r on r.item_id = i.id
    where i.batch_id = p_batch_id
  ),
  -- Intended paper per saved item: section link first, else batch paper.
  -- Bank reuse still lands as saved_question_id on the item.
  saved_dest as (
    select
      i.id as item_id,
      coalesce(r.question_id, i.saved_question_id, i.linked_question_id) as question_id,
      coalesce(r.paper_id, s.exam_paper_id, b.exam_paper_id) as paper_id
    from public.import_batch_items i
    join batch b on true
    left join public.import_batch_sections s on s.id = i.section_id
    left join public.import_item_resolutions r on r.item_id = i.id
    where i.batch_id = p_batch_id
      and (r.decision = 'matched' or (r.decision is null and i.review_state = 'saved'))
  ),
  attachment as (
    select
      (select count(*) from saved_dest)::integer as saved_required,
      (
        select count(*) = 0
        from saved_dest d
        where d.question_id is null
           or d.paper_id is null
           or not exists (
             select 1
             from public.exam_paper_questions epq
             where epq.paper_id = d.paper_id
               and epq.question_id = d.question_id
           )
      ) as questions_fully_attached,
      exists (
        select 1 from batch b
        where b.exam_paper_id is not null
           or exists (
             select 1 from public.import_batch_sections s
             where s.batch_id = b.id and s.exam_paper_id is not null
           )
      ) as has_paper,
      (
        select p.status
        from (
          select coalesce(
            (select exam_paper_id from batch),
            (select s.exam_paper_id
             from public.import_batch_sections s
             join batch b on b.id = s.batch_id
             where s.exam_paper_id is not null
             order by s.ordinal, s.id
             limit 1)
          ) as paper_id
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
        limit 1
      ) as paper_status,
      (
        select bool_and(p.status = 'published')
        from (
          select distinct coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
          from batch b
          left join public.import_batch_sections s on s.batch_id = b.id
          where coalesce(s.exam_paper_id, b.exam_paper_id) is not null
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
      ) as all_destinations_published
  )
  select case
    when (select status from batch) = 'abandoned' then 'archived'
    when (select status from batch) = 'failed'
      and coalesce((select total from progress), 0) = 0
      and (select extracted_at from batch) is not null then 'extraction_failed'
    when (select status from batch) = 'failed' then 'failed'
    when coalesce((select document_role from batch), '') = 'answers' then 'answers_only'
    when (select status from batch) = 'uploaded'
      and coalesce((select total from progress), 0) = 0
      and (select extracted_at from batch) is null then 'awaiting_extraction'
    when coalesce((select total from progress), 0) = 0 then 'no_questions'
    when coalesce((select total from progress), 0)
           - coalesce((select saved from progress), 0)
           - coalesce((select skipped from progress), 0) > 0 then 'in_review'
    when coalesce((select saved from progress), 0) = 0 then 'in_review'
    when coalesce((select all_destinations_published from attachment), false)
      and (select questions_fully_attached from attachment)
      and (select saved_required from attachment) > 0 then 'published'
    when (select has_paper from attachment)
      and (select questions_fully_attached from attachment)
      and (select saved_required from attachment) > 0 then 'saved_linked'
    when coalesce((select saved from progress), 0) > 0 then 'saved_unlinked'
    else 'in_review'
  end;
$function$;

CREATE OR REPLACE FUNCTION public.import_batch_lifecycles(p_batch_ids uuid[])
 RETURNS TABLE(batch_id uuid, lifecycle text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with batch as (
    select b.*
    from public.import_batches b
    where b.id = any(p_batch_ids)
  ),
  progress as (
    select
      i.batch_id,
      count(*)::integer as total,
      count(*) filter (where r.decision = 'matched' or (r.decision is null and i.review_state = 'saved'))::integer as saved,
      count(*) filter (where r.decision = 'not_needed' or (r.decision is null and i.review_state = 'excluded'))::integer as skipped
    from public.import_batch_items i
    left join public.import_item_resolutions r on r.item_id = i.id
    where i.batch_id = any(p_batch_ids)
    group by i.batch_id
  ),
  saved_dest as (
    select
      i.batch_id,
      coalesce(r.question_id, i.saved_question_id, i.linked_question_id) as question_id,
      coalesce(r.paper_id, s.exam_paper_id, b.exam_paper_id) as paper_id
    from public.import_batch_items i
    join batch b on b.id = i.batch_id
    left join public.import_batch_sections s on s.id = i.section_id
    left join public.import_item_resolutions r on r.item_id = i.id
    where r.decision = 'matched' or (r.decision is null and i.review_state = 'saved')
  ),
  attachment as (
    select
      b.id as batch_id,
      (select count(*) from saved_dest d where d.batch_id = b.id)::integer as saved_required,
      not exists (
        select 1
        from saved_dest d
        where d.batch_id = b.id
          and (
            d.question_id is null
            or d.paper_id is null
            or not exists (
              select 1
              from public.exam_paper_questions epq
              where epq.paper_id = d.paper_id
                and epq.question_id = d.question_id
            )
          )
      ) as questions_fully_attached,
      (
        b.exam_paper_id is not null
        or exists (
          select 1 from public.import_batch_sections s
          where s.batch_id = b.id and s.exam_paper_id is not null
        )
      ) as has_paper,
      (
        select bool_and(p.status = 'published')
        from (
          select distinct coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
          from public.import_batch_sections s
          where s.batch_id = b.id
            and coalesce(s.exam_paper_id, b.exam_paper_id) is not null
          union
          select b.exam_paper_id
          where b.exam_paper_id is not null
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
      ) as all_destinations_published
    from batch b
  )
  select
    b.id,
    case
      when b.status = 'abandoned' then 'archived'
      when b.status = 'failed'
        and coalesce(p.total, 0) = 0
        and b.extracted_at is not null then 'extraction_failed'
      when b.status = 'failed' then 'failed'
      when coalesce(b.document_role, '') = 'answers' then 'answers_only'
      when b.status = 'uploaded'
        and coalesce(p.total, 0) = 0
        and b.extracted_at is null then 'awaiting_extraction'
      when coalesce(p.total, 0) = 0 then 'no_questions'
      when coalesce(p.total, 0) - coalesce(p.saved, 0) - coalesce(p.skipped, 0) > 0 then 'in_review'
      when coalesce(p.saved, 0) = 0 then 'in_review'
      when coalesce(a.all_destinations_published, false)
        and a.questions_fully_attached
        and a.saved_required > 0 then 'published'
      when a.has_paper
        and a.questions_fully_attached
        and a.saved_required > 0 then 'saved_linked'
      when coalesce(p.saved, 0) > 0 then 'saved_unlinked'
      else 'in_review'
    end
  from batch b
  left join progress p on p.batch_id = b.id
  left join attachment a on a.batch_id = b.id;
$function$;

-- Model answers and marking points stay useful, but AI marking no longer waits for them.

CREATE OR REPLACE FUNCTION public.exam_paper_content_publication_check(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_ai_theory := true;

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

CREATE OR REPLACE FUNCTION public.exam_paper_readiness(p_paper_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_ai_theory := true;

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
$function$;

-- The per-paper switch is retired. The column stays for history.
revoke all on function public.admin_set_exam_paper_ai_theory_marking(uuid, boolean) from public, anon, authenticated;
