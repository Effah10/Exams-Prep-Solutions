-- 020: optional topics, explicit difficulty classification and publication timestamps.
--
-- Additive. Requires 011, 018 and 019 to be installed first (replaces admin_save_question_core from
-- 018 and the practice availability/start functions from 011; 019's functions are untouched).
-- Existing questions keep their subject, topic and difficulty values. Existing attempts keep their
-- frozen snapshots. No row is updated by this migration.
--
-- Topics
--   * questions.topic_id is optional. When set, it must still belong to the question's subject.
--   * General subject practice ("All topics") includes published questions without a topic.
--     Topic practice never does. A question under an inactive topic stays ineligible everywhere.
--
-- Difficulty
--   * NULL means Unclassified. easy / medium / hard are shown as Easy / Standard / Challenging.
--   * difficulty_reviewed_at / difficulty_reviewed_by record a deliberate classification by an admin
--     with content.edit. Only this table's trigger writes them; caller-supplied values are ignored.
--     A classification is reviewed when it is set or changed by such an admin, or when that admin
--     confirms an unchanged value (see questions_guard_review_and_publication).
--   * Existing values are left unreviewed: the old default of 'medium' does not prove a choice.
--
-- Publication
--   * first_published_at: set once, the first time a question whose history is known is published.
--   * last_published_at: set on every transition into published (first publication included).
--   * Unpublishing or archiving keeps both. Edits to a published question change neither.
--   * publication_history_known is false for every question that existed before this migration, so
--     their first publication stays unknown (NULL) permanently. Nothing is backfilled.
--   * Only the trigger writes these columns; caller-supplied values are ignored.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.questions alter column topic_id drop not null;

alter table public.questions alter column difficulty drop default;
alter table public.questions alter column difficulty drop not null;

alter table public.questions
  add column if not exists difficulty_reviewed_at timestamptz,
  add column if not exists difficulty_reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists first_published_at timestamptz,
  add column if not exists last_published_at timestamptz,
  -- Existing rows read false (history before tracking is unknown); new rows default to true.
  add column if not exists publication_history_known boolean not null default false;

alter table public.questions alter column publication_history_known set default true;

alter table public.questions
  add constraint questions_difficulty_review_needs_value
    check (difficulty_reviewed_at is null or difficulty is not null),
  add constraint questions_difficulty_reviewer_needs_time
    check (difficulty_reviewed_by is null or difficulty_reviewed_at is not null),
  add constraint questions_first_publication_known
    check (first_published_at is null or publication_history_known),
  add constraint questions_publication_order
    check (first_published_at is null or last_published_at >= first_published_at);

comment on column public.questions.topic_id is
  'Optional classification. NULL = no topic assigned. When set, the topic must belong to subject_id.';
comment on column public.questions.difficulty is
  'NULL = Unclassified. easy/medium/hard are displayed as Easy/Standard/Challenging.';
comment on column public.questions.difficulty_reviewed_at is
  'When an admin with content.edit deliberately set, changed or confirmed the difficulty. Trigger-maintained.';
comment on column public.questions.difficulty_reviewed_by is
  'The admin who reviewed the difficulty. Trigger-maintained.';
comment on column public.questions.first_published_at is
  'First publication. NULL = never published, or published before tracking began (publication_history_known = false). Trigger-maintained.';
comment on column public.questions.last_published_at is
  'Most recent transition into published. Kept when unpublished. Trigger-maintained.';
comment on column public.questions.publication_history_known is
  'False for questions created before migration 020; their first publication date is unknown.';

create index if not exists questions_first_published_at_idx
  on public.questions (first_published_at)
  where first_published_at is not null;

-- ---------------------------------------------------------------------------
-- Topic must belong to the subject, when there is one
-- ---------------------------------------------------------------------------

create or replace function public.enforce_question_topic_subject()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.topic_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.topics
    where id = new.topic_id
      and subject_id = new.subject_id
  ) then
    raise exception 'Question topic must belong to the same subject';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_question_topic_subject() from public;

-- ---------------------------------------------------------------------------
-- Difficulty review and publication timestamps (database-controlled)
-- ---------------------------------------------------------------------------

create or replace function public.questions_guard_review_and_publication()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_can_review boolean := false;
  v_confirm boolean;
begin
  if v_uid is not null then
    v_can_review := public.admin_has_permission('content.edit');
  end if;

  if tg_op = 'INSERT' then
    new.publication_history_known := true;
    new.first_published_at := case when new.status = 'published' then now() end;
    new.last_published_at := new.first_published_at;

    if new.difficulty is not null and v_can_review then
      new.difficulty_reviewed_at := now();
      new.difficulty_reviewed_by := v_uid;
    else
      new.difficulty_reviewed_at := null;
      new.difficulty_reviewed_by := null;
    end if;
    return new;
  end if;

  -- Publication history can only move forward, and only through a status transition.
  new.publication_history_known := old.publication_history_known;
  new.first_published_at := old.first_published_at;
  new.last_published_at := old.last_published_at;
  if new.status = 'published' and old.status is distinct from 'published' then
    new.last_published_at := now();
    if old.publication_history_known and old.first_published_at is null then
      new.first_published_at := now();
    end if;
  end if;

  -- A request to confirm an unchanged classification: reviewed_at goes from NULL to any value.
  v_confirm := old.difficulty_reviewed_at is null and new.difficulty_reviewed_at is not null;

  if new.difficulty is null then
    new.difficulty_reviewed_at := null;
    new.difficulty_reviewed_by := null;
  elsif new.difficulty is distinct from old.difficulty then
    if v_can_review then
      new.difficulty_reviewed_at := now();
      new.difficulty_reviewed_by := v_uid;
    else
      new.difficulty_reviewed_at := null;
      new.difficulty_reviewed_by := null;
    end if;
  elsif v_confirm then
    if not v_can_review then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    new.difficulty_reviewed_at := now();
    new.difficulty_reviewed_by := v_uid;
  else
    new.difficulty_reviewed_at := old.difficulty_reviewed_at;
    new.difficulty_reviewed_by := old.difficulty_reviewed_by;
  end if;

  return new;
end;
$$;

revoke all on function public.questions_guard_review_and_publication() from public;

drop trigger if exists questions_guard_review_and_publication on public.questions;
create trigger questions_guard_review_and_publication
  before insert or update on public.questions
  for each row execute function public.questions_guard_review_and_publication();

-- ---------------------------------------------------------------------------
-- Admin save (core). The 018 wrapper admin_save_question keeps its permission checks.
--   topic_id:            optional; must belong to subject_id when given.
--   difficulty:          '' or null = Unclassified; omitted on update = unchanged.
--   difficulty_reviewed: true confirms an unchanged classification (content.edit enforced by trigger).
-- ---------------------------------------------------------------------------

create or replace function public.admin_save_question_core(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  qid uuid;
  qtype public.question_type;
  v_topic uuid;
  topic_subject uuid;
  option_count integer;
  correct_count integer;
  point_count integer;
  option_row jsonb;
  point_row jsonb;
  option_index integer := 0;
  point_index integer := 0;
  next_version integer;
  v_confirm boolean := coalesce((payload ->> 'difficulty_reviewed')::boolean, false);
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  qtype := (payload ->> 'question_type')::public.question_type;

  if qtype is null then
    raise exception 'question_type is required';
  end if;

  if nullif(payload ->> 'subject_id', '') is null then
    raise exception 'subject_id is required';
  end if;

  v_topic := nullif(payload ->> 'topic_id', '')::uuid;

  if v_topic is not null then
    select subject_id
    into topic_subject
    from public.topics
    where id = v_topic;

    if topic_subject is null then
      raise exception 'topic not found';
    end if;

    if topic_subject <> (payload ->> 'subject_id')::uuid then
      raise exception 'Question topic must belong to the same subject';
    end if;
  end if;

  if qtype = 'objective' then
    select count(*), count(*) filter (where coalesce((value ->> 'is_correct')::boolean, false))
    into option_count, correct_count
    from jsonb_array_elements(coalesce(payload -> 'options', '[]'::jsonb));

    if option_count < 2 or option_count > 8 then
      raise exception 'objective questions need between 2 and 8 options';
    end if;

    if correct_count <> 1 then
      raise exception 'objective questions need exactly one correct option';
    end if;
  else
    select count(*)
    into point_count
    from jsonb_array_elements(coalesce(payload -> 'marking_points', '[]'::jsonb));

    if point_count < 1 then
      raise exception 'theory questions need at least one marking point';
    end if;
  end if;

  qid := nullif(payload ->> 'id', '')::uuid;

  if qid is null then
    insert into public.questions (
      subject_id,
      topic_id,
      question_type,
      question_text,
      year,
      source,
      difficulty,
      explanation,
      model_answer,
      status,
      version
    )
    values (
      (payload ->> 'subject_id')::uuid,
      v_topic,
      qtype,
      trim(payload ->> 'question_text'),
      nullif(payload ->> 'year', '')::integer,
      nullif(trim(payload ->> 'source'), ''),
      nullif(payload ->> 'difficulty', '')::public.difficulty_level,
      nullif(trim(payload ->> 'explanation'), ''),
      nullif(trim(payload ->> 'model_answer'), ''),
      coalesce(nullif(payload ->> 'status', '')::public.question_status, 'draft'),
      1
    )
    returning id into qid;
  else
    if not exists (select 1 from public.questions where id = qid) then
      raise exception 'question not found';
    end if;

    select case
      when status = 'published' or coalesce(nullif(payload ->> 'status', '')::public.question_status, status) = 'published'
        then version + 1
      else version
    end
    into next_version
    from public.questions
    where id = qid;

    update public.questions
    set
      subject_id = (payload ->> 'subject_id')::uuid,
      topic_id = v_topic,
      question_text = trim(payload ->> 'question_text'),
      year = nullif(payload ->> 'year', '')::integer,
      source = nullif(trim(payload ->> 'source'), ''),
      difficulty = case
        when payload ? 'difficulty' then nullif(payload ->> 'difficulty', '')::public.difficulty_level
        else difficulty
      end,
      difficulty_reviewed_at = case when v_confirm then now() else difficulty_reviewed_at end,
      explanation = nullif(trim(payload ->> 'explanation'), ''),
      model_answer = nullif(trim(payload ->> 'model_answer'), ''),
      status = coalesce(nullif(payload ->> 'status', '')::public.question_status, status),
      version = next_version
    where id = qid
      and question_type = qtype;

    if not found then
      raise exception 'question type cannot be changed';
    end if;
  end if;

  delete from public.question_options where question_id = qid;
  delete from public.theory_marking_points where question_id = qid;

  if qtype = 'objective' then
    for option_row in
      select value
      from jsonb_array_elements(payload -> 'options')
    loop
      option_index := option_index + 1;
      insert into public.question_options (
        question_id,
        option_label,
        option_text,
        is_correct,
        display_order
      )
      values (
        qid,
        chr(64 + option_index),
        trim(option_row ->> 'option_text'),
        coalesce((option_row ->> 'is_correct')::boolean, false),
        coalesce(nullif(option_row ->> 'display_order', '')::integer, option_index)
      );
    end loop;
  else
    for point_row in
      select value
      from jsonb_array_elements(payload -> 'marking_points')
    loop
      point_index := point_index + 1;
      insert into public.theory_marking_points (
        question_id,
        point_text,
        marks,
        display_order
      )
      values (
        qid,
        trim(point_row ->> 'point_text'),
        (point_row ->> 'marks')::numeric,
        coalesce(nullif(point_row ->> 'display_order', '')::integer, point_index)
      );
    end loop;
  end if;

  return qid;
end;
$$;

revoke all on function public.admin_save_question_core(jsonb) from public, anon, authenticated;

comment on function public.admin_save_question_core(jsonb) is
  'Internal. Called only by admin_save_question (018 permission wrapper). Topic optional; difficulty may be Unclassified.';

-- ---------------------------------------------------------------------------
-- Student subject counts: questions without a topic count towards the subject
-- ---------------------------------------------------------------------------

create or replace function public.student_published_subject_counts()
returns table (
  subject_id uuid,
  topic_count bigint,
  objective_count bigint,
  theory_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id as subject_id,
    (
      select count(*)::bigint
      from public.topics t
      where t.subject_id = s.id
        and t.is_active = true
        and exists (
          select 1
          from public.questions q
          where q.topic_id = t.id
            and q.subject_id = s.id
            and q.status = 'published'
        )
    ) as topic_count,
    (
      select count(*)::bigint
      from public.questions q
      left join public.topics t
        on t.id = q.topic_id
       and t.subject_id = s.id
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'objective'
        and (q.topic_id is null or t.is_active = true)
    ) as objective_count,
    (
      select count(*)::bigint
      from public.questions q
      left join public.topics t
        on t.id = q.topic_id
       and t.subject_id = s.id
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'theory'
        and (q.topic_id is null or t.is_active = true)
    ) as theory_count
  from public.subjects s
  where s.is_active = true
    and public.is_active_student();
$$;

revoke all on function public.student_published_subject_counts() from public;
revoke all on function public.student_published_subject_counts() from anon;
grant execute on function public.student_published_subject_counts() to authenticated;

comment on function public.student_published_subject_counts() is
  'Active students only. Published-topic and published-question aggregates for active subjects. Shared Ghana learning bank for all supported WAEC countries — country_code is not a content filter. topic_count = active topics with ≥1 published question. Questions without a topic are counted; questions under inactive topics are excluded.';

-- ---------------------------------------------------------------------------
-- Practice availability (from 011): questions without a topic join "All topics" only
-- ---------------------------------------------------------------------------

create or replace function public.student_objective_practice_availability(
  p_subject_id uuid,
  p_topic_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_available integer := 0;
  v_subject_active boolean := false;
  v_topic_ok boolean := true;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PRACTICE_FORBIDDEN' using errcode = '42501';
  end if;

  select s.is_active into v_subject_active
  from public.subjects s
  where s.id = p_subject_id;

  if not coalesce(v_subject_active, false) then
    return jsonb_build_object(
      'subjectId', p_subject_id,
      'topicId', p_topic_id,
      'availableCount', 0,
      'entitled', public.has_active_entitlement(v_uid),
      'untimed', true
    );
  end if;

  if p_topic_id is not null then
    select exists (
      select 1
      from public.topics t
      where t.id = p_topic_id
        and t.subject_id = p_subject_id
        and t.is_active = true
    ) into v_topic_ok;
  end if;

  if not v_topic_ok then
    return jsonb_build_object(
      'subjectId', p_subject_id,
      'topicId', p_topic_id,
      'availableCount', 0,
      'entitled', public.has_active_entitlement(v_uid),
      'untimed', true
    );
  end if;

  -- Only count questions with ≥2 options and exactly one correct option.
  select count(*)::integer into v_available
  from public.questions q
  left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.subject_id = p_subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and (q.topic_id is null or t.is_active = true)
    and (p_topic_id is null or q.topic_id = p_topic_id)
    and (
      select count(*) from public.question_options qo where qo.question_id = q.id
    ) >= 2
    and (
      select count(*) from public.question_options qo
      where qo.question_id = q.id and qo.is_correct = true
    ) = 1;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'topicId', p_topic_id,
    'availableCount', v_available,
    'entitled', public.has_active_entitlement(v_uid),
    'untimed', true
  );
end;
$$;

revoke all on function public.student_objective_practice_availability(uuid, uuid) from public;
revoke all on function public.student_objective_practice_availability(uuid, uuid) from anon;
grant execute on function public.student_objective_practice_availability(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Practice start (from 011). Only the eligibility join changes; snapshots of questions without
-- a topic carry topicId and topicName as null.
-- ---------------------------------------------------------------------------

create or replace function public.student_start_objective_practice(
  p_subject_id uuid,
  p_topic_id uuid,
  p_requested_count integer,
  p_client_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing_id uuid;
  v_available integer;
  v_actual integer;
  v_attempt_id uuid;
  v_question record;
  v_order integer := 0;
  v_aq_id uuid;
  v_options jsonb;
  v_correct_id uuid;
  v_correct_label text;
  v_correct_count integer;
  v_option_count integer;
  v_snapshot jsonb;
  v_key jsonb;
  v_explanation text;
  v_question_text text;
  v_question_version integer;
  v_captured integer := 0;
begin
  v_uid := public.student_practice_assert_access();

  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  if p_requested_count is null or p_requested_count < 1 or p_requested_count > 50 then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select ea.id into v_existing_id
  from public.exam_attempts ea
  where ea.student_id = v_uid
    and ea.client_request_id = p_client_request_id
  limit 1;

  if v_existing_id is not null then
    return public.student_practice_safe_question_payload(v_existing_id);
  end if;

  if not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.is_active = true
  ) then
    raise exception 'PRACTICE_SUBJECT_UNAVAILABLE' using errcode = 'P0002';
  end if;

  if p_topic_id is not null and not exists (
    select 1
    from public.topics t
    where t.id = p_topic_id
      and t.subject_id = p_subject_id
      and t.is_active = true
  ) then
    raise exception 'PRACTICE_TOPIC_UNAVAILABLE' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_available
  from public.questions q
  left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
  where q.subject_id = p_subject_id
    and q.status = 'published'
    and q.question_type = 'objective'
    and (q.topic_id is null or t.is_active = true)
    and (p_topic_id is null or q.topic_id = p_topic_id)
    and (
      select count(*) from public.question_options qo where qo.question_id = q.id
    ) >= 2
    and (
      select count(*) from public.question_options qo
      where qo.question_id = q.id and qo.is_correct = true
    ) = 1;

  if v_available < 1 then
    raise exception 'PRACTICE_NO_QUESTIONS' using errcode = 'P0002';
  end if;

  v_actual := least(p_requested_count, v_available);

  insert into public.exam_attempts (
    student_id,
    exam_id,
    subject_id,
    mode,
    status,
    client_request_id,
    practice_setup
  )
  values (
    v_uid,
    null,
    p_subject_id,
    'practice',
    'in_progress',
    p_client_request_id,
    jsonb_build_object(
      'topicId', p_topic_id,
      'requestedCount', p_requested_count,
      'actualCount', v_actual,
      'availableCount', v_available,
      'untimed', true,
      'questionType', 'objective'
    )
  )
  returning id into v_attempt_id;

  for v_question in
    select
      q.id,
      q.version,
      q.question_text,
      q.topic_id,
      t.name as topic_name,
      q.explanation
    from public.questions q
    left join public.topics t on t.id = q.topic_id and t.subject_id = q.subject_id
    where q.subject_id = p_subject_id
      and q.status = 'published'
      and q.question_type = 'objective'
      and (q.topic_id is null or t.is_active = true)
      and (p_topic_id is null or q.topic_id = p_topic_id)
      and (
        select count(*) from public.question_options qo where qo.question_id = q.id
      ) >= 2
      and (
        select count(*) from public.question_options qo
        where qo.question_id = q.id and qo.is_correct = true
      ) = 1
    order by random()
    limit v_actual
    for update of q
  loop
    -- Lock option rows with the question so admin edits cannot split text/options/correct.
    perform 1
    from public.question_options qo
    where qo.question_id = v_question.id
    for update;

    select q.question_text, q.explanation, q.version
    into v_question_text, v_explanation, v_question_version
    from public.questions q
    where q.id = v_question.id;

    select
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', qo.id,
            'label', qo.option_label,
            'text', qo.option_text,
            'displayOrder', qo.display_order
          )
          order by qo.display_order, qo.option_label
        ),
        '[]'::jsonb
      ),
      count(*)::integer,
      count(*) filter (where qo.is_correct)::integer
    into v_options, v_option_count, v_correct_count
    from public.question_options qo
    where qo.question_id = v_question.id;

    if v_option_count < 2 or v_correct_count is distinct from 1 then
      raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
    end if;

    -- Same locked set: exactly one correct row supplies both id and label.
    select qo.id, qo.option_label
    into v_correct_id, v_correct_label
    from public.question_options qo
    where qo.question_id = v_question.id
      and qo.is_correct = true;

    if v_correct_id is null then
      raise exception 'PRACTICE_QUESTION_INVALID' using errcode = 'P0001';
    end if;

    v_snapshot := jsonb_build_object(
      'questionId', v_question.id,
      'version', v_question_version,
      'questionType', 'objective',
      'questionText', v_question_text,
      'topicId', v_question.topic_id,
      'topicName', v_question.topic_name,
      'options', v_options
    );

    v_key := jsonb_build_object(
      'correctOptionId', v_correct_id,
      'correctLabel', v_correct_label,
      'explanation', v_explanation
    );

    insert into public.attempt_questions (
      attempt_id,
      question_id,
      display_order,
      question_snapshot,
      maximum_marks
    )
    values (
      v_attempt_id,
      v_question.id,
      v_order,
      v_snapshot,
      1
    )
    returning id into v_aq_id;

    insert into public.attempt_answer_keys (attempt_question_id, answer_key_snapshot)
    values (v_aq_id, v_key);

    v_order := v_order + 1;
    v_captured := v_captured + 1;
  end loop;

  if v_captured < 1 or v_captured is distinct from v_actual then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  update public.exam_attempts
  set practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
    'actualCount', v_captured,
    'availableCount', v_available,
    'requestedCount', p_requested_count
  )
  where id = v_attempt_id;

  return public.student_practice_safe_question_payload(v_attempt_id);
exception
  when unique_violation then
    select ea.id into v_existing_id
    from public.exam_attempts ea
    where ea.student_id = v_uid
      and ea.client_request_id = p_client_request_id
    limit 1;
    if v_existing_id is not null then
      return public.student_practice_safe_question_payload(v_existing_id);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_objective_practice(uuid, uuid, integer, uuid) from public;
revoke all on function public.student_start_objective_practice(uuid, uuid, integer, uuid) from anon;
grant execute on function public.student_start_objective_practice(uuid, uuid, integer, uuid) to authenticated;

comment on function public.student_start_objective_practice(uuid, uuid, integer, uuid) is
  'Active entitled students only. Untimed objective practice start with consistent snapshots and exactly-one-correct validation. All topics includes questions without a topic; topic practice excludes them; inactive topics stay excluded.';
