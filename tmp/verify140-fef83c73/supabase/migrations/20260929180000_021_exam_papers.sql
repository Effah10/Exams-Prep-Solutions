-- 021: Admin Exam Papers and master Question Bank membership.
-- Local review only. Requires 018, 019 and 020. Does not modify earlier migrations.
--
-- A paper references master questions; it never copies them. Every mutation is performed through
-- a security-definer function that re-checks the signed-in admin's content permission and writes an
-- audit row in the same transaction. Authenticated clients receive SELECT-only RLS access.
--
-- Publication is a status, while availability is live: a published paper is available only while
-- public.exam_paper_readiness(id)->>'ready' is true. If a linked question later becomes ineligible,
-- the paper remains in its historical published state but no longer qualifies for student delivery.
-- No student delivery function is added in this phase.

create type public.exam_paper_type as enum ('objective', 'theory', 'mixed', 'practical');

create table public.exam_papers (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete restrict,
  title text check (title is null or char_length(trim(title)) between 1 and 180),
  exam_body text check (exam_body is null or (char_length(trim(exam_body)) between 2 and 40 and trim(exam_body) ~ '^[[:alnum:]][[:alnum:] .&''/-]*$')),
  examination text check (examination is null or char_length(trim(examination)) between 2 and 80),
  year smallint check (year is null or year between 1990 and 2100),
  paper_number text check (paper_number is null or (char_length(trim(paper_number)) between 1 and 20 and trim(paper_number) ~ '^[[:alnum:]][[:alnum:] .&''/-]*$')),
  paper_type public.exam_paper_type,
  session text check (session is null or session in ('may_june', 'nov_dec')),
  country_code text check (country_code is null or country_code = 'REGIONAL' or country_code ~ '^[A-Z]{2}$'),
  duration_minutes integer check (duration_minutes is null or duration_minutes between 1 and 1440),
  instructions text check (instructions is null or char_length(trim(instructions)) between 1 and 4000),
  expected_question_count integer check (expected_question_count is null or expected_question_count between 1 and 500),
  status public.question_status not null default 'draft',
  first_published_at timestamptz,
  last_published_at timestamptz,
  publication_history_known boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint exam_papers_first_publication_known check (first_published_at is null or publication_history_known),
  constraint exam_papers_publication_order check (first_published_at is null or last_published_at >= first_published_at)
);

create unique index exam_papers_identity_idx on public.exam_papers (
  subject_id,
  lower(coalesce(trim(exam_body), '')),
  lower(coalesce(trim(examination), '')),
  coalesce(year, 0),
  coalesce(session, ''),
  coalesce(country_code, ''),
  lower(coalesce(trim(paper_number), ''))
)
where exam_body is not null
  and examination is not null
  and year is not null
  and country_code is not null
  and paper_number is not null;
create index exam_papers_subject_status_idx on public.exam_papers (subject_id, status, year desc);
create index exam_papers_updated_idx on public.exam_papers (updated_at desc);

create table public.exam_paper_questions (
  paper_id uuid not null references public.exam_papers (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  source_number integer not null check (source_number between 1 and 500),
  source_label text check (source_label is null or char_length(trim(source_label)) between 1 and 40),
  display_order integer not null check (display_order between 1 and 500),
  section text check (section is null or char_length(trim(section)) between 1 and 120),
  marks numeric(6, 2) check (marks is null or marks > 0),
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (paper_id, question_id),
  unique (paper_id, source_number),
  unique (paper_id, display_order)
);

create index exam_paper_questions_question_idx on public.exam_paper_questions (question_id);
create index exam_paper_questions_order_idx on public.exam_paper_questions (paper_id, display_order);

comment on table public.exam_papers is
  'Source papers assembled from master Question Bank records. Published does not imply currently ready.';
comment on column public.exam_papers.country_code is
  'Source country metadata only. Never an access restriction.';
comment on column public.exam_papers.session is
  'Optional examination session. NULL means unspecified and must never be inferred.';
comment on column public.exam_papers.duration_minutes is
  'Duration for this paper''s future timed Past Paper mode only.';
comment on table public.exam_paper_questions is
  'Membership and original numbering/order. Questions remain single master records.';

create trigger exam_papers_set_updated_at
  before update on public.exam_papers
  for each row execute function public.set_updated_at();
create trigger exam_paper_questions_set_updated_at
  before update on public.exam_paper_questions
  for each row execute function public.set_updated_at();

create or replace function public.exam_papers_guard_publication()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.publication_history_known := true;
    new.first_published_at := case when new.status = 'published' then now() end;
    new.last_published_at := new.first_published_at;
    return new;
  end if;

  new.publication_history_known := old.publication_history_known;
  new.first_published_at := old.first_published_at;
  new.last_published_at := old.last_published_at;
  if new.status = 'published' and old.status is distinct from 'published' then
    new.last_published_at := now();
    if old.publication_history_known and old.first_published_at is null then
      new.first_published_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.exam_papers_guard_publication() from public;

create trigger exam_papers_guard_publication
  before insert or update on public.exam_papers
  for each row execute function public.exam_papers_guard_publication();

create or replace function public.enforce_exam_paper_membership()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_subject uuid;
  v_type public.exam_paper_type;
  v_question_subject uuid;
  v_question_type public.question_type;
begin
  select subject_id, paper_type into v_subject, v_type
  from public.exam_papers where id = new.paper_id;
  select subject_id, question_type into v_question_subject, v_question_type
  from public.questions where id = new.question_id;

  if v_subject is null or v_question_subject is null then
    raise exception 'PAPER_OR_QUESTION_NOT_FOUND' using errcode = '23503';
  end if;
  if v_subject <> v_question_subject then
    raise exception 'PAPER_SUBJECT_MISMATCH' using errcode = '23514';
  end if;
  if v_type = 'objective' and v_question_type <> 'objective' then
    raise exception 'PAPER_TYPE_MISMATCH' using errcode = '23514';
  end if;
  if v_type = 'theory' and v_question_type <> 'theory' then
    raise exception 'PAPER_TYPE_MISMATCH' using errcode = '23514';
  end if;
  if v_type = 'practical' then
    raise exception 'PAPER_TYPE_UNSUPPORTED' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_exam_paper_membership() from public;

create trigger exam_paper_questions_enforce_membership
  before insert or update of paper_id, question_id on public.exam_paper_questions
  for each row execute function public.enforce_exam_paper_membership();

create or replace function public.enforce_exam_paper_definition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = new.id
      and (
        q.subject_id <> new.subject_id
        or (new.paper_type = 'objective' and q.question_type <> 'objective')
        or (new.paper_type = 'theory' and q.question_type <> 'theory')
        or new.paper_type = 'practical'
      )
  ) then
    raise exception 'PAPER_MEMBERS_INCOMPATIBLE' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_exam_paper_definition() from public;

create trigger exam_papers_enforce_definition
  before update of subject_id, paper_type on public.exam_papers
  for each row execute function public.enforce_exam_paper_definition();

-- Internal readiness function. It is deliberately not granted to clients.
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
  v_numbering_ok boolean;
  v_order_ok boolean;
  v_missing text[] := '{}';
  v_issues text[] := '{}';
begin
  select * into v_paper from public.exam_papers where id = p_paper_id;
  if not found then return null; end if;

  if nullif(trim(v_paper.exam_body), '') is null then v_missing := array_append(v_missing, 'exam_body'); end if;
  if nullif(trim(v_paper.examination), '') is null then v_missing := array_append(v_missing, 'examination'); end if;
  if v_paper.year is null then v_missing := array_append(v_missing, 'year'); end if;
  if nullif(trim(v_paper.paper_number), '') is null then v_missing := array_append(v_missing, 'paper_number'); end if;
  if v_paper.paper_type is null then v_missing := array_append(v_missing, 'paper_type'); end if;
  if v_paper.country_code is null then v_missing := array_append(v_missing, 'country_code'); end if;
  if v_paper.duration_minutes is null then v_missing := array_append(v_missing, 'duration_minutes'); end if;
  if nullif(trim(v_paper.instructions), '') is null then v_missing := array_append(v_missing, 'instructions'); end if;
  if v_paper.expected_question_count is null then v_missing := array_append(v_missing, 'expected_question_count'); end if;
  if v_paper.paper_type = 'practical' then v_issues := array_append(v_issues, 'unsupported_paper_type'); end if;

  select count(*)::integer,
         coalesce(min(epq.source_number) = 1 and max(epq.source_number) = count(*), false),
         coalesce(min(epq.display_order) = 1 and max(epq.display_order) = count(*), false)
    into v_member_count, v_numbering_ok, v_order_ok
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;

  if v_paper.expected_question_count is not null and v_member_count <> v_paper.expected_question_count then
    v_issues := array_append(v_issues, 'question_count_mismatch');
  end if;
  if v_member_count = 0 then v_issues := array_append(v_issues, 'no_questions'); end if;
  if v_member_count > 0 and not v_numbering_ok then v_issues := array_append(v_issues, 'source_number_gaps'); end if;
  if v_member_count > 0 and not v_order_ok then v_issues := array_append(v_issues, 'display_order_gaps'); end if;

  select count(*)::integer into v_ineligible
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

  return jsonb_build_object(
    'ready', cardinality(v_missing) = 0 and cardinality(v_issues) = 0,
    'missingDetails', to_jsonb(v_missing),
    'issues', to_jsonb(v_issues),
    'memberCount', v_member_count,
    'ineligibleCount', v_ineligible
  );
end;
$$;

revoke all on function public.exam_paper_readiness(uuid) from public, anon, authenticated;

create or replace function public.admin_exam_paper_readiness(p_paper_id uuid)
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
  return public.exam_paper_readiness(p_paper_id);
end;
$$;

revoke all on function public.admin_exam_paper_readiness(uuid) from public, anon;
grant execute on function public.admin_exam_paper_readiness(uuid) to authenticated;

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
    if v_before.status = 'archived' then
      raise exception 'PAPER_ARCHIVED' using errcode = '55000';
    end if;
    if v_before.status = 'published' and not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;

    update public.exam_papers set
      subject_id = v_subject,
      title = nullif(trim(payload ->> 'title'), ''),
      exam_body = nullif(upper(trim(payload ->> 'exam_body')), ''),
      examination = nullif(trim(payload ->> 'examination'), ''),
      year = nullif(payload ->> 'year', '')::smallint,
      paper_number = nullif(trim(payload ->> 'paper_number'), ''),
      paper_type = nullif(payload ->> 'paper_type', '')::public.exam_paper_type,
      session = nullif(payload ->> 'session', ''),
      country_code = nullif(upper(trim(payload ->> 'country_code')), ''),
      duration_minutes = nullif(payload ->> 'duration_minutes', '')::integer,
      instructions = nullif(trim(payload ->> 'instructions'), ''),
      expected_question_count = nullif(payload ->> 'expected_question_count', '')::integer,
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

revoke all on function public.admin_save_exam_paper(jsonb) from public, anon;
grant execute on function public.admin_save_exam_paper(jsonb) to authenticated;

create or replace function public.admin_set_exam_paper_status(p_paper_id uuid, p_status public.question_status)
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

revoke all on function public.admin_set_exam_paper_status(uuid, public.question_status) from public, anon;
grant execute on function public.admin_set_exam_paper_status(uuid, public.question_status) to authenticated;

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
  v_exists boolean;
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

  select exists (
    select 1 from public.exam_paper_questions where paper_id = v_paper and question_id = v_question
  ) into v_exists;

  insert into public.exam_paper_questions (
    paper_id, question_id, source_number, source_label, display_order, section, marks, added_by
  ) values (
    v_paper, v_question,
    (payload ->> 'source_number')::integer,
    nullif(trim(payload ->> 'source_label'), ''),
    (payload ->> 'display_order')::integer,
    nullif(trim(payload ->> 'section'), ''),
    nullif(payload ->> 'marks', '')::numeric,
    v_uid
  )
  on conflict (paper_id, question_id) do update set
    source_number = excluded.source_number,
    source_label = excluded.source_label,
    display_order = excluded.display_order,
    section = excluded.section,
    marks = excluded.marks;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    case when v_exists then 'update_exam_paper_question' else 'add_exam_paper_question' end,
    'exam_papers', v_paper,
    jsonb_build_object('questionId', v_question, 'sourceNumber', (payload ->> 'source_number')::integer)
  );
  return v_question;
exception
  when unique_violation then
    raise exception 'PAPER_NUMBER_OR_ORDER_CONFLICT' using errcode = '23505';
end;
$$;

revoke all on function public.admin_save_exam_paper_question(jsonb) from public, anon;
grant execute on function public.admin_save_exam_paper_question(jsonb) to authenticated;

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

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'remove_exam_paper_question', 'exam_papers', p_paper_id, jsonb_build_object('questionId', p_question_id));
  return p_question_id;
end;
$$;

revoke all on function public.admin_remove_exam_paper_question(uuid, uuid) from public, anon;
grant execute on function public.admin_remove_exam_paper_question(uuid, uuid) to authenticated;

alter table public.exam_papers enable row level security;
alter table public.exam_paper_questions enable row level security;

create policy exam_papers_admin_select on public.exam_papers
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));
create policy exam_paper_questions_admin_select on public.exam_paper_questions
  for select to authenticated
  using ((select public.admin_has_permission('content.view')));

revoke all on table public.exam_papers from anon, authenticated;
revoke all on table public.exam_paper_questions from anon, authenticated;
grant select on table public.exam_papers to authenticated;
grant select on table public.exam_paper_questions to authenticated;

comment on function public.admin_exam_paper_readiness(uuid) is
  'Current readiness for admin UI. A published paper is student-available only while ready is true.';
comment on function public.admin_save_exam_paper(jsonb) is
  'Creates or updates a draft/published paper. Requires content.edit; changing a published paper also needs content.publish.';
comment on function public.admin_set_exam_paper_status(uuid, public.question_status) is
  'Publishes, withdraws, archives or restores a paper. Publishing requires live readiness and content.publish.';
