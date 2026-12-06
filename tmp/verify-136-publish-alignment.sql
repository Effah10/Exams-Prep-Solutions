begin;

do $$
declare
  v_subject uuid;
  v_paper uuid;
  v_good uuid;
  v_bad uuid;
  v_theory uuid;
  v_pub jsonb;
  v_ready jsonb;
begin
  select id into v_subject from public.subjects where is_active order by name limit 1;
  if v_subject is null then raise exception 'no subject'; end if;

  insert into public.exam_papers (subject_id, year, paper_type, duration_minutes, status, ai_theory_marking, questions_confirmed)
  values (v_subject, 2021, 'mixed', 180, 'draft', true, false)
  returning id into v_paper;

  insert into public.questions (subject_id, question_type, question_text, status)
  values (v_subject, 'objective', 'Good objective?', 'draft')
  returning id into v_good;
  insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
  values (v_good,'A','One',false,1),(v_good,'B','Two',true,2);

  insert into public.questions (subject_id, question_type, question_text, status)
  values (v_subject, 'objective', 'Bad objective?', 'draft')
  returning id into v_bad;
  insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
  values (v_bad,'A','One',false,1),(v_bad,'B','Two',false,2);

  insert into public.questions (subject_id, question_type, question_text, status, model_answer)
  values (v_subject, 'theory', 'Explain X', 'draft', 'model')
  returning id into v_theory;

  insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
  values (v_paper,v_good,1,1),(v_paper,v_bad,2,2),(v_paper,v_theory,3,3);

  v_pub := public.exam_paper_publication_check(v_paper);
  v_ready := public.exam_paper_readiness(v_paper);

  raise notice 'RESULT %', jsonb_build_object(
    'publishable', v_pub -> 'publishable',
    'paperIssues', v_pub -> 'paperIssues',
    'problems', v_pub -> 'problems',
    'readinessReady', v_ready -> 'ready',
    'readinessIssues', v_ready -> 'issues',
    'ineligibleCount', v_ready -> 'ineligibleCount',
    'attention', v_ready -> 'attentionQuestionIds',
    'aligned', (v_ready ->> 'ineligibleCount')::int = coalesce(jsonb_array_length(v_pub -> 'problems'), 0)
  );
end $$;

rollback;
