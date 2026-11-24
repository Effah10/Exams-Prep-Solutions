select
  count(*) filter (where exists (select 1 from jsonb_array_elements(coalesce(duplicate_matches,'[]'::jsonb)) m where m->>'kind'='exact')) as with_exact,
  count(*) filter (where jsonb_array_length(coalesce(duplicate_matches,'[]'::jsonb))>0) as with_any,
  count(*) filter (where duplicate_decision='link_existing') as decided_link,
  count(*) filter (where review_state='saved') as saved
from import_batch_items where batch_id='8f0ab66c-f17a-4819-97b9-f107f1271283';
