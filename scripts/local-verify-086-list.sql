select set_config('request.jwt.claim.sub', '08000000-0000-4000-8000-000000000080', false);
select set_config('request.jwt.claims', '{"sub":"08000000-0000-4000-8000-000000000080","role":"authenticated"}', false);
select auth.uid() as uid;
select public.admin_has_permission('content.view') as can_view;

\echo === admin_list documentStatus for 086 fixtures ===
select
  item->>'documentTitle' as document_title,
  item->>'status' as lead_status,
  item->>'documentStatus' as document_status,
  (item->>'approvedPageCount')::int as approved_page_count,
  (item->>'extractedPageCount')::int as extracted_page_count,
  nullif(item->>'draftVersionId', '') is not null as has_lead_draft
from jsonb_array_elements((
  public.admin_list_tutor_knowledge('','',null,'','','','','',100,0,'title_asc')
)->'items') as item
where item->>'documentTitle' like '086 VERIFY%'
order by 1;

\echo === Approved filter must not include mixed / with-changes ===
select
  item->>'documentTitle' as document_title,
  item->>'documentStatus' as document_status
from jsonb_array_elements((
  public.admin_list_tutor_knowledge('','',null,'','','','approved','',100,0,'title_asc')
)->'items') as item
where item->>'documentTitle' like '086 VERIFY%'
order by 1;

\echo === Manual source appears ===
select
  item->>'documentTitle' as document_title,
  item->>'documentStatus' as document_status,
  item->>'originalId' as original_id
from jsonb_array_elements((
  public.admin_list_tutor_knowledge('','',null,'','','','','',100,0,'title_asc')
)->'items') as item
where item->>'documentTitle' = '086 VERIFY Manual approved no original';
