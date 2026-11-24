-- Local-only: prove unresolved explanation_mismatch_suspected (severity=warning)
-- blocks publication even for an already-saved item (migration 109).

begin;
select set_config('eps.import_item_internal', '1', true);

-- Pick a saved COMPLETE objective item on the linked objective paper.
create temporary table _mismatch_probe as
select i.id as item_id,
       i.saved_question_id as question_id,
       i.warnings as old_warnings,
       i.resolved_warnings as old_resolved,
       epq.paper_id
from public.import_batch_items i
join public.exam_paper_questions epq on epq.question_id = i.saved_question_id
where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'::uuid
  and i.item_kind = 'objective'
  and i.review_state = 'saved'
  and i.saved_question_id is not null
  and i.source_number = 45
limit 1;

update public.import_batch_items i
set warnings = coalesce(warnings, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'code', 'explanation_mismatch_suspected',
      'severity', 'warning',
      'message', 'Regression probe: unresolved explanation mismatch must block publish.'
    )),
    resolved_warnings = '[]'::jsonb
from _mismatch_probe p
where i.id = p.item_id;

select
  public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings) as helper_blocks,
  (public.exam_paper_publication_check(p.paper_id) ->> 'publishable')::boolean as publishable,
  exists (
    select 1
    from jsonb_array_elements(public.exam_paper_publication_check(p.paper_id) -> 'problems') prob
    where (prob ->> 'questionId')::uuid = p.question_id
      and (prob -> 'reasons') ? 'unresolved_warnings'
  ) as has_unresolved_warnings_reason
from import_batch_items i
join _mismatch_probe p on p.item_id = i.id;

-- Restore prior warnings so staff edits are preserved after the probe.
update public.import_batch_items i
set warnings = p.old_warnings,
    resolved_warnings = p.old_resolved
from _mismatch_probe p
where i.id = p.item_id;

select 'restored' as status, i.source_number,
       public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings) as helper_blocks_after
from import_batch_items i
join _mismatch_probe p on p.item_id = i.id;

rollback;
