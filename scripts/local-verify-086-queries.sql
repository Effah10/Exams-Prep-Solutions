-- Direct helper checks (no admin permission required for internal helpers via superuser)
\echo === Mathematics approved union (expect 80) ===
select
  jsonb_array_length(public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000385', null)->'pages') as approved_pages,
  public.tutor_document_display_status(
    'approved',
    false,
    public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000385', null),
    public.tutor_knowledge_page_coverage(
      (
        select coalesce(jsonb_agg(jsonb_build_object('start', o.range_start, 'end', o.range_end)), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = 'a8600000-0860-4000-8000-000000000385'
      ),
      385
    ),
    385
  ) as document_status;

\echo === Social Studies with sibling draft (expect mixed + pending draft awareness) ===
select
  jsonb_array_length(public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000220', null)->'pages') as approved_pages,
  public.tutor_document_display_status(
    'approved',
    true,
    public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000220', null),
    public.tutor_knowledge_page_coverage(
      (
        select coalesce(jsonb_agg(jsonb_build_object('start', o.range_start, 'end', o.range_end)), '[]'::jsonb)
        from public.tutor_knowledge_originals o
        where o.curriculum_file_id = 'a8600000-0860-4000-8000-000000000220'
      ),
      220
    ),
    220
  ) as document_status;

\echo === Incomplete 100-page PDF with 1-40 approved (must be mixed, not approved) ===
select
  jsonb_array_length(public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000100', null)->'pages') as approved_pages,
  public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000100', null)->>'complete' as approved_complete,
  public.tutor_document_display_status(
    'approved',
    false,
    public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000100', null),
    public.tutor_knowledge_page_coverage(
      jsonb_build_array(jsonb_build_object('start', 1, 'end', 40)),
      100
    ),
    100
  ) as document_status;

\echo === Zero approved ===
select
  jsonb_array_length(public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000040', null)->'pages') as approved_pages,
  public.tutor_document_display_status(
    'draft',
    true,
    public.tutor_document_approved_coverage('a8600000-0860-4000-8000-000000000040', null),
    public.tutor_knowledge_page_coverage(
      jsonb_build_array(jsonb_build_object('start', 1, 'end', 40)),
      40
    ),
    40
  ) as document_status;

\echo === Manual approved source without original remains listable ===
select count(*) as manual_sources
from public.tutor_knowledge_sources s
where s.document_title = '086 VERIFY Manual approved no original'
  and not exists (select 1 from public.tutor_knowledge_originals o where o.source_id = s.id)
  and exists (
    select 1 from public.tutor_knowledge_versions v
    where v.source_id = s.id and v.status = 'approved'
  );

\echo === Student cannot execute internal helpers ===
select
  has_function_privilege('authenticated', 'public.tutor_document_approved_coverage(uuid,uuid)', 'execute') as auth_can_approved_coverage,
  has_function_privilege('authenticated', 'public.tutor_fragment_coverage_status(integer,integer,uuid,uuid)', 'execute') as auth_can_fragment_status,
  has_function_privilege('authenticated', 'public.tutor_document_display_status(text,boolean,jsonb,jsonb,integer)', 'execute') as auth_can_display_status,
  has_function_privilege('authenticated', 'public.tutor_coverage_pages_contain(jsonb,jsonb)', 'execute') as auth_can_contain;

\echo === Containment: equal counts different pages ===
select public.tutor_coverage_pages_contain(
  jsonb_build_object('pages', jsonb_build_array(1,2,3,4)),
  jsonb_build_object('pages', jsonb_build_array(5,6,7,8))
) as same_count_different_pages_contains;
