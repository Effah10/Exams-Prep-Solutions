-- Run with psql -v ON_ERROR_STOP=1 against a disposable local Supabase database.
begin;
do $$
declare
  v_student uuid := gen_random_uuid();
  v_attempt uuid;
  v_subject uuid;
  v_paper uuid;
  v_ids uuid[];
  v_scheme jsonb;
  v_score jsonb;
  v_theory_max numeric;
  v_question uuid;
  v_sixth uuid;
begin
  insert into auth.users(id, email, raw_user_meta_data)
  values (v_student, v_student || '@example.test', '{"full_name":"Local scoring fixture"}');
  update public.profiles set role='student', is_active=true, country_code='GH' where id=v_student;
  insert into public.subscriptions(student_id,plan_id,status,source,starts_at,expires_at)
  select v_student,id,'trial','trial',now()-interval '1 day',now()+interval '1 day'
  from public.subscription_plans order by id limit 1;
  perform set_config('request.jwt.claim.sub',v_student::text,true);
  select id into strict v_subject from public.subjects order by id limit 1;
  insert into public.exam_papers(subject_id,year,title,paper_type,status,exam_body,examination,session,country_code)
  values (v_subject, 2001, 'Disposable mixed paper', 'mixed', 'draft', 'Fixture Board', 'WASSCE', 'may_june', 'GH')
  returning id into v_paper;
  with inserted as (
    insert into public.questions(subject_id, question_type, question_text)
    select v_subject, 'theory', 'Disposable theory question ' || n from generate_series(1, 8) n
    returning id
  )
  select array_agg(id order by id) into v_ids from inserted;

  v_scheme := jsonb_build_object('rules', jsonb_build_object('selection',
    jsonb_build_object('mode', 'sections', 'sections', jsonb_build_array(
      jsonb_build_object('key', 'theory', 'questionIds', to_jsonb(v_ids), 'pick', 5)))));
  insert into public.exam_attempts(student_id, subject_id, mode, learning_mode, exam_paper_id, practice_setup, paper_snapshot)
  values (v_student, v_subject, 'practice', 'past_paper', v_paper, '{"questionType":"mixed"}',
    jsonb_build_object('markingScheme', v_scheme, 'questionSelectionRule', 'answer_all'))
  returning id into v_attempt;
  insert into public.attempt_questions(attempt_id, question_id, display_order, question_snapshot, maximum_marks)
  select v_attempt, id, n, '{"questionType":"theory"}', 20 from unnest(v_ids) with ordinality t(id,n);

  if exists (select from public.attempt_questions where attempt_id = v_attempt and selected_for_submission) then
    raise exception 'Optional questions should start unselected';
  end if;
  begin
    update public.exam_attempts set status = 'submitted', submitted_at = now() where id = v_attempt;
    raise exception 'An incomplete manual submission was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'THEORY_SELECTION_INCOMPLETE' then raise; end if;
  end;
  for v_question in select id from public.attempt_questions
    where attempt_id = v_attempt and display_order <= 5
  loop
    perform public.student_set_mixed_theory_selection(v_attempt,v_question,true);
  end loop;
  select id into strict v_sixth from public.attempt_questions where attempt_id=v_attempt and display_order=6;
  begin
    perform public.student_set_mixed_theory_selection(v_attempt,v_sixth,true);
    raise exception 'A sixth selection was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'THEORY_SELECTION_LIMIT' then raise; end if;
  end;
  select id into strict v_question from public.attempt_questions where attempt_id=v_attempt and display_order=1;
  perform public.student_set_mixed_theory_selection(v_attempt,v_question,false);
  perform public.student_set_mixed_theory_selection(v_attempt,v_sixth,true);
  if not public.student_mixed_theory_selection(v_attempt) @> jsonb_build_array(
    jsonb_build_object('id',v_question,'selected',false),
    jsonb_build_object('id',v_sixth,'selected',true)
  ) then raise exception 'Selection changes were not persisted'; end if;
  update public.exam_attempts set status = 'submitted', submitted_at = now(),
    objective_score = 40, maximum_score = 50 where id = v_attempt;
  v_theory_max := public.theory_paper_structure_maximum(v_attempt);
  if v_theory_max is distinct from 100 then raise exception 'Theory maximum: %', v_theory_max; end if;
  v_score := public.attempt_marking_score_breakdown(v_attempt, 75, v_theory_max);
  if (v_score ->> 'earned')::numeric is distinct from 115
     or (v_score ->> 'attainable')::numeric is distinct from 150
     or (v_score ->> 'percentage')::numeric is distinct from 76.67 then
    raise exception 'Unexpected raw score: %', v_score;
  end if;
  update public.exam_attempts
  set paper_snapshot = jsonb_set(paper_snapshot, '{markingScheme,rules,weighting}',
    '{"mode":"components","components":[{"key":"objective","weightPercent":40,"questionKinds":["objective"]},{"key":"theory","weightPercent":60,"questionKinds":["theory"]}]}')
  where id = v_attempt;
  v_score := public.attempt_marking_score_breakdown(v_attempt, 75, v_theory_max);
  if (v_score ->> 'percentage')::numeric is distinct from 77 then
    raise exception 'Unexpected weighted score: %', v_score;
  end if;
end;
$$;
rollback;
