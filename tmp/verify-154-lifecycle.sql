-- Disposable lifecycle check (transaction rolled back by caller if wrapped).
do $$
declare
  v_admin uuid;
  v_subject uuid;
  v_paper uuid;
  v_unlinked uuid;
  v_answers uuid;
  v_qid uuid;
  v_life text;
begin
  select id into v_admin from public.profiles where role = 'admin' order by created_at nulls last limit 1;
  if v_admin is null then raise exception 'no admin'; end if;
  select id into v_subject from public.subjects order by name limit 1;
  if v_subject is null then raise exception 'no subject'; end if;

  insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by)
  values (v_subject, 2099, 'objective', 'Lifecycle verify paper', 'draft', v_admin)
  returning id into v_paper;

  insert into public.import_batches
    (created_by, status, source_filename, source_bytes, source_sha256, extracted_at, document_role)
  values (v_admin, 'completed', 'ss-2024-verify.docx', 100, repeat('a', 64), now(), 'questions')
  returning id into v_unlinked;

  perform set_config('eps.import_item_internal', '1', true);
  insert into public.import_batch_items
    (batch_id, sequence, source_number, extracted, working, review_state, answer_confirmed, warnings, resolved_warnings)
  values
    (v_unlinked, 1, 1, '{}'::jsonb, '{"questionText":"Q1","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"A"}'::jsonb, 'saved', true, '[]'::jsonb, '[]'::jsonb),
    (v_unlinked, 2, 2, '{}'::jsonb, '{"questionText":"Q2","options":[{"label":"A","text":"a"},{"label":"B","text":"b"}],"correctOptionLabel":"B"}'::jsonb, 'saved', true, '[]'::jsonb, '[]'::jsonb);

  insert into public.import_batches
    (created_by, status, source_filename, source_bytes, source_sha256, extracted_at, document_role, answer_key)
  values (v_admin, 'completed', 'answers-verify.docx', 50, repeat('b', 64), now(), 'answers',
          '{"entries":[{"number":1,"label":"A"},{"number":2,"label":"B"}],"conflicts":[],"unmatched":[],"duplicates":[]}'::jsonb)
  returning id into v_answers;

  v_life := public.import_batch_lifecycle(v_unlinked);
  if v_life is distinct from 'saved_unlinked' then raise exception 'unlinked=%', v_life; end if;
  v_life := public.import_batch_lifecycle(v_answers);
  if v_life is distinct from 'answers_only' then raise exception 'answers=%', v_life; end if;

  insert into public.questions (subject_id, question_type, question_text, status, version)
  values (v_subject, 'objective', 'Linked Q', 'draft', 1) returning id into v_qid;
  update public.import_batch_items set saved_question_id = v_qid where batch_id = v_unlinked and sequence = 1;
  update public.import_batches set exam_paper_id = v_paper where id = v_unlinked;
  insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
  values (v_paper, v_qid, 1, 1);
  -- Attach the second saved item too so draft→published is allowed by paper readiness.
  insert into public.questions (subject_id, question_type, question_text, status, version)
  values (v_subject, 'objective', 'Linked Q2', 'draft', 1) returning id into v_qid;
  update public.import_batch_items set saved_question_id = v_qid where batch_id = v_unlinked and sequence = 2;
  insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number)
  values (v_paper, v_qid, 2, 2);

  v_life := public.import_batch_lifecycle(v_unlinked);
  if v_life is distinct from 'saved_linked' then raise exception 'linked=%', v_life; end if;
  -- Lifecycle reads paper.status; set directly for this disposable check.
  perform set_config('eps.paper_status_internal', '1', true);
  update public.exam_papers set status = 'published' where id = v_paper;
  v_life := public.import_batch_lifecycle(v_unlinked);
  if v_life is distinct from 'published' then raise exception 'published=%', v_life; end if;

  raise notice 'lifecycle verify ok';
  raise exception 'rollback_verify';
end $$;
