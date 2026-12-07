-- Theory assessment and manual marking. Earlier migrations are unchanged.
--
-- Markers hold assessments.mark. They review submitted theory Past Paper attempts
-- against the frozen attempt snapshot and award marks by hand. There is no automatic
-- or AI scoring. Submitted responses are never rewritten.
--
-- Maximum marks come only from the frozen snapshot:
--   * parts mode: every answerable part has explicit marks; the maximum is their sum.
--   * whole mode: otherwise, the frozen question marks are the maximum.
--   * unconfigured: neither exists. The question cannot be finalised. No maximum is
--     invented from the current paper after the student has sat it.
--   * conflict: part marks and question marks disagree. Finalisation is blocked.
--
-- Drafts live in theory_assessments / theory_assessment_marks / theory_assessment_questions.
-- Students never read these tables. The student payload only gains an assessment block
-- after finalisation. exam_attempts scores stay null for theory, so objective metrics
-- are not mixed with theory marks.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('assessments.mark', '{students.view}', true, 23)
on conflict (key) do update
set requires = excluded.requires,
    delegable = excluded.delegable,
    sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

create table public.theory_assessments (
  attempt_id uuid primary key references public.exam_attempts (id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'marked')),
  revision bigint not null default 1 check (revision >= 1),
  awarded_total numeric(8, 2),
  maximum_total numeric(8, 2),
  percentage numeric(5, 2),
  assessed_by uuid references public.profiles (id) on delete restrict,
  assessed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'in_progress' and awarded_total is null and maximum_total is null and percentage is null
      and assessed_by is null and assessed_at is null)
    or (status = 'marked' and awarded_total is not null and maximum_total is not null and percentage is not null
      and assessed_by is not null and assessed_at is not null)
  ),
  check (maximum_total is null or maximum_total > 0),
  check (awarded_total is null or (awarded_total >= 0 and awarded_total <= maximum_total)),
  check (percentage is null or (percentage >= 0 and percentage <= 100))
);

comment on table public.theory_assessments is
  'One manual assessment per submitted theory attempt. No row means awaiting assessment. Marked rows are final.';

create table public.theory_assessment_marks (
  attempt_question_id uuid not null references public.attempt_questions (id) on delete cascade,
  node_key text not null,
  marks_awarded numeric(6, 2) not null check (marks_awarded >= 0),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (attempt_question_id, node_key)
);

comment on table public.theory_assessment_marks is
  'Awarded marks per frozen answerable part. node_key '''' is the whole question.';

create table public.theory_assessment_questions (
  attempt_question_id uuid primary key references public.attempt_questions (id) on delete cascade,
  attempt_id uuid not null references public.theory_assessments (attempt_id) on delete cascade,
  comment text check (comment is null or char_length(comment) between 1 and 1000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.theory_assessment_questions is
  'Optional marker comment per selected question. Shown to the student only after finalisation.';

create index theory_assessment_questions_attempt_idx on public.theory_assessment_questions (attempt_id);

create index if not exists exam_attempts_theory_submitted_idx
  on public.exam_attempts (submitted_at, id)
  where status in ('submitted', 'auto_submitted') and (practice_setup ->> 'questionType') = 'theory';

alter table public.theory_assessments enable row level security;
alter table public.theory_assessment_marks enable row level security;
alter table public.theory_assessment_questions enable row level security;
revoke all on table public.theory_assessments from public, anon, authenticated;
revoke all on table public.theory_assessment_marks from public, anon, authenticated;
revoke all on table public.theory_assessment_questions from public, anon, authenticated;

-- A finalised assessment cannot change. Deletes stay possible so an attempt cascade
-- is never blocked; no client role can delete these rows.
create or replace function public.theory_assessment_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_attempt uuid;
begin
  if tg_table_name = 'theory_assessments' then
    if old.status = 'marked' then
      raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if tg_table_name = 'theory_assessment_questions' then
    v_attempt := new.attempt_id;
  else
    select aq.attempt_id into v_attempt
    from public.attempt_questions aq
    where aq.id = new.attempt_question_id;
  end if;

  if exists (
    select 1 from public.theory_assessments ta
    where ta.attempt_id = v_attempt and ta.status = 'marked'
  ) then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.theory_assessment_protect() from public, anon, authenticated;

create trigger theory_assessments_protect
  before update on public.theory_assessments
  for each row execute function public.theory_assessment_protect();
create trigger theory_assessment_marks_protect
  before insert or update on public.theory_assessment_marks
  for each row execute function public.theory_assessment_protect();
create trigger theory_assessment_questions_protect
  before insert or update on public.theory_assessment_questions
  for each row execute function public.theory_assessment_protect();

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.theory_marker_actor()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'ASSESSMENT_FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.theory_marker_actor() from public, anon, authenticated;

-- Mark targets for one frozen question. Reads the snapshot only.
create or replace function public.theory_assessment_scheme(p_snapshot jsonb, p_maximum numeric)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_answerable integer;
  v_marked integer;
  v_sum numeric;
  v_targets jsonb;
begin
  select
    count(*)::integer,
    count(*) filter (where coalesce(nullif(n ->> 'marks', '')::numeric, 0) > 0)::integer,
    coalesce(sum(nullif(n ->> 'marks', '')::numeric) filter (where coalesce(nullif(n ->> 'marks', '')::numeric, 0) > 0), 0)
  into v_answerable, v_marked, v_sum
  from jsonb_array_elements(coalesce(p_snapshot -> 'nodes', '[]'::jsonb)) n
  where coalesce((n ->> 'answerable')::boolean, false);

  if v_answerable > 0 and v_marked = v_answerable then
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', coalesce(n ->> 'key', ''),
      'label', n ->> 'label',
      'maximum', (n ->> 'marks')::numeric
    ) order by ord), '[]'::jsonb)
    into v_targets
    from jsonb_array_elements(coalesce(p_snapshot -> 'nodes', '[]'::jsonb)) with ordinality as e(n, ord)
    where coalesce((n ->> 'answerable')::boolean, false);
    return jsonb_build_object(
      'mode', case when p_maximum is not null and p_maximum <> v_sum then 'conflict' else 'parts' end,
      'maximum', v_sum,
      'questionMaximum', p_maximum,
      'targets', v_targets
    );
  end if;

  if p_maximum is not null and p_maximum > 0 then
    return jsonb_build_object(
      'mode', 'whole',
      'maximum', p_maximum,
      'questionMaximum', p_maximum,
      'targets', jsonb_build_array(jsonb_build_object('key', '', 'label', null, 'maximum', p_maximum))
    );
  end if;

  return jsonb_build_object('mode', 'unconfigured', 'maximum', null, 'questionMaximum', p_maximum, 'targets', '[]'::jsonb);
end;
$$;

revoke all on function public.theory_assessment_scheme(jsonb, numeric) from public, anon, authenticated;

create or replace function public.theory_assessment_attempt(p_attempt_id uuid, p_lock boolean)
returns public.exam_attempts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
begin
  if p_lock then
    select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  else
    select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  end if;
  if not found
     or v_attempt.learning_mode is distinct from 'past_paper'
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') <> 'theory'
     or v_attempt.status not in ('submitted', 'auto_submitted') then
    raise exception 'ASSESSMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_attempt;
end;
$$;

revoke all on function public.theory_assessment_attempt(uuid, boolean) from public, anon, authenticated;

-- Everything that blocks finalisation. Empty array means ready.
create or replace function public.theory_assessment_issues(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_issues jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_target jsonb;
  v_mark numeric;
  v_selected integer := 0;
  v_missing boolean;
  v_over boolean;
begin
  if not public.student_theory_selection_ready(p_attempt_id) then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'selection_incomplete'));
  end if;

  for v_row in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    if v_scheme ->> 'mode' = 'unconfigured' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'marks_not_configured', 'attemptQuestionId', v_row.id));
      continue;
    end if;
    if v_scheme ->> 'mode' = 'conflict' then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'part_marks_conflict', 'attemptQuestionId', v_row.id));
    end if;
    v_missing := false;
    v_over := false;
    for v_target in select value from jsonb_array_elements(v_scheme -> 'targets') loop
      select m.marks_awarded into v_mark
      from public.theory_assessment_marks m
      where m.attempt_question_id = v_row.id and m.node_key = v_target ->> 'key';
      if not found then
        v_missing := true;
      elsif v_mark < 0 or v_mark > (v_target ->> 'maximum')::numeric then
        v_over := true;
      end if;
    end loop;
    if v_missing then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'not_reviewed', 'attemptQuestionId', v_row.id));
    end if;
    if v_over then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'above_maximum', 'attemptQuestionId', v_row.id));
    end if;
  end loop;

  if v_selected = 0 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('code', 'nothing_selected'));
  end if;
  return v_issues;
end;
$$;

revoke all on function public.theory_assessment_issues(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Marker RPCs
-- ---------------------------------------------------------------------------

create or replace function public.admin_theory_marking_queue(
  p_subject_id uuid default null,
  p_paper_id uuid default null,
  p_status text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_out jsonb;
begin
  if v_status is not null and v_status not in ('awaiting', 'in_progress', 'marked') then
    raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'ASSESSMENT_BAD_REQUEST' using errcode = '22023';
  end if;

  with base as (
    select
      a.id,
      a.student_id,
      p.full_name,
      a.subject_id,
      s.name as subject_name,
      a.exam_paper_id,
      a.paper_snapshot,
      a.status,
      a.submitted_at,
      a.practice_setup,
      case
        when ta.attempt_id is null then 'awaiting'
        when ta.status = 'marked' then 'marked'
        else 'in_progress'
      end as marking_status,
      ta.awarded_total,
      ta.maximum_total,
      ta.percentage,
      (
        select count(*)::integer from public.attempt_questions aq
        where aq.attempt_id = a.id and aq.selected_for_submission
      ) as selected
    from public.exam_attempts a
    join public.profiles p on p.id = a.student_id
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.learning_mode = 'past_paper'
      and (a.practice_setup ->> 'questionType') = 'theory'
      and a.status in ('submitted', 'auto_submitted')
  ),
  filtered as (
    select * from base
    where (p_subject_id is null or subject_id = p_subject_id)
      and (p_paper_id is null or exam_paper_id = p_paper_id)
      and (v_status is null or marking_status = v_status)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', p_limit,
    'offset', p_offset,
    'counts', (
      select jsonb_build_object(
        'awaiting', count(*) filter (where marking_status = 'awaiting'),
        'inProgress', count(*) filter (where marking_status = 'in_progress'),
        'marked', count(*) filter (where marking_status = 'marked')
      ) from base
    ),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object('id', subject_id, 'name', subject_name) order by subject_name)
      from (select distinct subject_id, subject_name from base) x
    ), '[]'::jsonb),
    'papers', coalesce((
      select jsonb_agg(jsonb_build_object('id', exam_paper_id, 'subjectId', subject_id, 'title', title, 'year', year) order by year desc nulls last, title)
      from (
        select distinct on (exam_paper_id) exam_paper_id, subject_id,
          paper_snapshot ->> 'title' as title,
          nullif(paper_snapshot ->> 'year', '')::integer as year
        from base
        where exam_paper_id is not null
        order by exam_paper_id, submitted_at desc
      ) x
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'attemptId', id,
        'studentId', student_id,
        'studentName', full_name,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'paperId', exam_paper_id,
        'paperTitle', paper_snapshot ->> 'title',
        'paperYear', nullif(paper_snapshot ->> 'year', '')::integer,
        'attemptStatus', status,
        'submittedAt', submitted_at,
        'selected', selected,
        'answered', coalesce(nullif(practice_setup #>> '{resultCounts,answered}', '')::integer, 0),
        'unanswered', coalesce(nullif(practice_setup #>> '{resultCounts,unanswered}', '')::integer, 0),
        'markingStatus', marking_status,
        'awardedTotal', awarded_total,
        'maximumTotal', maximum_total,
        'percentage', percentage
      ) order by sort_rank, submitted_at, id)
      from (
        select f.*, case marking_status when 'awaiting' then 0 when 'in_progress' then 1 else 2 end as sort_rank
        from filtered f
        order by sort_rank, submitted_at, id
        limit p_limit offset p_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

revoke all on function public.admin_theory_marking_queue(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_theory_marking_queue(uuid, uuid, text, integer, integer) to authenticated;

create or replace function public.admin_theory_assessment(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_scheme jsonb;
  v_selected integer := 0;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, false);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;

  for v_row in
    select aq.id, aq.display_order, aq.question_id, aq.question_snapshot, aq.maximum_marks,
           aa.theory_responses,
           (
             q.id is null
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    v_scheme := public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'maximumMarks', v_row.maximum_marks,
      'scheme', v_scheme,
      'marks', coalesce((
        select jsonb_object_agg(m.node_key, m.marks_awarded)
        from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
      ), '{}'::jsonb),
      'comment', (select c.comment from public.theory_assessment_questions c where c.attempt_question_id = v_row.id),
      'contentChanged', v_row.content_changed,
      'guide', coalesce((
        select jsonb_agg(jsonb_build_object(
          'pointText', mp.point_text,
          'marks', mp.marks,
          'partKey', part.stable_key,
          'partLabel', part.source_label
        ) order by mp.display_order, mp.id)
        from public.theory_marking_points mp
        left join public.theory_question_parts part on part.id = mp.part_id
        where mp.question_id = v_row.question_id
      ), '[]'::jsonb)
    ));
  end loop;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'attemptStatus', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'submittedAt', v_attempt.submitted_at,
    'timeUsedSeconds', v_attempt.time_used_seconds,
    'student', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = v_attempt.student_id),
    'subject', (select jsonb_build_object('id', s.id, 'name', s.name) from public.subjects s where s.id = v_attempt.subject_id),
    'paper', v_attempt.paper_snapshot,
    'selected', v_selected,
    'resultCounts', v_attempt.practice_setup -> 'resultCounts',
    'assessment', jsonb_build_object(
      'status', case when v_assessment.attempt_id is null then 'awaiting' when v_assessment.status = 'marked' then 'marked' else 'in_progress' end,
      'revision', coalesce(v_assessment.revision, 0),
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at,
      'assessedByName', (select p.full_name from public.profiles p where p.id = v_assessment.assessed_by),
      'updatedAt', v_assessment.updated_at,
      'updatedByName', (select p.full_name from public.profiles p where p.id = v_assessment.updated_by)
    ),
    'issues', public.theory_assessment_issues(p_attempt_id),
    'questions', v_items
  );
end;
$$;

revoke all on function public.admin_theory_assessment(uuid) from public, anon;
grant execute on function public.admin_theory_assessment(uuid) to authenticated;

-- Saves one question's marks and comment. The given marks replace that question's
-- marks; null or missing keys clear a mark. Repeating a save that already matches is
-- a no-op and ignores the revision. Any other change needs the current revision.
create or replace function public.admin_save_theory_assessment_question(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_marks jsonb,
  p_comment text,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_scheme jsonb;
  v_desired jsonb := '{}'::jsonb;
  v_current jsonb;
  v_key text;
  v_value jsonb;
  v_mark numeric;
  v_max numeric;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_current_comment text;
  v_revision bigint;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_question.selected_for_submission then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_marks is not null and jsonb_typeof(p_marks) <> 'object' then
    raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
  end if;
  if v_comment is not null and char_length(v_comment) > 1000 then
    raise exception 'ASSESSMENT_COMMENT_TOO_LONG' using errcode = '22023';
  end if;

  v_scheme := public.theory_assessment_scheme(v_question.question_snapshot, v_question.maximum_marks);
  for v_key, v_value in select key, value from jsonb_each(coalesce(p_marks, '{}'::jsonb)) loop
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    if v_scheme ->> 'mode' = 'unconfigured' then
      raise exception 'ASSESSMENT_MARKS_NOT_CONFIGURED' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    select (t ->> 'maximum')::numeric into v_max
    from jsonb_array_elements(v_scheme -> 'targets') t
    where t ->> 'key' = v_key;
    if not found then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_mark := (v_value #>> '{}')::numeric;
    if v_mark < 0 then
      raise exception 'ASSESSMENT_MARK_NEGATIVE' using errcode = '22023';
    end if;
    if v_mark > v_max then
      raise exception 'ASSESSMENT_MARK_ABOVE_MAXIMUM' using errcode = '22023';
    end if;
    if v_mark <> round(v_mark, 2) then
      raise exception 'ASSESSMENT_MARK_INVALID' using errcode = '22023';
    end if;
    v_desired := v_desired || jsonb_build_object(v_key, v_mark);
  end loop;

  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;
  if found and v_assessment.status = 'marked' then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;
  v_revision := coalesce(v_assessment.revision, 0);

  select coalesce(jsonb_object_agg(m.node_key, m.marks_awarded), '{}'::jsonb) into v_current
  from public.theory_assessment_marks m where m.attempt_question_id = v_question.id;
  select c.comment into v_current_comment
  from public.theory_assessment_questions c where c.attempt_question_id = v_question.id;

  if v_current = v_desired and v_current_comment is not distinct from v_comment then
    return jsonb_build_object('revision', v_revision, 'changed', false);
  end if;
  -- Deterministic business conflict: P0001, never the retryable 40001.
  if p_expected_revision is distinct from v_revision then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  if v_assessment.attempt_id is null then
    insert into public.theory_assessments (attempt_id, status, revision, created_by, updated_by, created_at, updated_at)
    values (p_attempt_id, 'in_progress', 1, v_uid, v_uid, v_now, v_now);
    v_revision := 1;
  else
    update public.theory_assessments
    set revision = revision + 1, updated_by = v_uid, updated_at = v_now
    where attempt_id = p_attempt_id
    returning revision into v_revision;
  end if;

  delete from public.theory_assessment_marks
  where attempt_question_id = v_question.id and not (v_desired ? node_key);
  insert into public.theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
  select v_question.id, d.key, (d.value #>> '{}')::numeric, v_uid, v_now
  from jsonb_each(v_desired) d
  on conflict (attempt_question_id, node_key) do update
  set marks_awarded = excluded.marks_awarded, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  where public.theory_assessment_marks.marks_awarded is distinct from excluded.marks_awarded;

  if v_comment is null then
    delete from public.theory_assessment_questions where attempt_question_id = v_question.id;
  else
    insert into public.theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
    values (v_question.id, p_attempt_id, v_comment, v_uid, v_now)
    on conflict (attempt_question_id) do update
    set comment = excluded.comment, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;

  return jsonb_build_object('revision', v_revision, 'changed', true);
end;
$$;

revoke all on function public.admin_save_theory_assessment_question(uuid, uuid, jsonb, text, bigint) from public, anon;
grant execute on function public.admin_save_theory_assessment_question(uuid, uuid, jsonb, text, bigint) to authenticated;

create or replace function public.admin_finalise_theory_assessment(p_attempt_id uuid, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_issues jsonb;
  v_awarded numeric := 0;
  v_maximum numeric := 0;
  v_percentage numeric;
  v_row record;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);
  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id for update;

  if found and v_assessment.status = 'marked' then
    return jsonb_build_object(
      'changed', false,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at
    );
  end if;
  if p_expected_revision is distinct from coalesce(v_assessment.revision, 0) then
    raise exception 'ASSESSMENT_CONFLICT' using errcode = 'P0001';
  end if;

  v_issues := public.theory_assessment_issues(p_attempt_id);
  if jsonb_array_length(v_issues) > 0 or v_assessment.attempt_id is null then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = v_issues::text;
  end if;

  for v_row in
    select aq.id, aq.question_snapshot, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
  loop
    v_count := v_count + 1;
    v_maximum := v_maximum + (public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks) ->> 'maximum')::numeric;
    v_awarded := v_awarded + coalesce((
      select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
    ), 0);
  end loop;

  if v_maximum <= 0 or v_awarded < 0 or v_awarded > v_maximum then
    raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001', detail = '[{"code":"total_inconsistent"}]';
  end if;
  v_percentage := round(100.0 * v_awarded / v_maximum, 2);

  update public.theory_assessments
  set status = 'marked',
      awarded_total = v_awarded,
      maximum_total = v_maximum,
      percentage = v_percentage,
      assessed_by = v_uid,
      assessed_at = v_now,
      revision = revision + 1,
      updated_by = v_uid,
      updated_at = v_now
  where attempt_id = p_attempt_id
  returning * into v_assessment;

  perform public.admin_write_audit(
    v_uid,
    'finalise_theory_assessment',
    'exam_attempt',
    p_attempt_id,
    jsonb_build_object(
      'studentId', v_attempt.student_id,
      'paperId', v_attempt.exam_paper_id,
      'questions', v_count,
      'awardedTotal', v_awarded,
      'maximumTotal', v_maximum,
      'percentage', v_percentage
    )
  );

  return jsonb_build_object(
    'changed', true,
    'revision', v_assessment.revision,
    'awardedTotal', v_awarded,
    'maximumTotal', v_maximum,
    'percentage', v_percentage,
    'assessedAt', v_now
  );
end;
$$;

revoke all on function public.admin_finalise_theory_assessment(uuid, bigint) from public, anon;
grant execute on function public.admin_finalise_theory_assessment(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Student payload: results appear only after finalisation. Draft marks, the
-- marking guide, suggestions and the assessor are never included.
-- ---------------------------------------------------------------------------

create or replace function public.student_theory_learning_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_answered integer := 0;
  v_unanswered integer := 0;
  v_selected integer := 0;
  v_target integer := 0;
  v_complete boolean;
  v_rule text;
  v_config jsonb;
  v_required_ids text[];
  v_marked public.theory_assessments%rowtype;
  v_is_marked boolean := false;
  v_result jsonb;
  v_question_result jsonb;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.student_id is distinct from v_uid then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'theory' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;

  if v_attempt.status in ('submitted', 'auto_submitted') then
    select * into v_marked from public.theory_assessments
    where attempt_id = p_attempt_id and status = 'marked';
    v_is_marked := found;
  end if;

  v_rule := coalesce(v_attempt.paper_snapshot ->> 'questionSelectionRule', 'answer_all');
  v_config := coalesce(v_attempt.paper_snapshot -> 'questionSelectionConfig', '{}'::jsonb);
  select coalesce(array_agg(value), '{}'::text[])
    into v_required_ids
  from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
  if v_rule = 'answer_any' then
    v_target := coalesce(nullif(v_config ->> 'count', '')::integer, 0);
  elsif v_rule = 'required_plus_any' then
    v_target := coalesce(cardinality(v_required_ids), 0) + coalesce(nullif(v_config ->> 'additionalCount', '')::integer, 0);
  else
    select count(*)::integer into v_target from public.attempt_questions where attempt_id = p_attempt_id;
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.display_order, aq.question_id, aq.selected_for_submission, aq.question_snapshot,
           aq.maximum_marks, aa.theory_responses, aa.answered_at, aa.flagged_at,
           (
             q.id is null
             or q.status is distinct from 'published'
             or q.version is distinct from nullif(aq.question_snapshot ->> 'version', '')::integer
           ) as content_changed
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    left join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    select bool_and(nullif(trim(coalesce(v_row.theory_responses -> (node ->> 'key') ->> 'text', '')), '') is not null)
      into v_complete
    from jsonb_array_elements(coalesce(v_row.question_snapshot -> 'nodes', '[]'::jsonb)) node
    where coalesce((node ->> 'answerable')::boolean, false);
    if v_row.selected_for_submission then
      v_selected := v_selected + 1;
      if coalesce(v_complete, false) then v_answered := v_answered + 1; else v_unanswered := v_unanswered + 1; end if;
    end if;

    v_question_result := null;
    if v_is_marked and v_row.selected_for_submission then
      v_question_result := jsonb_build_object(
        'awarded', coalesce((
          select sum(m.marks_awarded) from public.theory_assessment_marks m
          where m.attempt_question_id = v_row.attempt_question_id
        ), 0),
        'maximum', public.theory_assessment_scheme(v_row.question_snapshot, v_row.maximum_marks) -> 'maximum',
        'marks', coalesce((
          select jsonb_object_agg(m.node_key, m.marks_awarded) from public.theory_assessment_marks m
          where m.attempt_question_id = v_row.attempt_question_id
        ), '{}'::jsonb),
        'comment', (
          select c.comment from public.theory_assessment_questions c
          where c.attempt_question_id = v_row.attempt_question_id
        )
      );
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.attempt_question_id,
      'displayOrder', v_row.display_order,
      'question', v_row.question_snapshot,
      'responses', coalesce(v_row.theory_responses, '{}'::jsonb),
      'selection', null,
      'selectionRevision', 0,
      'answeredAt', v_row.answered_at,
      'checkedAt', null,
      'included', v_row.selected_for_submission,
      'required', v_row.question_id::text = any(v_required_ids),
      'flagged', v_row.flagged_at is not null,
      'contentChanged', v_row.content_changed,
      'feedback', null,
      'assessment', v_question_result
    ));
  end loop;

  if v_attempt.status in ('submitted', 'auto_submitted') then
    v_result := case
      when v_is_marked then jsonb_build_object(
        'status', 'marked',
        'awarded', v_marked.awarded_total,
        'maximum', v_marked.maximum_total,
        'percentage', v_marked.percentage,
        'assessedAt', v_marked.assessed_at
      )
      else jsonb_build_object('status', 'awaiting')
    end;
  end if;

  return jsonb_build_object(
    'attemptId', v_attempt.id,
    'subjectId', v_attempt.subject_id,
    'mode', v_attempt.mode,
    'learningMode', v_attempt.learning_mode,
    'status', v_attempt.status,
    'startedAt', v_attempt.started_at,
    'expiresAt', v_attempt.expires_at,
    'serverNow', clock_timestamp(),
    'submittedAt', v_attempt.submitted_at,
    'practiceSetup', v_attempt.practice_setup,
    'paper', v_attempt.paper_snapshot,
    'objectiveScore', null,
    'maximumScore', null,
    'percentage', null,
    'questions', v_items,
    'counts', jsonb_build_object('answered', v_answered, 'unanswered', v_unanswered, 'selected', v_selected, 'selectionTarget', v_target),
    'review', null,
    'assessment', v_result
  );
end;
$$;

revoke all on function public.student_theory_learning_payload(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Progress. Objective accuracy and assessment accuracy are unchanged except that
-- theory attempts no longer count as objective unanswered questions or objective
-- Past Papers. Finalised theory marks are reported separately. Unmarked theory
-- submissions count as awaiting and never as a percentage.
-- ---------------------------------------------------------------------------

create or replace function public.student_progress_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_out jsonb;
begin
  with attempts as (
    select
      a.id,
      a.subject_id,
      a.status,
      a.submitted_at,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.status in ('submitted', 'auto_submitted') as completed,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      coalesce(ta.status = 'marked', false) as theory_marked,
      ta.awarded_total,
      ta.maximum_total
    from public.exam_attempts a
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.student_id = v_uid
  ),
  scored as (
    select
      att.subject_id,
      att.submitted_at,
      att.delivery,
      att.completed,
      aa.checked_at,
      aa.is_correct,
      case
        when (aq.question_snapshot ->> 'topicId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (aq.question_snapshot ->> 'topicId')::uuid
        else null
      end as topic_id,
      nullif(aq.question_snapshot ->> 'topicName', '') as topic_name
    from attempts att
    join public.attempt_questions aq on aq.attempt_id = att.id
    join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = v_uid
    where aa.is_correct is not null
      and not att.theory
      and (att.completed or aa.checked_at is not null)
  ),
  unanswered as (
    select att.subject_id, count(*)::integer as unanswered
    from attempts att
    join public.attempt_questions aq on aq.attempt_id = att.id
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id and aa.student_id = v_uid
    where att.completed
      and not att.theory
      and (aa.id is null or aa.is_correct is null)
    group by att.subject_id
  ),
  theory as (
    select
      subject_id,
      count(*) filter (where theory_marked)::integer as assessed,
      count(*) filter (where not theory_marked)::integer as awaiting,
      coalesce(sum(awarded_total) filter (where theory_marked), 0) as awarded,
      coalesce(sum(maximum_total) filter (where theory_marked), 0) as maximum
    from attempts
    where completed and theory
    group by subject_id
  ),
  subjects as (
    select
      s.id,
      s.name,
      s.slug,
      coalesce(sc.scored, 0) as scored,
      coalesce(sc.correct, 0) as correct,
      coalesce(sc.assessment_scored, 0) as assessment_scored,
      coalesce(sc.assessment_correct, 0) as assessment_correct,
      coalesce(u.unanswered, 0) as unanswered,
      coalesce(th.assessed, 0) as theory_assessed,
      coalesce(th.awaiting, 0) as theory_awaiting,
      coalesce(th.awarded, 0) as theory_awarded,
      coalesce(th.maximum, 0) as theory_maximum
    from public.subjects s
    left join (
      select
        subject_id,
        count(*)::integer as scored,
        count(*) filter (where is_correct)::integer as correct,
        count(*) filter (where completed and delivery in ('past_paper', 'mock_end'))::integer as assessment_scored,
        count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end'))::integer as assessment_correct
      from scored
      group by subject_id
    ) sc on sc.subject_id = s.id
    left join unanswered u on u.subject_id = s.id
    left join theory th on th.subject_id = s.id
    where coalesce(sc.scored, 0) > 0 or coalesce(u.unanswered, 0) > 0
      or coalesce(th.assessed, 0) > 0 or coalesce(th.awaiting, 0) > 0
  ),
  topics as (
    select
      sc.subject_id,
      sc.topic_id,
      (array_agg(sc.topic_name order by coalesce(sc.checked_at, sc.submitted_at) desc nulls last))[1] as topic_name,
      count(*)::integer as scored,
      count(*) filter (where sc.is_correct)::integer as correct
    from scored sc
    where sc.topic_id is not null
    group by sc.subject_id, sc.topic_id
  )
  select jsonb_build_object(
    'minimumEvidence', 5,
    'weakAccuracyBelow', 60,
    'completed', jsonb_build_object(
      'learn', (select count(*) from attempts where completed and delivery = 'learn'),
      'pastPaper', (select count(*) from attempts where completed and delivery = 'past_paper' and not theory),
      'mockInstant', (select count(*) from attempts where completed and delivery = 'mock_instant'),
      'mockEnd', (select count(*) from attempts where completed and delivery = 'mock_end'),
      'theoryAssessed', (select count(*) from attempts where completed and theory and theory_marked)
    ),
    'scoredAnswers', (select count(*) from scored),
    'correctAnswers', (select count(*) from scored where is_correct),
    'unanswered', (select coalesce(sum(unanswered), 0) from unanswered),
    'accuracy', (
      select case when count(*) = 0 then null else round(100.0 * count(*) filter (where is_correct) / count(*), 1) end
      from scored
    ),
    'assessment', (
      select jsonb_build_object(
        'scored', count(*) filter (where completed and delivery in ('past_paper', 'mock_end')),
        'correct', count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end')),
        'accuracy', case
          when count(*) filter (where completed and delivery in ('past_paper', 'mock_end')) = 0 then null
          else round(
            100.0 * count(*) filter (where is_correct and completed and delivery in ('past_paper', 'mock_end'))
            / count(*) filter (where completed and delivery in ('past_paper', 'mock_end')),
            1
          )
        end
      )
      from scored
    ),
    'theory', (
      select jsonb_build_object(
        'assessed', coalesce(sum(assessed), 0),
        'awaiting', coalesce(sum(awaiting), 0),
        'awarded', coalesce(sum(awarded), 0),
        'maximum', coalesce(sum(maximum), 0),
        'percentage', case when coalesce(sum(maximum), 0) = 0 then null else round(100.0 * sum(awarded) / sum(maximum), 1) end
      )
      from theory
    ),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'slug', slug, 'scored', scored, 'correct', correct, 'unanswered', unanswered,
        'accuracy', case when scored = 0 then null else round(100.0 * correct / scored, 1) end,
        'assessmentScored', assessment_scored,
        'assessmentCorrect', assessment_correct,
        'assessmentAccuracy', case when assessment_scored = 0 then null else round(100.0 * assessment_correct / assessment_scored, 1) end,
        'theoryAssessed', theory_assessed,
        'theoryAwaiting', theory_awaiting,
        'theoryAwarded', theory_awarded,
        'theoryMaximum', theory_maximum,
        'theoryPercentage', case when theory_maximum = 0 then null else round(100.0 * theory_awarded / theory_maximum, 1) end
      ) order by name)
      from subjects
    ), '[]'::jsonb),
    'weakTopics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subjectId', t.subject_id,
        'subjectSlug', s.slug,
        'topicId', t.topic_id,
        'topicName', t.topic_name,
        'scored', t.scored,
        'correct', t.correct,
        'accuracy', round(100.0 * t.correct / t.scored, 1),
        'practiseAvailable', exists (
          select 1 from public.topics topic
          join public.subjects subject on subject.id = topic.subject_id
          where topic.id = t.topic_id and topic.subject_id = t.subject_id and topic.is_active and subject.is_active
            and exists (
              select 1 from public.questions q
              where q.topic_id = topic.id and q.subject_id = subject.id
                and q.question_type = 'objective' and q.status = 'published'
            )
        )
      ) order by (100.0 * t.correct / t.scored), t.scored desc)
      from topics t
      join public.subjects s on s.id = t.subject_id
      where t.scored >= 5 and t.correct * 100 < 60 * t.scored
    ), '[]'::jsonb),
    'limitedTopics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subjectId', t.subject_id,
        'subjectSlug', s.slug,
        'topicId', t.topic_id,
        'topicName', t.topic_name,
        'scored', t.scored,
        'correct', t.correct,
        'accuracy', round(100.0 * t.correct / t.scored, 1)
      ) order by t.scored desc, s.name)
      from topics t
      join public.subjects s on s.id = t.subject_id
      where t.scored < 5
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_mode text := nullif(trim(coalesce(p_mode, 'all')), '');
  v_limit integer;
  v_offset integer;
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 10;
  elsif p_limit between 1 and 20 then
    v_limit := p_limit;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_offset is null then
    v_offset := 0;
  elsif p_offset between 0 and 100000 then
    v_offset := p_offset;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  with rows as (
    select
      a.id,
      a.subject_id,
      s.name as subject_name,
      s.slug as subject_slug,
      a.learning_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'instant'
        when a.learning_mode = 'mock' then 'end'
        else null
      end as feedback_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.submitted_at,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then a.percentage
        when ta.status = 'marked' then ta.percentage
        else null
      end as percentage,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then null
        when ta.status = 'marked' then 'marked'
        else 'awaiting'
      end as assessment_status
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
  ),
  filtered as (
    select * from rows where v_mode is null or delivery = v_mode
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', v_limit,
    'offset', v_offset,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'subjectSlug', subject_slug,
        'learningMode', learning_mode,
        'feedbackMode', feedback_mode,
        'submittedAt', submitted_at,
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status
      ) order by submitted_at desc, id desc)
      from (
        select * from filtered
        order by submitted_at desc, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

revoke all on function public.student_progress_summary() from public, anon;
grant execute on function public.student_progress_summary() to authenticated;

revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;

comment on function public.student_progress_summary() is
  'Active student only. Objective accuracy and assessment are unchanged. Theory reports finalised manual marks separately; unmarked theory never has a percentage. No answer keys or marking guides.';

comment on function public.student_progress_history(text, uuid, integer, integer) is
  'Active student only. One page of completed attempts. Theory shows a percentage only after finalisation.';
