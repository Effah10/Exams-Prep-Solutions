select jsonb_build_object(
  'bulk_confirm_def_has_theory_exclude',
  pg_get_functiondef('public.admin_bulk_confirm_import_answers(uuid,uuid[])'::regprocedure)
    like '%item_kind%theory%',
  'bulk_confirm_def_has_option_unique',
  pg_get_functiondef('public.admin_bulk_confirm_import_answers(uuid,uuid[])'::regprocedure)
    like '%import_option_labels_unique%',
  'bulk_confirm_def_has_working_match',
  pg_get_functiondef('public.admin_bulk_confirm_import_answers(uuid,uuid[])'::regprocedure)
    like '%import_working_matches_extracted_candidate%',
  'apply_reparse_has_stale',
  pg_get_functiondef('public.admin_apply_import_reparse(uuid,jsonb,text)'::regprocedure)
    like '%IMPORT_REPARSE_STALE%',
  'apply_reparse_has_seen',
  pg_get_functiondef('public.admin_apply_import_reparse(uuid,jsonb,text)'::regprocedure)
    like '%v_seen%',
  'item_cols',
  coalesce((
    select jsonb_agg(column_name order by column_name)
    from information_schema.columns
    where table_schema = 'public' and table_name = 'import_batch_items'
      and column_name in ('item_kind', 'section_id', 'saved_question_id', 'answer_confirmed', 'group_id')
  ), '[]'::jsonb),
  'batch_has_group_id',
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'import_batches' and column_name = 'group_id'
  ),
  'latest_recorded',
  (select max(version) from supabase_migrations.schema_migrations),
  'count_recorded',
  (select count(*) from supabase_migrations.schema_migrations)
) as probe;
