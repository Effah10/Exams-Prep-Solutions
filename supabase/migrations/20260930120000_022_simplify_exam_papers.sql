-- 022: simpler Exam Papers workflow.
-- Additive. Migration 021 is already applied and is not modified.
-- Publication no longer depends on optional source metadata.
-- A known source total stays in expected_question_count and is never inferred from
-- the number of questions currently linked.

alter table public.exam_papers
  add column questions_confirmed boolean not null default false;

comment on column public.exam_papers.questions_confirmed is
  'Admin confirmation that a paper without a known source total contains every intended question.';
comment on column public.exam_papers.expected_question_count is
  'Known source total, when the original paper has one. Null means no known total; do not fill it from the current link count.';

alter table public.exam_paper_questions
  alter column source_number drop not null;

-- Display order is reassigned in one transaction. Defer the unique check so a swap
-- can pass through the other row's current position without a temporary duplicate.
do $$
declare
  v_name text;
begin
  select c.conname into v_name
  from pg_constraint c
  where c.conrelid = 'public.exam_paper_questions'::regclass
    and c.contype = 'u'
    and pg_get_constraintdef(c.oid) like '%display_order%';
  if v_name is not null then
    execute format('alter table public.exam_paper_questions drop constraint %I', v_name);
  end if;
end $$;

alter table public.exam_paper_questions
  add constraint exam_paper_questions_display_order_key
  unique (paper_id, display_order) deferrable initially immediate;

comment on column public.exam_paper_questions.source_number is
  'Original printed question number when known. Display order is separate and may differ.';

create or replace function public.exam_paper_is_referenced(p_paper_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_relation regclass;
  v_column text;
  v_count integer;
begin
  for v_relation, v_column in
    select c.conrelid::regclass, a.attname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.confrelid = 'public.exam_papers'::regclass
      and c.contype = 'f'
      and c.conrelid <> 'public.exam_paper_questions'::regclass
      and cardinality(c.conkey) = 1
  loop
    execute format('select count(*)::integer from %s where %I = $1', v_relation, v_column)
      into v_count using p_paper_id;
    if v_count > 0 then return true; end if;
  end loop;
  return false;
end;
$$;

revoke all on function public.exam_paper_is_referenced(uuid) from public, anon, authenticated;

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
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_subject is null or not exists (select 1 from public.subjects where id = v_subject) then
    raise exception 'SUBJECT_REQUIRED' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.exam_papers (
      subject_id, title, exam_body, examination, year, paper_number, paper_type, session,
      country_code, duration_minutes, instructions, expected_question_count, created_by, updated_by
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

drop function public.admin_set_exam_paper_status(uuid, public.question_status);

create function public.admin_set_exam_paper_status(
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
  v_ready jsonb;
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
    v_ready := public.exam_paper_readiness(p_paper_id);
    if not coalesce((v_ready ->> 'ready')::boolean, false) then
      raise exception 'PAPER_NOT_READY:%', v_ready::text using errcode = '23514';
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

create or replace function public.admin_add_exam_paper_questions(p_paper_id uuid, p_question_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status public.question_status;
  v_next integer;
  v_question uuid;
  v_added integer := 0;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_question_ids is null or cardinality(p_question_ids) = 0 then
    raise exception 'QUESTION_REQUIRED' using errcode = '22023';
  end if;
  select status into v_status from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select coalesce(max(display_order), 0) into v_next
  from public.exam_paper_questions where paper_id = p_paper_id;

  foreach v_question in array p_question_ids loop
    if v_question is null then continue; end if;
    if exists (
      select 1 from public.exam_paper_questions
      where paper_id = p_paper_id and question_id = v_question
    ) then continue; end if;
    v_next := v_next + 1;
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, added_by)
    values (p_paper_id, v_question, null, v_next, v_uid);
    v_added := v_added + 1;
  end loop;

  if v_added > 0 then
    update public.exam_papers set questions_confirmed = false, updated_by = v_uid where id = p_paper_id;
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (v_uid, 'add_exam_paper_questions', 'exam_papers', p_paper_id, jsonb_build_object('questionIds', to_jsonb(p_question_ids), 'added', v_added));
  end if;
  return v_added;
end;
$$;

revoke all on function public.admin_add_exam_paper_questions(uuid, uuid[]) from public, anon;
grant execute on function public.admin_add_exam_paper_questions(uuid, uuid[]) to authenticated;

create or replace function public.admin_move_exam_paper_question(
  p_paper_id uuid,
  p_question_id uuid,
  p_direction text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status public.question_status;
  v_order integer;
  v_neighbor uuid;
  v_neighbor_order integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_direction not in ('up', 'down') then raise exception 'INVALID_DIRECTION' using errcode = '22023'; end if;
  select status into v_status from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select display_order into v_order
  from public.exam_paper_questions
  where paper_id = p_paper_id and question_id = p_question_id
  for update;
  if not found then raise exception 'PAPER_QUESTION_NOT_FOUND' using errcode = 'P0002'; end if;

  if p_direction = 'up' then
    select question_id, display_order into v_neighbor, v_neighbor_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and display_order < v_order
    order by display_order desc
    limit 1
    for update;
  else
    select question_id, display_order into v_neighbor, v_neighbor_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and display_order > v_order
    order by display_order
    limit 1
    for update;
  end if;
  if v_neighbor is null then return p_question_id; end if;

  set constraints public.exam_paper_questions_display_order_key deferred;
  update public.exam_paper_questions
  set display_order = v_neighbor_order
  where paper_id = p_paper_id and question_id = p_question_id;
  update public.exam_paper_questions
  set display_order = v_order
  where paper_id = p_paper_id and question_id = v_neighbor;
  set constraints public.exam_paper_questions_display_order_key immediate;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'reorder_exam_paper_question', 'exam_papers', p_paper_id, jsonb_build_object('questionId', p_question_id, 'direction', p_direction));
  return p_question_id;
end;
$$;

revoke all on function public.admin_move_exam_paper_question(uuid, uuid, text) from public, anon;
grant execute on function public.admin_move_exam_paper_question(uuid, uuid, text) to authenticated;

create or replace function public.admin_save_exam_paper_question(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper uuid := nullif(payload ->> 'paper_id', '')::uuid;
  v_question uuid := nullif(payload ->> 'question_id', '')::uuid;
  v_paper_status public.question_status;
  v_existing_order integer;
  v_order integer := nullif(payload ->> 'display_order', '')::integer;
  v_source integer := nullif(payload ->> 'source_number', '')::integer;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select status into v_paper_status from public.exam_papers where id = v_paper for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper_status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_paper_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_question is null then raise exception 'QUESTION_REQUIRED' using errcode = '22023'; end if;

  select display_order into v_existing_order
  from public.exam_paper_questions
  where paper_id = v_paper and question_id = v_question
  for update;

  if v_existing_order is null then
    if v_order is null then
      select coalesce(max(display_order), 0) + 1 into v_order
      from public.exam_paper_questions where paper_id = v_paper;
    end if;
    insert into public.exam_paper_questions (
      paper_id, question_id, source_number, source_label, display_order, section, marks, added_by
    ) values (
      v_paper, v_question, v_source,
      nullif(trim(payload ->> 'source_label'), ''),
      v_order,
      nullif(trim(payload ->> 'section'), ''),
      nullif(payload ->> 'marks', '')::numeric,
      v_uid
    );
    update public.exam_papers set questions_confirmed = false, updated_by = v_uid where id = v_paper;
  else
    update public.exam_paper_questions set
      source_number = case when payload ? 'source_number' then v_source else source_number end,
      source_label = case when payload ? 'source_label' then nullif(trim(payload ->> 'source_label'), '') else source_label end,
      display_order = coalesce(v_order, display_order),
      section = case when payload ? 'section' then nullif(trim(payload ->> 'section'), '') else section end,
      marks = case when payload ? 'marks' then nullif(payload ->> 'marks', '')::numeric else marks end
    where paper_id = v_paper and question_id = v_question;
  end if;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    case when v_existing_order is null then 'add_exam_paper_question' else 'update_exam_paper_question' end,
    'exam_papers', v_paper,
    jsonb_build_object('questionId', v_question, 'sourceNumber', v_source)
  );
  return v_question;
exception
  when unique_violation then
    raise exception 'PAPER_NUMBER_OR_ORDER_CONFLICT' using errcode = '23505';
end;
$$;

create or replace function public.admin_remove_exam_paper_question(p_paper_id uuid, p_question_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status public.question_status;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select status into v_status from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status = 'archived' then raise exception 'PAPER_ARCHIVED' using errcode = '55000'; end if;
  if v_status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  delete from public.exam_paper_questions
  where paper_id = p_paper_id and question_id = p_question_id;
  if not found then raise exception 'PAPER_QUESTION_NOT_FOUND' using errcode = 'P0002'; end if;

  set constraints public.exam_paper_questions_display_order_key deferred;
  update public.exam_paper_questions epq
  set display_order = ranked.position
  from (
    select question_id, row_number() over (order by display_order)::integer as position
    from public.exam_paper_questions
    where paper_id = p_paper_id
  ) ranked
  where epq.paper_id = p_paper_id and epq.question_id = ranked.question_id;
  set constraints public.exam_paper_questions_display_order_key immediate;
  update public.exam_papers set questions_confirmed = false, updated_by = v_uid where id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'remove_exam_paper_question', 'exam_papers', p_paper_id, jsonb_build_object('questionId', p_question_id));
  return p_question_id;
end;
$$;

create or replace function public.admin_delete_exam_paper(p_paper_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_questions jsonb;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_paper.status = 'published' then raise exception 'PAPER_WITHDRAW_FIRST' using errcode = '23514'; end if;
  if v_paper.status <> 'draft' then raise exception 'PAPER_NOT_DELETABLE' using errcode = '23514'; end if;
  if public.exam_paper_is_referenced(p_paper_id) then raise exception 'PAPER_REFERENCED' using errcode = '23503'; end if;
  if (v_paper.first_published_at is not null or v_paper.last_published_at is not null)
     and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(question_id order by display_order), '[]'::jsonb)
    into v_questions
  from public.exam_paper_questions
  where paper_id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'delete_exam_paper',
    'exam_papers',
    p_paper_id,
    jsonb_build_object(
      'subjectId', v_paper.subject_id,
      'title', v_paper.title,
      'examBody', v_paper.exam_body,
      'examination', v_paper.examination,
      'year', v_paper.year,
      'paperType', v_paper.paper_type,
      'questionIds', v_questions
    )
  );
  delete from public.exam_papers where id = p_paper_id;
  return p_paper_id;
end;
$$;

revoke all on function public.admin_delete_exam_paper(uuid) from public, anon;
grant execute on function public.admin_delete_exam_paper(uuid) to authenticated;

comment on function public.exam_paper_readiness(uuid) is
  'Publish when year, type, duration and eligible questions are present. Optional source metadata is not required. A known source total must still match.';
comment on function public.admin_delete_exam_paper(uuid) is
  'Deletes an unreferenced draft and its links. Questions and referenced papers are preserved. Publication history also requires content.publish.';
