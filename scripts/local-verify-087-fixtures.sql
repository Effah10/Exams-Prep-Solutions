-- Local fixtures for 087: reviewed-flag/hash integrity, legacy key preservation,
-- 086-based revalidate, and full-PDF completePrepared. Local only.

select set_config('request.jwt.claim.sub', '08000000-0000-4000-8000-000000000080', false);
select set_config('request.jwt.claims', '{"sub":"08000000-0000-4000-8000-000000000080","role":"authenticated"}', false);

do $seed$
declare
  v_actor uuid := '08000000-0000-4000-8000-000000000080';
  v_chem uuid := '22222222-2222-4222-8222-222222222222';
  v_hist uuid := 'ab31e20b-955c-4a28-ae58-c0cd02cd00a8';
  v_file uuid := 'a8700000-0870-4000-8000-000000000283';
  v_hist_file uuid := 'a8700000-0870-4000-8000-000000000035';
  v_partial_file uuid := 'a8700000-0870-4000-8000-000000000100';
  v_src uuid;
  v_ver uuid;
  v_orig uuid;
  v_ws uuid;
  v_i integer;
  v_p integer;
  v_start integer;
  v_end integer;
  v_text text;
  v_hash text;
begin
  execute 'alter table public.tutor_knowledge_sections disable trigger tutor_knowledge_sections_guard';
  execute 'alter table public.tutor_knowledge_originals disable trigger tutor_knowledge_originals_guard';
  execute 'alter table public.tutor_curriculum_files disable trigger tutor_curriculum_files_guard';
  delete from public.tutor_section_embeddings e
  using public.tutor_knowledge_sections s
  join public.tutor_knowledge_versions v on v.id = s.version_id
  join public.tutor_knowledge_sources src on src.id = v.source_id
  where e.section_id = s.id
    and src.document_title like '087 VERIFY%';
  delete from public.tutor_knowledge_sections s
  using public.tutor_knowledge_versions v
  join public.tutor_knowledge_sources src on src.id = v.source_id
  where s.version_id = v.id
    and src.document_title like '087 VERIFY%';
  delete from public.tutor_knowledge_versions v
  using public.tutor_knowledge_sources src
  where v.source_id = src.id
    and src.document_title like '087 VERIFY%';
  delete from public.tutor_knowledge_workspaces w
  using public.tutor_knowledge_originals o
  where w.original_id = o.id
    and o.filename like '087-verify-%';
  delete from public.tutor_knowledge_originals where filename like '087-verify-%';
  delete from public.tutor_knowledge_sources where document_title like '087 VERIFY%';
  delete from public.tutor_curriculum_files where id in (v_file, v_hist_file, v_partial_file);
  execute 'alter table public.tutor_curriculum_files enable trigger tutor_curriculum_files_guard';
  execute 'alter table public.tutor_knowledge_originals enable trigger tutor_knowledge_originals_guard';
  execute 'alter table public.tutor_knowledge_sections enable trigger tutor_knowledge_sections_guard';

  insert into public.tutor_curriculum_files (
    id, created_by, filename, byte_size, page_count, content_sha256, storage_path, status
  ) values
    (v_file, v_actor, '087-verify-chem-283.pdf', 1500001, 283, repeat('c', 64), v_file::text || '/original.pdf', 'ready'),
    (v_hist_file, v_actor, '087-verify-history-35.pdf', 1500001, 35, repeat('d', 64), v_hist_file::text || '/original.pdf', 'ready'),
    (v_partial_file, v_actor, '087-verify-partial-100.pdf', 1500001, 100, repeat('e', 64), v_partial_file::text || '/original.pdf', 'ready');

  -- Chemistry: first range approved (1-40), later ranges extracted but unlinked.
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values (
    'GH', 'wassce', v_chem, 'shs', 'en',
    '087 VERIFY Chemistry fragmented', 'teaching_explanation', v_actor, true
  ) returning id into v_src;

  for v_i in 0..7 loop
    v_start := v_i * 40 + 1;
    exit when v_start > 283;
    v_end := least((v_i + 1) * 40, 283);
    v_text := '';
    for v_p in v_start..v_end loop
      v_text := v_text || format(E'--- pdf-page %s ---\n# Chem page %s\nBody for chemistry page %s.\n', v_p, v_p, v_p);
    end loop;
    insert into public.tutor_knowledge_originals (
      created_by, source_id, filename, mime_type, byte_size, content_sha256,
      curriculum_file_id, range_start, range_end, extraction_text
    ) values (
      v_actor,
      case when v_i = 0 then v_src else null end,
      '087-verify-chem-283.pdf', 'application/pdf', 1500000, repeat('c', 64),
      v_file, v_start, v_end, v_text
    ) returning id into v_orig;
    if v_i = 0 then
      insert into public.tutor_knowledge_versions (
        source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
      ) values (
        v_src, 1, 'draft', 'Ministry of Education', 'manual', repeat('1', 64), v_actor
      ) returning id into v_ver;
      insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
      values (v_ver, 1, 'Chem 1-40', 1, 40, 'Approved chemistry lead block');
      update public.tutor_knowledge_versions
        set status = 'approved', approved_by = v_actor, approved_at = now()
        where id = v_ver;
    elsif v_i = 1 then
      -- Legacy label/text workspace with an edited body that must be preserved.
      v_hash := public.tutor_workspace_hash(
        'Edited legacy title', v_chem, 'teaching_explanation', 'GH', 'wassce', 'shs', 'en',
        'Client supplied learning material', null, null,
        jsonb_build_array(jsonb_build_object(
          'sectionLabel', 'Edited chem page 41',
          'pageStart', 41,
          'pageEnd', 41,
          'bodyText', 'EDITED BODY KEEP ME'
        )),
        false
      );
      insert into public.tutor_knowledge_workspaces (
        original_id, created_by, document_title, subject_id, resource_kind,
        country_code, curriculum_code, level_code, language_code,
        provenance_label, sections, extraction_reviewed, content_sha256
      ) values (
        v_orig, v_actor, 'Edited legacy title', v_chem, 'teaching_explanation',
        'GH', 'wassce', 'shs', 'en',
        'Client supplied learning material',
        jsonb_build_array(jsonb_build_object(
          'label', 'Edited chem page 41',
          'pageStart', 41,
          'pageEnd', 41,
          'text', 'EDITED BODY KEEP ME'
        )),
        false,
        v_hash
      ) returning id into v_ws;
    end if;
  end loop;

  -- History: fully approved linked original (queue may still show Ready).
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values (
    'GH', 'wassce', v_hist, 'shs', 'en',
    '087 VERIFY History linked', 'teaching_explanation', v_actor, true
  ) returning id into v_src;

  v_text := '';
  for v_p in 1..35 loop
    v_text := v_text || format(E'--- pdf-page %s ---\n# History page %s\nBody for history page %s.\n', v_p, v_p, v_p);
  end loop;
  insert into public.tutor_knowledge_originals (
    id, created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    '57739268-d4eb-45de-98d1-078b4adb2484',
    v_actor, v_src, '087-verify-history-35.pdf', 'application/pdf', 1500000, repeat('d', 64),
    v_hist_file, 1, 35, v_text
  );

  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src, 1, 'draft', 'Client supplied learning material', 'manual', repeat('2', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'History 1-35', 1, 35, 'Approved history complete text');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- Partial PDF: 100 pages total, only 1–40 extracted/approved. Must stay mixed.
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values (
    'GH', 'wassce', v_chem, 'shs', 'en',
    '087 VERIFY Partial 100', 'teaching_explanation', v_actor, true
  ) returning id into v_src;
  v_text := '';
  for v_p in 1..40 loop
    v_text := v_text || format(E'--- pdf-page %s ---\n# Partial page %s\nBody %s.\n', v_p, v_p, v_p);
  end loop;
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    v_actor, v_src, '087-verify-partial-100.pdf', 'application/pdf', 1500000, repeat('e', 64),
    v_partial_file, 1, 40, v_text
  );
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src, 1, 'draft', 'Client supplied learning material', 'manual', repeat('3', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Partial 1-40', 1, 40, 'Only forty of one hundred pages');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;
end;
$seed$;

\echo === materialize: reviewed stays false and hash matches ===
select public.tutor_materialize_extraction_workspaces('a8700000-0870-4000-8000-000000000283') as materialized;

select
  count(*) filter (where w.extraction_reviewed) as reviewed_true,
  count(*) filter (where not w.extraction_reviewed) as reviewed_false,
  bool_and(
    w.content_sha256 = public.tutor_workspace_hash(
      w.document_title, w.subject_id, w.resource_kind, w.country_code, w.curriculum_code,
      w.level_code, w.language_code, w.provenance_label, w.provenance_note, w.source_uri,
      w.sections, w.extraction_reviewed
    )
  ) as hash_matches_state
from public.tutor_knowledge_workspaces w
join public.tutor_knowledge_originals o on o.id = w.original_id
where o.curriculum_file_id = 'a8700000-0870-4000-8000-000000000283'
  and o.source_id is null;

\echo === legacy key conversion preserves edited body ===
select
  w.sections -> 0 ->> 'sectionLabel' as label,
  w.sections -> 0 ->> 'bodyText' as body,
  w.extraction_reviewed as reviewed
from public.tutor_knowledge_workspaces w
join public.tutor_knowledge_originals o on o.id = w.original_id
where o.curriculum_file_id = 'a8700000-0870-4000-8000-000000000283'
  and o.range_start = 41;

\echo === prepare chemistry full PDF ===
select
  j->>'outcome' as outcome,
  j->'scope'->>'completePrepared' as complete_prepared,
  j->'scope'->>'extractedPreparedComplete' as extracted_complete,
  j->'scope'->>'pageEnd' as page_end,
  j->'scope'->>'totalPdfPages' as total_pages,
  j->'scope'->>'hasUnexplainedGaps' as gaps
from (
  select public.admin_prepare_tutor_document_approval(
    (select id from public.tutor_knowledge_sources where document_title = '087 VERIFY Chemistry fragmented' limit 1),
    'a8700000-0870-4000-8000-000000000283',
    null
  ) as j
) q;

\echo === revalidate History fully approved ===
select
  j->>'documentStatus' as document_status,
  j->>'hasApproved' as has_approved,
  j->>'hasDraft' as has_draft,
  j->>'pendingUnlinked' as pending_unlinked,
  j->'approvedCoverage'->>'complete' as approved_complete
from (
  select public.admin_revalidate_tutor_import_item(
    '57739268-d4eb-45de-98d1-078b4adb2484', null, null
  ) as j
) q;

\echo === revalidate partial 40/100 stays mixed ===
select
  j->>'documentStatus' as document_status,
  j->'approvedCoverage'->>'complete' as approved_complete,
  jsonb_array_length(j->'approvedCoverage'->'pages') as approved_pages,
  j->>'pageCount' as page_count
from (
  select public.admin_revalidate_tutor_import_item(
    null,
    'a8700000-0870-4000-8000-000000000100',
    null
  ) as j
) q;

\echo === scope for partial prepared draft is not completePrepared ===
select
  public.tutor_document_draft_scope(v.id)->>'completePrepared' as complete_prepared,
  public.tutor_document_draft_scope(v.id)->>'extractedPreparedComplete' as extracted_complete,
  public.tutor_document_draft_scope(v.id)->>'totalPdfPages' as total_pages,
  public.tutor_document_draft_scope(v.id)->>'pageEnd' as page_end
from public.tutor_knowledge_versions v
join public.tutor_knowledge_sources s on s.id = v.source_id
where s.document_title = '087 VERIFY Partial 100'
  and v.status = 'approved';

\echo === prepare on 40/100 must not return already_approved ===
select
  j->>'outcome' as outcome,
  j->>'status' as status,
  j->'scope'->>'completePrepared' as complete_prepared,
  j->'scope'->>'extractedPreparedComplete' as extracted_complete,
  j->'scope'->>'totalPdfPages' as total_pages,
  (j->>'outcome' is distinct from 'already_approved') as refused_already_approved
from (
  select public.admin_prepare_tutor_document_approval(
    (select id from public.tutor_knowledge_sources where document_title = '087 VERIFY Partial 100' limit 1),
    'a8700000-0870-4000-8000-000000000100',
    null
  ) as j
) q;

\echo === concurrent workspace save: materialize keeps post-lock content ===
do $concurrent$
declare
  v_actor uuid := '08000000-0000-4000-8000-000000000080';
  v_file uuid := 'a8700000-0870-4000-8000-000000000283';
  v_orig uuid;
  v_ws uuid;
  v_text text;
  v_sections jsonb;
  v_kept boolean;
  v_count integer;
begin
  -- Unlinked range used only for this race regression.
  v_text := E'--- pdf-page 301 ---\n# Race page 301\nRAW EXTRACTION 301.\n--- pdf-page 302 ---\n# Race page 302\nRAW EXTRACTION 302.\n';
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    v_actor, null, '087-verify-chem-283.pdf', 'application/pdf', 1500000, repeat('c', 64),
    v_file, 301, 302, v_text
  ) returning id into v_orig;

  insert into public.tutor_knowledge_workspaces (
    original_id, created_by, document_title, subject_id, resource_kind,
    country_code, curriculum_code, level_code, language_code,
    provenance_label, sections, extraction_reviewed, content_sha256
  ) values (
    v_orig, v_actor, 'Race stale title', null, 'teaching_explanation',
    'GH', 'wassce', 'shs', 'en',
    'Client supplied learning material',
    jsonb_build_array(jsonb_build_object(
      'sectionLabel', 'Race page 301',
      'pageStart', 301,
      'pageEnd', 301,
      'bodyText', 'STALE PRE-LOCK BODY'
    )),
    false,
    repeat('9', 64)
  ) returning id into v_ws;

  -- Simulate a concurrent desk save that commits before materialize's
  -- SELECT … FOR UPDATE snapshot: fresher edited body on page 301.
  update public.tutor_knowledge_workspaces
  set document_title = 'Race concurrent title',
      sections = jsonb_build_array(jsonb_build_object(
        'sectionLabel', 'Race page 301',
        'pageStart', 301,
        'pageEnd', 301,
        'bodyText', 'CONCURRENT SAVE KEEP ME'
      )),
      content_sha256 = public.tutor_workspace_hash(
        'Race concurrent title', null, 'teaching_explanation', 'GH', 'wassce', 'shs', 'en',
        'Client supplied learning material', null, null,
        jsonb_build_array(jsonb_build_object(
          'sectionLabel', 'Race page 301',
          'pageStart', 301,
          'pageEnd', 301,
          'bodyText', 'CONCURRENT SAVE KEEP ME'
        )),
        false
      )
  where id = v_ws;

  v_count := public.tutor_materialize_extraction_workspaces(v_file);

  select
    bool_or(elem ->> 'bodyText' = 'CONCURRENT SAVE KEEP ME'),
    w.sections
  into v_kept, v_sections
  from public.tutor_knowledge_workspaces w
  cross join lateral jsonb_array_elements(w.sections) elem
  where w.id = v_ws
  group by w.sections;

  if v_kept is not true then
    raise exception 'CONCURRENT_SAVE_OVERWRITE: edited body lost';
  end if;
  if not exists (
    select 1
    from jsonb_array_elements(v_sections) elem
    where (elem ->> 'pageStart')::integer = 302
  ) then
    raise exception 'CONCURRENT_SAVE_TOPUP: missing page 302 after materialize';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_sections) elem
    where elem ->> 'bodyText' = 'STALE PRE-LOCK BODY'
       or elem ->> 'bodyText' = 'RAW EXTRACTION 301'
  ) then
    raise exception 'CONCURRENT_SAVE_STALE: stale or raw extraction replaced concurrent edit';
  end if;

  raise notice 'concurrent_save_ok materialize=% kept=true topped_up=302', v_count;
end;
$concurrent$;
