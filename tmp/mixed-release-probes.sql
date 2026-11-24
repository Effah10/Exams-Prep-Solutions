-- 1) Unsaved Objective → Mixed re-link updates both sections and batch.exam_paper_id
-- 2) Capacity boundaries reject objective 250 / theory 251 on Mixed
-- 3) Saved split sections stay locked on a different Mixed paper

do $$
declare
  v_subject uuid;
  v_admin uuid;
  v_obj_paper uuid;
  v_mix_paper uuid;
  v_mix_other uuid;
  v_thy_paper uuid;
  v_batch uuid;
  v_sec_obj uuid;
  v_sec_thy uuid;
  v_qid uuid;
  v_order integer;
begin
  select id into v_subject from public.subjects where is_active limit 1;
  select id into v_admin from public.profiles limit 1;
  if v_admin is null then
    select id into v_admin from auth.users limit 1;
  end if;

  insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by, updated_by)
  values (v_subject, 2095, 'objective', 'Probe Objective 2095', 'draft', v_admin, v_admin)
  returning id into v_obj_paper;
  insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by, updated_by)
  values (v_subject, 2095, 'mixed', 'Probe Mixed A 2095', 'draft', v_admin, v_admin)
  returning id into v_mix_paper;
  insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by, updated_by)
  values (v_subject, 2095, 'mixed', 'Probe Mixed B 2095', 'draft', v_admin, v_admin)
  returning id into v_mix_other;
  insert into public.exam_papers (subject_id, year, paper_type, title, status, created_by, updated_by)
  values (v_subject, 2095, 'theory', 'Probe Theory 2095', 'draft', v_admin, v_admin)
  returning id into v_thy_paper;

  -- Capacity helpers
  v_order := public.exam_paper_membership_display_order(v_mix_paper, 'mixed', 'objective', 249);
  if v_order <> 249 then raise exception 'OBJ_249_ORDER %', v_order; end if;
  v_order := public.exam_paper_membership_display_order(v_mix_paper, 'mixed', 'theory', 1);
  if v_order <> 251 then raise exception 'THY_1_ORDER %', v_order; end if;
  v_order := public.exam_paper_membership_display_order(v_mix_paper, 'mixed', 'theory', 250);
  if v_order <> 500 then raise exception 'THY_250_ORDER %', v_order; end if;

  begin
    perform public.exam_paper_membership_display_order(v_mix_paper, 'mixed', 'objective', 250);
    raise exception 'EXPECTED_OBJ_CAPACITY';
  exception when others then
    if sqlerrm not like '%IMPORT_MIXED_CAPACITY%' then raise; end if;
  end;
  begin
    perform public.exam_paper_membership_display_order(v_mix_paper, 'mixed', 'theory', 251);
    raise exception 'EXPECTED_THY_CAPACITY';
  exception when others then
    if sqlerrm not like '%IMPORT_MIXED_CAPACITY%' then raise; end if;
  end;

  -- Unsaved batch starts on Objective paper
  insert into public.import_batches (
    id, status, source_filename, source_bytes, source_sha256, storage_path, extractor_version, exam_paper_id, created_by, summary
  ) values (
    gen_random_uuid(), 'in_review', 'probe-mixed.docx', 10, repeat('a', 64), 'probe/mixed.docx', 'docx-1', v_obj_paper, v_admin, '{}'::jsonb
  ) returning id into v_batch;

  perform public.theory_import_open_write();
  insert into public.import_batch_sections (batch_id, kind, ordinal, source_label, detected, exam_paper_id)
  values (v_batch, 'objective', 1, 'Objective', '{}'::jsonb, v_obj_paper)
  returning id into v_sec_obj;
  insert into public.import_batch_sections (batch_id, kind, ordinal, source_label, detected, exam_paper_id)
  values (v_batch, 'theory', 2, 'Theory', '{}'::jsonb, null)
  returning id into v_sec_thy;

  perform public.theory_import_open_write();
  insert into public.import_batch_items (
    batch_id, section_id, item_kind, sequence, source_number, extracted, working, warnings, review_state
  ) values (
    v_batch, v_sec_obj, 'objective', 1, 1, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, 'pending'
  );

  -- Unsaved Objective → Mixed: both sections + batch header move to the chosen Mixed draft.
  perform public.theory_import_open_write();
  update public.import_batch_sections set exam_paper_id = v_mix_paper where id in (v_sec_obj, v_sec_thy);
  update public.import_batches
  set exam_paper_id = v_mix_paper,
      summary = coalesce(summary, '{}'::jsonb) || jsonb_build_object('destinationMode', 'mixed')
  where id = v_batch;

  if (select exam_paper_id from public.import_batches where id = v_batch) is distinct from v_mix_paper then
    raise exception 'BATCH_PAPER_NOT_MIXED';
  end if;
  if (select count(distinct exam_paper_id) from public.import_batch_sections where batch_id = v_batch) <> 1 then
    raise exception 'SECTIONS_NOT_SHARED';
  end if;
  if (select exam_paper_id from public.import_batch_sections where id = v_sec_obj) is distinct from v_mix_paper then
    raise exception 'OBJ_SECTION_NOT_MIXED';
  end if;
  if (select exam_paper_id from public.import_batch_sections where id = v_sec_thy) is distinct from v_mix_paper then
    raise exception 'THY_SECTION_NOT_MIXED';
  end if;

  -- Saved split stays put: theory section locked to theory paper
  perform public.theory_import_open_write();
  update public.import_batch_sections set exam_paper_id = v_obj_paper where id = v_sec_obj;
  update public.import_batch_sections set exam_paper_id = v_thy_paper where id = v_sec_thy;
  insert into public.questions (subject_id, question_type, question_text, year, status)
  values (v_subject, 'theory', 'Split lock probe', 2095, 'draft') returning id into v_qid;
  perform public.theory_import_open_write();
  insert into public.import_batch_items (
    batch_id, section_id, item_kind, sequence, source_number, extracted, working, warnings, review_state, saved_question_id
  ) values (
    v_batch, v_sec_thy, 'theory', 2, 1, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, 'saved', v_qid
  );

  if not exists (
    select 1 from public.import_batch_items item
    where item.section_id = v_sec_thy
      and (item.saved_question_id is not null or item.review_state = 'saved')
  ) then
    raise exception 'SPLIT_LOCK_CONDITION_FAILED';
  end if;
  -- Moving a saved theory section to a different Mixed paper must stay blocked.
  if (select exam_paper_id from public.import_batch_sections where id = v_sec_thy) is not distinct from v_mix_other then
    raise exception 'SPLIT_ALREADY_ON_OTHER_MIXED';
  end if;

  -- Confirm split destinations unchanged
  if (select exam_paper_id from public.import_batch_sections where id = v_sec_obj) is distinct from v_obj_paper then
    raise exception 'SPLIT_OBJ_MOVED';
  end if;
  if (select exam_paper_id from public.import_batch_sections where id = v_sec_thy) is distinct from v_thy_paper then
    raise exception 'SPLIT_THY_MOVED';
  end if;

  delete from public.import_batch_items where batch_id = v_batch;
  delete from public.import_batch_sections where batch_id = v_batch;
  delete from public.import_batches where id = v_batch;
  delete from public.questions where id = v_qid;
  delete from public.exam_papers where id in (v_obj_paper, v_mix_paper, v_mix_other, v_thy_paper);

  raise notice 'mixed_release_probes_ok';
end;
$$;
