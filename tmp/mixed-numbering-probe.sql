-- Unique index probe: Objective Q1 + Theory Q1 on one Mixed paper; same-kind blocked; retry safe.
do $$
declare
  v_subject uuid;
  v_paper uuid;
  v_obj1 uuid;
  v_obj2 uuid;
  v_thy1 uuid;
begin
  select id into v_subject from public.subjects where is_active limit 1;

  insert into public.exam_papers (subject_id, year, paper_type, title, status)
  values (v_subject, 2097, 'mixed', 'Mixed numbering probe 2097', 'draft')
  returning id into v_paper;

  insert into public.questions (subject_id, question_type, question_text, year, status)
  values (v_subject, 'objective', 'Obj Q1 probe', 2097, 'draft')
  returning id into v_obj1;
  insert into public.questions (subject_id, question_type, question_text, year, status)
  values (v_subject, 'objective', 'Obj Q1 duplicate probe', 2097, 'draft')
  returning id into v_obj2;
  insert into public.questions (subject_id, question_type, question_text, year, status)
  values (v_subject, 'theory', 'Theory Q1 probe', 2097, 'draft')
  returning id into v_thy1;

  insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
  values (v_paper, v_obj1, 1, 1, 'objective');
  insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
  values (v_paper, v_thy1, 1, 251, 'theory');

  begin
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
    values (v_paper, v_obj2, 1, 2, 'objective');
    raise exception 'EXPECTED_SAME_KIND_CONFLICT';
  exception
    when unique_violation then
      null;
    when others then
      if sqlerrm like '%EXPECTED_SAME_KIND_CONFLICT%' then raise; end if;
      raise;
  end;

  if (select count(*) from public.exam_paper_questions where paper_id = v_paper) <> 2 then
    raise exception 'EXPECTED_TWO_MEMBERSHIPS';
  end if;

  -- Retry same (paper, question) updates via upsert semantics: primary key prevents a second row.
  begin
    insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
    values (v_paper, v_obj1, 1, 1, 'objective');
    raise exception 'EXPECTED_PK_CONFLICT';
  exception
    when unique_violation then
      null;
  end;

  if (select count(*) from public.exam_paper_questions where paper_id = v_paper) <> 2 then
    raise exception 'RETRY_CREATED_DUPLICATE';
  end if;

  delete from public.exam_paper_questions where paper_id = v_paper;
  delete from public.questions where id in (v_obj1, v_obj2, v_thy1);
  delete from public.exam_papers where id = v_paper;
  raise notice 'mixed_numbering_ok';
end;
$$;
