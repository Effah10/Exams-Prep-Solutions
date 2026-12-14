-- Freeze the version of selection enforcement on new mixed attempts only.
create function public.mixed_theory_selection_sections(p_snapshot jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_snapshot #>> '{markingScheme,rules,selection,mode}' = 'sections'
      then coalesce(p_snapshot #> '{markingScheme,rules,selection,sections}', '[]'::jsonb)
    else '[]'::jsonb
  end;
$$;

create function public.freeze_mixed_theory_selection()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- This trigger runs after exam_attempts_freeze_marking_scheme by name.
  if new.practice_setup ->> 'questionType' = 'mixed'
     and jsonb_array_length(public.mixed_theory_selection_sections(new.paper_snapshot)) > 0 then
    new.paper_snapshot := new.paper_snapshot || '{"mixedTheorySelectionVersion":1}'::jsonb;
  end if;
  return new;
end;
$$;

create trigger exam_attempts_freeze_mixed_theory_selection
before insert on public.exam_attempts
for each row execute function public.freeze_mixed_theory_selection();

create function public.initialise_mixed_theory_selection()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_snapshot jsonb;
  v_section jsonb;
begin
  if new.question_snapshot ->> 'questionType' is distinct from 'theory' then
    return new;
  end if;
  select paper_snapshot into v_snapshot from public.exam_attempts where id = new.attempt_id;
  if v_snapshot ->> 'mixedTheorySelectionVersion' is distinct from '1' then
    return new;
  end if;
  for v_section in select value from jsonb_array_elements(public.mixed_theory_selection_sections(v_snapshot))
  loop
    if (v_section -> 'questionIds') ? new.question_id::text then
      new.selected_for_submission := (v_section ->> 'pick')::integer = jsonb_array_length(v_section -> 'questionIds');
      return new;
    end if;
  end loop;
  raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
end;
$$;

create trigger attempt_questions_initialise_mixed_theory_selection
before insert on public.attempt_questions
for each row execute function public.initialise_mixed_theory_selection();

create function public.student_set_mixed_theory_selection(
  p_attempt_id uuid, p_attempt_question_id uuid, p_selected boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_practice_assert_access();
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_section jsonb;
  v_selected integer;
  v_pick integer;
begin
  select * into v_attempt from public.exam_attempts
  where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_selected is null or v_attempt.paper_snapshot ->> 'mixedTheorySelectionVersion' is distinct from '1' then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;
  if v_attempt.status is distinct from 'in_progress'
     or (v_attempt.section_mode = 'sectioned' and v_attempt.active_section is distinct from 'B')
     or (case when v_attempt.section_mode = 'sectioned'
              then v_attempt.section_b_expires_at else v_attempt.expires_at end) <= clock_timestamp() then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;
  select * into v_question from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id
    and question_snapshot ->> 'questionType' = 'theory';
  if not found then raise exception 'PRACTICE_QUESTION_NOT_IN_ATTEMPT' using errcode = 'P0002'; end if;

  select value into v_section
  from jsonb_array_elements(public.mixed_theory_selection_sections(v_attempt.paper_snapshot))
  where (value -> 'questionIds') ? v_question.question_id::text;
  v_pick := (v_section ->> 'pick')::integer;
  if v_pick is null or v_pick < 1 then
    raise exception 'THEORY_SELECTION_INVALID' using errcode = '22023';
  end if;
  if not p_selected and v_pick = jsonb_array_length(v_section -> 'questionIds') then
    raise exception 'THEORY_SELECTION_REQUIRED' using errcode = 'P0001';
  end if;
  if p_selected and not v_question.selected_for_submission then
    select count(*) into v_selected from public.attempt_questions
    where attempt_id = p_attempt_id and selected_for_submission
      and (v_section -> 'questionIds') ? question_id::text;
    if v_selected >= v_pick then
      raise exception 'THEORY_SELECTION_LIMIT' using errcode = 'P0001';
    end if;
  end if;
  update public.attempt_questions set selected_for_submission = p_selected
  where id = v_question.id and selected_for_submission is distinct from p_selected;
  return p_selected;
end;
$$;

revoke all on function public.student_set_mixed_theory_selection(uuid, uuid, boolean) from public, anon;
grant execute on function public.student_set_mixed_theory_selection(uuid, uuid, boolean) to authenticated;

create function public.student_mixed_theory_selection(p_attempt_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'section', s.section ->> 'key',
    'target', (s.section ->> 'pick')::integer,
    'required', (s.section ->> 'pick')::integer = jsonb_array_length(s.section -> 'questionIds'),
    'selected', q.selected_for_submission
  )), '[]'::jsonb)
  from public.exam_attempts a
  cross join lateral jsonb_array_elements(public.mixed_theory_selection_sections(a.paper_snapshot)) as s(section)
  join public.attempt_questions q on q.attempt_id = a.id
    and q.question_snapshot ->> 'questionType' = 'theory'
    and (s.section -> 'questionIds') ? q.question_id::text
  where a.id = p_attempt_id and a.student_id = auth.uid()
    and a.paper_snapshot ->> 'mixedTheorySelectionVersion' = '1';
$$;

revoke all on function public.student_mixed_theory_selection(uuid) from public, anon;
grant execute on function public.student_mixed_theory_selection(uuid) to authenticated;

create function public.enforce_mixed_theory_selection()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'in_progress' and new.status = 'submitted'
     and old.paper_snapshot ->> 'mixedTheorySelectionVersion' = '1'
     and (old.section_mode is distinct from 'sectioned' or old.active_section = 'B')
     and exists (
       select 1
       from jsonb_array_elements(public.mixed_theory_selection_sections(old.paper_snapshot)) as s(section)
       where (s.section ->> 'pick')::integer is distinct from (
         select count(*)::integer from public.attempt_questions aq
         where aq.attempt_id = old.id and aq.selected_for_submission
           and (s.section -> 'questionIds') ? aq.question_id::text
       )
     ) then
    raise exception 'THEORY_SELECTION_INCOMPLETE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger exam_attempts_enforce_mixed_theory_selection
before update of status on public.exam_attempts
for each row execute function public.enforce_mixed_theory_selection();
