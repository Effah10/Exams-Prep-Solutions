-- Local fixtures for 087: fragmented complete PDF + already-linked History queue state.
-- Safe for local only. Does not touch hosted documents.

select set_config('request.jwt.claim.sub', '08000000-0000-4000-8000-000000000080', false);
select set_config('request.jwt.claims', '{"sub":"08000000-0000-4000-8000-000000000080","role":"authenticated"}', false);

do $seed$
declare
  v_actor uuid := '08000000-0000-4000-8000-000000000080';
  v_chem uuid := '22222222-2222-4222-8222-222222222222';
  v_hist uuid := 'ab31e20b-955c-4a28-ae58-c0cd02cd00a8';
  v_file uuid := 'a8700000-0870-4000-8000-000000000283';
  v_hist_file uuid := 'a8700000-0870-4000-8000-000000000035';
  v_src uuid;
  v_ver uuid;
  v_orig uuid;
  v_i integer;
  v_p integer;
  v_start integer;
  v_end integer;
  v_text text;
begin
  -- Clean prior 087 verify rows. Temporarily disable immutability guards so
  -- approved fixture rows can be removed locally without hosted impact.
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
  delete from public.tutor_curriculum_files where id in (v_file, v_hist_file);
  execute 'alter table public.tutor_curriculum_files enable trigger tutor_curriculum_files_guard';
  execute 'alter table public.tutor_knowledge_originals enable trigger tutor_knowledge_originals_guard';
  execute 'alter table public.tutor_knowledge_sections enable trigger tutor_knowledge_sections_guard';

  insert into public.tutor_curriculum_files (
    id, created_by, filename, byte_size, page_count, content_sha256, storage_path, status
  ) values
    (v_file, v_actor, '087-verify-chem-283.pdf', 1500001, 283, repeat('c', 64), v_file::text || '/original.pdf', 'ready'),
    (v_hist_file, v_actor, '087-verify-history-35.pdf', 1500001, 35, repeat('d', 64), v_hist_file::text || '/original.pdf', 'ready');

  -- Chemistry: first range approved (1-40), later ranges extracted but unlinked with text only.
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values (
    'GH', 'wassce', v_chem, 'shs', 'en',
    '087 VERIFY Chemistry fragmented', 'teaching_explanation', v_actor, true
  ) returning id into v_src;

  -- Eight ranges cover pages 1–283 (40-page chunks; last chunk 281–283).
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
    end if;
  end loop;

  -- History: fully approved linked original that the import queue may still show as Ready.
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
end;
$seed$;

\echo === materialize extraction workspaces for chemistry ===
select public.tutor_materialize_extraction_workspaces('a8700000-0870-4000-8000-000000000283');

\echo === prepare chemistry should include remaining pages or report gaps honestly ===
select jsonb_pretty(public.admin_prepare_tutor_document_approval(
  (select id from public.tutor_knowledge_sources where document_title = '087 VERIFY Chemistry fragmented' limit 1),
  'a8700000-0870-4000-8000-000000000283',
  null
));

\echo === revalidate history original reports approved documentStatus ===
select jsonb_pretty(public.admin_revalidate_tutor_import_item(
  '57739268-d4eb-45de-98d1-078b4adb2484',
  null,
  null
));
