-- Recheck the ten saved Government theory items (batch 8f0ab66c…) against the
-- migration-113 full reuse fingerprint. Read-only: does not update import,
-- bank, or paper membership rows.
--
-- Expected: prompts/parts/rubric/assets match; solutions differ on every item
-- (import working has an extra lead-in block the bank solutions lack).

with items as (
  select i.source_number, i.saved_question_id as qid, i.working
  from public.import_batch_items i
  where i.batch_id = '8f0ab66c-f17a-4819-97b9-f107f1271283'
    and i.item_kind = 'theory'
)
select i.source_number,
       public.theory_import_norm_text(public.theory_import_bank_prompt(i.working))
         = public.theory_import_norm_text(q.question_text) as prompt_match,
       (public.theory_import_working_reuse_fingerprint(i.working) -> 'parts')
         = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'parts') as parts_match,
       (public.theory_import_working_reuse_fingerprint(i.working) -> 'solutions')
         = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'solutions') as solutions_match,
       (public.theory_import_working_reuse_fingerprint(i.working) -> 'rubric')
         = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'rubric') as rubric_match,
       (public.theory_import_working_reuse_fingerprint(i.working) -> 'assets')
         = (public.theory_import_bank_reuse_fingerprint(i.qid) -> 'assets') as assets_match,
       length(coalesce((
         select string_agg(coalesce(b->>'text',''), E'\n' order by ord)
         from jsonb_array_elements(coalesce(i.working->'suggestion'->'blocks','[]'::jsonb)) with ordinality t(b,ord)
       ),'')) as import_solution_chars,
       length(coalesce((
         select string_agg(coalesce(b->>'text',''), E'\n' order by s.stable_key, ord)
         from public.theory_suggested_solutions s
         left join lateral jsonb_array_elements(coalesce(s.working_content->'blocks','[]'::jsonb)) with ordinality t(b,ord) on true
         where s.question_id = i.qid
       ),'')) as bank_solution_chars
from items i
join public.questions q on q.id = i.qid
order by i.source_number;
