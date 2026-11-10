select set_config('request.jwt.claim.sub', '08000000-0000-4000-8000-000000000080', false);
select set_config('request.jwt.claims', '{"sub":"08000000-0000-4000-8000-000000000080","role":"authenticated"}', false);
select auth.uid() as uid;
select public.admin_has_permission('content.view') as can_view;

\echo === admin_list documentStatus for 086 fixtures ===
select document_title,
  status as lead_status,
  document_status,
  approved_page_count,
  extracted_page_count,
  draft_version_id is not null as has_lead_draft
from jsonb_to_recordset((
  public.admin_list_tutor_knowledge('','',null,'','','','','',100,0,'title_asc')
)->'items') as x(
  document_title text,
  status text,
  document_status text,
  approved_page_count int,
  extracted_page_count int,
  draft_version_id uuid
)
where document_title like '086 VERIFY%'
order by document_title;

\echo === Approved filter must not include mixed / with-changes ===
select document_title, document_status
from jsonb_to_recordset((
  public.admin_list_tutor_knowledge('','',null,'','','','approved','',100,0,'title_asc')
)->'items') as x(
  document_title text,
  document_status text
)
where document_title like '086 VERIFY%'
order by document_title;

\echo === Manual source appears ===
select document_title, document_status, original_id
from jsonb_to_recordset((
  public.admin_list_tutor_knowledge('','',null,'','','','','',100,0,'title_asc')
)->'items') as x(
  document_title text,
  document_status text,
  original_id uuid
)
where document_title = '086 VERIFY Manual approved no original';
