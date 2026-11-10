-- Local-only fixtures for migration 086 verification. Does not touch hosted data.
begin;

do $seed$
declare
  v_actor uuid := '08000000-0000-4000-8000-000000000080';
  v_math uuid := '22222222-2222-4222-8222-222222222222';
  v_social uuid := '44444444-4444-4444-8444-444444444444';
  v_physics uuid := 'ab31e20b-955c-4a28-ae58-c0cd02cd00a8';
  v_file_math uuid := 'a8600000-0860-4000-8000-000000000385';
  v_file_social uuid := 'a8600000-0860-4000-8000-000000000220';
  v_file_incomplete uuid := 'a8600000-0860-4000-8000-000000000100';
  v_file_zero uuid := 'a8600000-0860-4000-8000-000000000040';
  v_src_math_a uuid;
  v_src_math_b uuid;
  v_src_social_a uuid;
  v_src_social_b uuid;
  v_src_zero uuid;
  v_src_incomplete uuid;
  v_src_manual uuid;
  v_src_conflict_a uuid;
  v_src_conflict_b uuid;
  v_ver uuid;
  v_draft uuid;
  v_orig uuid;
  v_i integer;
begin
  -- Clean prior verify fixtures
  delete from public.tutor_knowledge_sections s
  using public.tutor_knowledge_versions v, public.tutor_knowledge_sources src
  where s.version_id = v.id
    and v.source_id = src.id
    and src.document_title like '086 VERIFY%';
  delete from public.tutor_knowledge_versions v
  using public.tutor_knowledge_sources src
  where v.source_id = src.id
    and src.document_title like '086 VERIFY%';
  delete from public.tutor_knowledge_originals o
  where o.filename like '086-verify-%';
  delete from public.tutor_knowledge_sources
  where document_title like '086 VERIFY%';
  delete from public.tutor_curriculum_files
  where id in (v_file_math, v_file_social, v_file_incomplete, v_file_zero)
     or filename like '086-verify-%';

  -- Curriculum files
  insert into public.tutor_curriculum_files (
    id, created_by, filename, byte_size, page_count, content_sha256, storage_path, status
  ) values
    (v_file_math, v_actor, '086-verify-math-385.pdf', 1500001, 385,
      repeat('a', 64), v_file_math::text || '/original.pdf', 'ready'),
    (v_file_social, v_actor, '086-verify-social-220.pdf', 1500001, 220,
      repeat('b', 64), v_file_social::text || '/original.pdf', 'ready'),
    (v_file_incomplete, v_actor, '086-verify-incomplete-100.pdf', 1500001, 100,
      repeat('c', 64), v_file_incomplete::text || '/original.pdf', 'ready'),
    (v_file_zero, v_actor, '086-verify-zero-40.pdf', 1500001, 40,
      repeat('d', 64), v_file_zero::text || '/original.pdf', 'ready');

  -- ---------- Mathematics: two approved sibling ranges 301-340 and 341-380 ----------
  insert into public.tutor_knowledge_sources (
    id, country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    (gen_random_uuid(), 'GH', 'wassce', v_math, 'shs', 'en',
      '086 VERIFY Mathematics Curriculum', 'syllabus_objective', v_actor, true)
  returning id into v_src_math_a;

  insert into public.tutor_knowledge_sources (
    id, country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    (gen_random_uuid(), 'GH', 'wassce', v_math, 'shs', 'en',
      '086 VERIFY Mathematics Curriculum', 'syllabus_objective', v_actor, true)
  returning id into v_src_math_b;

  -- Extracted originals across the PDF (max 40 pages each), including two approved ranges
  for v_i in 0..6 loop
    insert into public.tutor_knowledge_originals (
      created_by, source_id, filename, mime_type, byte_size, content_sha256,
      curriculum_file_id, range_start, range_end, extraction_text
    ) values (
      v_actor, v_src_math_a, '086-verify-math-385.pdf', 'application/pdf', 1500000, repeat('a', 64),
      v_file_math, v_i * 40 + 1, (v_i + 1) * 40, 'math awaiting ' || (v_i * 40 + 1)::text
    );
  end loop;
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values
    (v_actor, v_src_math_a, '086-verify-math-385.pdf', 'application/pdf', 1500000, repeat('a', 64),
      v_file_math, 281, 300, 'math awaiting 281'),
    (v_actor, v_src_math_a, '086-verify-math-385.pdf', 'application/pdf', 1500000, repeat('a', 64),
      v_file_math, 301, 340, 'math approved A'),
    (v_actor, v_src_math_b, '086-verify-math-385.pdf', 'application/pdf', 1500000, repeat('a', 64),
      v_file_math, 341, 380, 'math approved B'),
    (v_actor, v_src_math_a, '086-verify-math-385.pdf', 'application/pdf', 1500000, repeat('a', 64),
      v_file_math, 381, 385, 'math tail');

  -- Approve source A (301-340)
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_math_a, 1, 'draft', 'NaCCA', 'manual', repeat('1', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Math 301-340', 301, 340, 'Approved maths block A');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- Approve source B (341-380)
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_math_b, 1, 'draft', 'NaCCA', 'manual', repeat('2', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Math 341-380', 341, 380, 'Approved maths block B');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- ---------- Social Studies: 220 pages, sibling correction draft ----------
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_social, 'shs', 'en',
      '086 VERIFY Social Studies LM Y3 Online', 'teaching_explanation', v_actor, true)
  returning id into v_src_social_a;
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_social, 'shs', 'en',
      '086 VERIFY Social Studies LM Y3 Online', 'teaching_explanation', v_actor, true)
  returning id into v_src_social_b;

  for v_i in 0..4 loop
    insert into public.tutor_knowledge_originals (
      created_by, source_id, filename, mime_type, byte_size, content_sha256,
      curriculum_file_id, range_start, range_end, extraction_text
    ) values (
      v_actor,
      case when v_i < 2 then v_src_social_a else v_src_social_b end,
      '086-verify-social-220.pdf', 'application/pdf', 1500000, repeat('b', 64),
      v_file_social, v_i * 40 + 1, least((v_i + 1) * 40, 220), 'social range'
    );
  end loop;
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    v_actor, v_src_social_b, '086-verify-social-220.pdf', 'application/pdf', 1500000, repeat('b', 64),
    v_file_social, 201, 220, 'social tail'
  );

  -- Approved lead covers 1-60
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_social_a, 1, 'draft', 'Ministry of Education', 'manual', repeat('3', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Social 1-60', 1, 60, 'Approved social lead');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- Sibling correction draft on remaining scope
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_social_b, 1, 'draft', 'Ministry of Education', 'manual', repeat('4', 64), v_actor
  ) returning id into v_draft;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values
    (v_draft, 1, 'Social draft 61-100', 61, 100, 'Correction draft sibling A'),
    (v_draft, 2, 'Social draft 101-140', 101, 140, 'Correction draft sibling B'),
    (v_draft, 3, 'Social draft 141-180', 141, 180, 'Correction draft sibling C'),
    (v_draft, 4, 'Social draft 181-220', 181, 220, 'Correction draft sibling D');

  -- ---------- Zero approved (Physics staged/draft) ----------
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_physics, 'shs', 'en',
      '086 VERIFY Physics zero approved', 'teaching_explanation', v_actor, true)
  returning id into v_src_zero;
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    v_actor, v_src_zero, '086-verify-zero-40.pdf', 'application/pdf', 1500000, repeat('d', 64),
    v_file_zero, 1, 40, 'physics staged'
  );
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_zero, 1, 'draft', 'Local', 'manual', repeat('5', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Physics 1-40', 1, 40, 'Awaiting review');

  -- ---------- Incomplete extraction: 100-page PDF, only 1-40 extracted+approved ----------
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_math, 'shs', 'en',
      '086 VERIFY Incomplete extraction 100', 'syllabus_objective', v_actor, true)
  returning id into v_src_incomplete;
  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values (
    v_actor, v_src_incomplete, '086-verify-incomplete-100.pdf', 'application/pdf', 1500000, repeat('c', 64),
    v_file_incomplete, 1, 40, 'partial extract'
  );
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_incomplete, 1, 'draft', 'NaCCA', 'manual', repeat('6', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Incomplete 1-40', 1, 40, 'All extracted pages approved');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- ---------- Manual approved source with no original ----------
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_math, 'shs', 'en',
      '086 VERIFY Manual approved no original', 'teaching_explanation', v_actor, false)
  returning id into v_src_manual;
  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_manual, 1, 'draft', 'Manual entry', 'manual', repeat('7', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Manual note', null, null, 'Approved text without PDF original');
  update public.tutor_knowledge_versions
    set status = 'approved', approved_by = v_actor, approved_at = now()
    where id = v_ver;

  -- ---------- Conflicting fragments (mixed metadata / two sources same file contested) ----------
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_social, 'shs', 'en',
      '086 VERIFY Conflict fragment A', 'teaching_explanation', v_actor, true)
  returning id into v_src_conflict_a;
  insert into public.tutor_knowledge_sources (
    country_code, curriculum_code, subject_id, level_code, language_code,
    document_title, resource_kind, created_by, curriculum_batch
  ) values
    ('GH', 'wassce', v_physics, 'shs', 'fr',
      '086 VERIFY Conflict fragment B', 'syllabus_objective', v_actor, true)
  returning id into v_src_conflict_b;

  insert into public.tutor_curriculum_files (
    id, created_by, filename, byte_size, page_count, content_sha256, storage_path, status
  ) values (
    'a8600000-0860-4000-8000-000000000080', v_actor, '086-verify-conflict-80.pdf', 1500001, 80,
    repeat('e', 64), 'a8600000-0860-4000-8000-000000000080/original.pdf', 'ready'
  );

  insert into public.tutor_knowledge_originals (
    created_by, source_id, filename, mime_type, byte_size, content_sha256,
    curriculum_file_id, range_start, range_end, extraction_text
  ) values
    (v_actor, v_src_conflict_a, '086-verify-conflict-80.pdf', 'application/pdf', 1500000, repeat('e', 64),
      'a8600000-0860-4000-8000-000000000080', 1, 40, 'conflict A text'),
    (v_actor, v_src_conflict_b, '086-verify-conflict-80.pdf', 'application/pdf', 1500000, repeat('e', 64),
      'a8600000-0860-4000-8000-000000000080', 21, 60, 'conflict B overlapping different text');

  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_conflict_a, 1, 'draft', 'Publisher A', 'manual', repeat('8', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Conflict A', 1, 40, 'Left fragment unique text A');

  insert into public.tutor_knowledge_versions (
    source_id, version_number, status, provenance_label, acquired_by, content_sha256, created_by
  ) values (
    v_src_conflict_b, 1, 'draft', 'Publisher B', 'manual', repeat('9', 64), v_actor
  ) returning id into v_ver;
  insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
  values (v_ver, 1, 'Conflict B', 21, 60, 'Right fragment unique overlapping text B');
end;
$seed$;

commit;
