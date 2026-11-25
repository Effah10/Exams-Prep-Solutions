-- Local verification for migration 116 + Economics bank assets (no hosted SQL).

select
  i.source_number,
  (q.question_text ~* 'eps-asset:') as stem_has_asset,
  (coalesce(q.explanation, '') ~* 'eps-asset:') as expl_has_asset,
  (coalesce(q.explanation, '') ~* '500') as expl_has_calc,
  left(q.question_text, 100) as q_preview
from public.import_batch_items i
join public.questions q on q.id = i.saved_question_id
where i.batch_id = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06'
  and i.item_kind = 'objective'
  and i.source_number in (19, 32)
order by i.source_number;

select
  position('content.edit' in pg_get_functiondef('public.admin_delete_exam_paper(uuid)'::regprocedure)) > 0 as delete_requires_content_edit,
  position('admin_can_contribute_content' in pg_get_functiondef('public.admin_delete_exam_paper(uuid)'::regprocedure)) = 0 as delete_not_contribute,
  position('import_batch_has_blocking_warnings' in pg_get_functiondef('public.admin_save_import_item(uuid,timestamptz,jsonb,boolean,text[],text,uuid)'::regprocedure)) > 0 as save_uses_helper,
  exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_reassign_import_unsupported_paragraph'
  ) as reassign_exists,
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'exam_paper_questions' and column_name = 'membership_kind'
  ) as mixed_membership_kind_present;

-- Storage objects referenced by Q32 stem
select o.name
from storage.objects o
where o.name like '0d375f82%/%258%'
   or o.name like '%word_media_image2%'
limit 8;
