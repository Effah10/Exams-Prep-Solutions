begin;
select set_config('eps.import_item_internal', '1', true);
do $patch$
declare
  v_id uuid;
begin
  -- objective Q41
  select id into v_id from public.import_batch_items
   where batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid and item_kind = 'objective' and source_number = 41
     and review_state = 'pending' and saved_question_id is null for update;
  if v_id is null then raise exception 'missing objective Q%', 41; end if;
  update public.import_batch_items set
    extracted = '{"sequence":41,"sourceNumber":41,"sourceLabel":"41.","numbering":"typed","stem":"Frictional unemployment occurs as a result of","statements":[],"questionText":"Frictional unemployment occurs as a result of","options":[{"label":"A","text":"physical disability.","paragraph":334,"evidence":[]},{"label":"B","text":"economic depression.","paragraph":335,"evidence":[]},{"label":"C","text":"individuals changing jobs.","paragraph":336,"evidence":["explicit_answer_line"]},{"label":"D","text":"change in taste and fashion.","paragraph":337,"evidence":[]}],"answer":{"status":"candidate","label":"C","optionIndex":2,"basis":"explicit","evidence":"Answer line at paragraph 340"},"explanation":"Frictional unemployment happens when people are temporarily unemployed while transitioning between jobs. It includes fresh graduates looking for their first jobs, or workers who have left one job and are searching for another.","metadata":{},"paragraphs":{"question":333,"all":[333,334,335,336,337,340,341]},"unsupported":[],"assets":[],"warnings":[{"code":"manual_numbering","severity":"info","message":"The question number is typed text rather than Word numbering."}],"reviewStatus":"needs_confirmation"}'::jsonb,
    working = (coalesce(working, '{}'::jsonb) - 'options' - 'correctOptionLabel' - 'explanation' - 'questionText') || '{"questionText":"Frictional unemployment occurs as a result of","options":[{"label":"A","text":"physical disability."},{"label":"B","text":"economic depression."},{"label":"C","text":"individuals changing jobs."},{"label":"D","text":"change in taste and fashion."}],"correctOptionLabel":"C","explanation":"Frictional unemployment happens when people are temporarily unemployed while transitioning between jobs. It includes fresh graduates looking for their first jobs, or workers who have left one job and are searching for another.","topicId":null,"difficulty":null,"sourceLabel":"41."}'::jsonb,
    warnings = '[{"code":"manual_numbering","severity":"info","message":"The question number is typed text rather than Word numbering."}]'::jsonb,
    answer_candidate = '{"status":"candidate","label":"C","optionIndex":2,"basis":"explicit","evidence":"Answer line at paragraph 340"}'::jsonb,
    answer_confirmed = false,
    resolved_warnings = '[]'::jsonb,
    review_state = 'pending'
  where id = v_id;
  -- objective Q45
  select id into v_id from public.import_batch_items
   where batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid and item_kind = 'objective' and source_number = 45
     and review_state = 'pending' and saved_question_id is null for update;
  if v_id is null then raise exception 'missing objective Q%', 45; end if;
  update public.import_batch_items set
    extracted = '{"sequence":45,"sourceNumber":45,"sourceLabel":"45.","numbering":"typed","stem":"When the demand curve for a good is horizontal, its coefficient of price elasticity is","statements":[],"questionText":"When the demand curve for a good is horizontal, its coefficient of price elasticity is","options":[{"label":"A","text":"one.","paragraph":367,"evidence":[]},{"label":"B","text":"zero.","paragraph":368,"evidence":[]},{"label":"C","text":"equal to infinity.","paragraph":369,"evidence":["explicit_answer_line"]},{"label":"D","text":"less than unity.","paragraph":370,"evidence":[]}],"answer":{"status":"candidate","label":"C","optionIndex":2,"basis":"explicit","evidence":"Answer line at paragraph 371"},"explanation":"A horizontal demand curve means that consumers are perfectly responsive to price changes, even a tiny increase in price will reduce quantity demanded to zero, and a decrease in price will leading to everything being demanded from the market.","metadata":{},"paragraphs":{"question":366,"all":[366,367,368,369,370,371,372]},"unsupported":[],"assets":[],"warnings":[{"code":"manual_numbering","severity":"info","message":"The question number is typed text rather than Word numbering."}],"reviewStatus":"needs_confirmation"}'::jsonb,
    working = (coalesce(working, '{}'::jsonb) - 'options' - 'correctOptionLabel' - 'explanation' - 'questionText') || '{"questionText":"When the demand curve for a good is horizontal, its coefficient of price elasticity is","options":[{"label":"A","text":"one."},{"label":"B","text":"zero."},{"label":"C","text":"equal to infinity."},{"label":"D","text":"less than unity."}],"correctOptionLabel":"C","explanation":"A horizontal demand curve means that consumers are perfectly responsive to price changes, even a tiny increase in price will reduce quantity demanded to zero, and a decrease in price will leading to everything being demanded from the market.","topicId":null,"difficulty":null,"sourceLabel":"45."}'::jsonb,
    warnings = '[{"code":"manual_numbering","severity":"info","message":"The question number is typed text rather than Word numbering."}]'::jsonb,
    answer_candidate = '{"status":"candidate","label":"C","optionIndex":2,"basis":"explicit","evidence":"Answer line at paragraph 371"}'::jsonb,
    answer_confirmed = false,
    resolved_warnings = '[]'::jsonb,
    review_state = 'pending'
  where id = v_id;
  update public.import_batch_items
     set working = jsonb_set(working, '{prompt}', '""'::jsonb, true),
         extracted = jsonb_set(coalesce(extracted, '{}'::jsonb), '{prompt}', '""'::jsonb, true)
   where batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
     and item_kind = 'theory'
     and review_state = 'pending'
     and saved_question_id is null
     and coalesce(working->>'prompt','') ~ '^\d{1,3}[.)]?$';
end;
$patch$;
commit;

select source_number, item_kind, working->>'correctOptionLabel' as ans,
       left(coalesce(working->>'prompt', working->>'questionText'),50) as text,
       (select string_agg(o->>'label','') from jsonb_array_elements(coalesce(working->'options','[]'::jsonb)) o) as opts,
       jsonb_array_length(coalesce(warnings,'[]'::jsonb)) as warn_n
from import_batch_items where batch_id='0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
  and ((item_kind='objective' and source_number in (41,45))
    or (item_kind='theory' and source_number in (3,4,5,6,7,8)))
order by item_kind, source_number;