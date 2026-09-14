-- Atomic admin question save. Students cannot execute this with a useful result
-- because is_admin() is false for them.

create or replace function public.admin_save_question(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  qid uuid;
  qtype public.question_type;
  topic_subject uuid;
  option_count integer;
  correct_count integer;
  point_count integer;
  option_row jsonb;
  point_row jsonb;
  option_index integer := 0;
  point_index integer := 0;
  next_version integer;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  qtype := (payload ->> 'question_type')::public.question_type;

  if qtype is null then
    raise exception 'question_type is required';
  end if;

  select subject_id
  into topic_subject
  from public.topics
  where id = (payload ->> 'topic_id')::uuid;

  if topic_subject is null then
    raise exception 'topic not found';
  end if;

  if topic_subject <> (payload ->> 'subject_id')::uuid then
    raise exception 'Question topic must belong to the same subject';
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
      (payload ->> 'topic_id')::uuid,
      qtype,
      trim(payload ->> 'question_text'),
      nullif(payload ->> 'year', '')::integer,
      nullif(trim(payload ->> 'source'), ''),
      coalesce(nullif(payload ->> 'difficulty', '')::public.difficulty_level, 'medium'),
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
      topic_id = (payload ->> 'topic_id')::uuid,
      question_text = trim(payload ->> 'question_text'),
      year = nullif(payload ->> 'year', '')::integer,
      source = nullif(trim(payload ->> 'source'), ''),
      difficulty = coalesce(nullif(payload ->> 'difficulty', '')::public.difficulty_level, difficulty),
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

revoke all on function public.admin_save_question(jsonb) from public;
grant execute on function public.admin_save_question(jsonb) to authenticated;

comment on function public.admin_save_question(jsonb) is
  'Admin-only transactional save for a question and its options or marking points.';
