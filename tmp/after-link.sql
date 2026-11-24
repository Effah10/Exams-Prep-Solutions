select review_state, count(*) from import_batch_items where batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283' group by 1 order by 1;
select count(*) as paper_qs from exam_paper_questions where paper_id='39de76f1-e0e3-413c-a779-d9bdc0f92e96';
select count(distinct q.id) as bank_qs from questions q
join import_batch_items i on i.saved_question_id=q.id
where i.batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283';
