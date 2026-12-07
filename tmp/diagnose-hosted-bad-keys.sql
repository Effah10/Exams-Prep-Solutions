select
  aq.display_order,
  aq.maximum_marks,
  ak.answer_key_snapshot->>'correctOptionId' as correct_id,
  exists (
    select 1
    from jsonb_array_elements(coalesce(aq.question_snapshot->'options','[]'::jsonb)) opt
    where opt->>'id' = ak.answer_key_snapshot->>'correctOptionId'
  ) as option_exists,
  jsonb_array_length(coalesce(aq.question_snapshot->'options','[]'::jsonb)) as option_count
from attempt_questions aq
join attempt_answer_keys ak on ak.attempt_question_id = aq.id
where aq.attempt_id = 'b62c6fbd-24df-4cab-8c25-9189cad49935'
  and coalesce(aq.question_snapshot->>'questionType','objective') = 'objective'
  and (
    coalesce(aq.maximum_marks, 0) <= 0
    or nullif(ak.answer_key_snapshot->>'correctOptionId','') is null
    or not exists (
      select 1
      from jsonb_array_elements(coalesce(aq.question_snapshot->'options','[]'::jsonb)) opt
      where opt->>'id' = ak.answer_key_snapshot->>'correctOptionId'
    )
  )
order by aq.display_order
limit 20;
