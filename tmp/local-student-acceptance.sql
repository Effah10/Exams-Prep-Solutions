-- Local-only isolated mini paper for student rendering checks.
begin;

do $acc$
declare
  v_admin uuid;
  v_student uuid;
  v_subject uuid;
  v_year int;
  v_paper uuid;
  v_q19 uuid;
  v_q32 uuid;
  v_q41 uuid;
  v_q45 uuid;
  v_check jsonb;
  v_pub jsonb;
  v_attempt uuid;
  v_payload jsonb;
begin
  select id into v_admin from public.profiles where id = 'b42545a7-93b1-4d0c-8326-1b17d68fcc26'::uuid;
  select id into v_student from public.profiles where role = 'student' limit 1;
  if v_admin is null or v_student is null then
    raise exception 'need local admin and student profiles';
  end if;

  select q.subject_id, q.year, i.saved_question_id
    into v_subject, v_year, v_q19
  from public.import_batch_items i
  join public.questions q on q.id = i.saved_question_id
  where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
    and i.source_number = 19 and i.item_kind = 'objective' and i.review_state = 'saved';

  select i.saved_question_id into v_q32
  from public.import_batch_items i
  where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
    and i.source_number = 32 and i.item_kind = 'objective' and i.review_state = 'saved';

  select i.saved_question_id into v_q41
  from public.import_batch_items i
  where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
    and i.source_number = 41 and i.item_kind = 'objective' and i.review_state = 'saved';

  select i.saved_question_id into v_q45
  from public.import_batch_items i
  where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
    and i.source_number = 45 and i.item_kind = 'objective' and i.review_state = 'saved';

  insert into public.exam_papers (
    subject_id, year, paper_type, title, status, duration_minutes, expected_question_count, questions_confirmed
  ) values (
    v_subject, v_year, 'objective',
    'LOCAL STUDENT ACCEPT ' || to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
    'draft', 30, 4, true
  ) returning id into v_paper;

  insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values
    (v_paper, v_q19, 1, 19),
    (v_paper, v_q32, 2, 32),
    (v_paper, v_q41, 3, 41),
    (v_paper, v_q45, 4, 45);

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);

  v_check := public.exam_paper_publication_check(v_paper);
  if not coalesce((v_check ->> 'publishable')::boolean, false) then
    raise exception 'not publishable: %', v_check;
  end if;

  v_pub := public.admin_publish_exam_paper(v_paper, true);

  -- Student attempt as the student identity.
  perform set_config('request.jwt.claim.sub', v_student::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_student::text, 'role', 'authenticated')::text, true);

  begin
    v_payload := public.student_start_past_paper(v_paper, gen_random_uuid());
  exception when others then
    v_payload := jsonb_build_object('startError', SQLERRM);
  end;

  create temporary table _student_accept_report on commit preserve rows as
  select jsonb_build_object(
    'paperId', v_paper,
    'publish', v_pub,
    'checkBefore', v_check,
    'attempt', v_payload,
    'bank', (
      select jsonb_agg(jsonb_build_object(
        'sourceNumber', epq.source_number,
        'questionId', q.id,
        'status', q.status,
        'hasExplanation', nullif(trim(coalesce(q.explanation, '')), '') is not null,
        'stemHasAsset', q.question_text ~ 'eps-asset:|!\[',
        'optionCount', (select count(*) from public.question_options o where o.question_id = q.id),
        'correctCount', (select count(*) from public.question_options o where o.question_id = q.id and o.is_correct),
        'explanationHasAsset', coalesce(q.explanation, '') ~ 'eps-asset:|!\[',
        'stemPreview', left(q.question_text, 160)
      ) order by epq.display_order)
      from public.exam_paper_questions epq
      join public.questions q on q.id = epq.question_id
      where epq.paper_id = v_paper
    )
  ) as report;
end;
$acc$;

select report from _student_accept_report;
commit;
