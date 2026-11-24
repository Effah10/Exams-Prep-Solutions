select review_state, answer_confirmed,
  case when exists (select 1 from jsonb_array_elements(coalesce(duplicate_matches,'[]'::jsonb)) m where m->>'kind'='exact') then 'exact' when jsonb_array_length(coalesce(duplicate_matches,'[]'::jsonb))>0 then 'other' else 'none' end as dup,
  duplicate_decision,
  count(*)
from import_batch_items
where batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283'
group by 1,2,3,4 order by 1,2,3,4;
