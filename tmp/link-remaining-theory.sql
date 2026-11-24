do $$
declare
  v_uid uuid := 'b42545a7-93b1-4d0c-8326-1b17d68fcc26';
  r record;
  v_result uuid;
begin
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  for r in
    select i.id as item_id, i.updated_at, epq.question_id, i.source_number
    from import_batch_items i
    join import_batch_sections s on s.id = i.section_id
    join exam_paper_questions epq
      on epq.paper_id = s.exam_paper_id and epq.source_number = i.source_number
    where i.batch_id = '8f0ab66c-f17a-4819-97b9-f107f1271283'
      and i.item_kind = 'theory'
      and i.review_state is distinct from 'saved'
    order by i.source_number
  loop
    begin
      v_result := public.admin_link_theory_import_item(r.item_id, r.updated_at, r.question_id);
      raise notice 'Q% ok %', r.source_number, v_result;
    exception when others then
      raise notice 'Q% ERR % / %', r.source_number, SQLSTATE, SQLERRM;
    end;
  end loop;
end $$;

select review_state, count(*) from import_batch_items where batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283' group by 1;
select count(*) as theory_paper from exam_paper_questions where paper_id='68eba5c4-44ce-4488-b0f4-3d481d4f44bb';
select count(*) as objective_paper from exam_paper_questions where paper_id='39de76f1-e0e3-413c-a779-d9bdc0f92e96';
