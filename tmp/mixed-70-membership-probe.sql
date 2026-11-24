do $$
declare
  v_subject uuid;
  v_paper uuid;
  v_qid uuid;
  i integer;
begin
  select id into v_subject from public.subjects where is_active limit 1;
  insert into public.exam_papers (subject_id, year, paper_type, title, status)
  values (v_subject, 2096, 'mixed', 'Mixed 70 membership probe', 'draft')
  returning id into v_paper;

  for i in 1..60 loop
    insert into public.questions (subject_id, question_type, question_text, year, status)
    values (v_subject, 'objective', 'Obj probe ' || i, 2096, 'draft')
    returning id into v_qid;
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
    values (v_paper, v_qid, i, i, 'objective');
  end loop;

  for i in 1..10 loop
    insert into public.questions (subject_id, question_type, question_text, year, status)
    values (v_subject, 'theory', 'Theory probe ' || i, 2096, 'draft')
    returning id into v_qid;
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
    values (v_paper, v_qid, i, 250 + i, 'theory');
  end loop;

  -- Retry Obj Q1 does not add a row
  begin
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
    select v_paper, question_id, 1, 1, 'objective'
    from public.exam_paper_questions
    where paper_id = v_paper and membership_kind = 'objective' and source_number = 1;
    raise exception 'RETRY_SHOULD_CONFLICT';
  exception when unique_violation then null;
  end;

  if (select count(*) from public.exam_paper_questions where paper_id = v_paper) <> 70 then
    raise exception 'EXPECTED_70 got %', (select count(*) from public.exam_paper_questions where paper_id = v_paper);
  end if;
  if (select count(*) from public.exam_paper_questions where paper_id = v_paper and membership_kind = 'objective' and source_number = 1) <> 1 then
    raise exception 'OBJ_Q1_MISSING';
  end if;
  if (select count(*) from public.exam_paper_questions where paper_id = v_paper and membership_kind = 'theory' and source_number = 1) <> 1 then
    raise exception 'THY_Q1_MISSING';
  end if;

  delete from public.exam_paper_questions where paper_id = v_paper;
  delete from public.questions where year = 2096 and question_text like '%probe%';
  delete from public.exam_papers where id = v_paper;
  raise notice 'mixed_70_ok';
end;
$$;
