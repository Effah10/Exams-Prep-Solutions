select jsonb_build_object(
  'recorded_migrations_from_20261013',
  coalesce((
    select jsonb_agg(version order by version)
    from supabase_migrations.schema_migrations
    where version >= '20261013'
  ), '[]'::jsonb),
  'funcs',
  coalesce((
    select jsonb_agg(jsonb_build_object('proname', p.proname, 'args', pg_get_function_identity_arguments(p.oid)) order by p.proname, 2)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'admin_bulk_confirm_import_answers',
        'admin_patch_import_item_working',
        'admin_restage_mixed_import_batch',
        'admin_apply_import_reparse',
        'admin_preview_import_reparse',
        'import_option_labels_unique',
        'import_selected_option_unambiguous',
        'import_mixed_recovery_fingerprint',
        'import_reparse_item_fingerprint',
        'import_working_payload_valid',
        'admin_save_import_item',
        'admin_reset_import_batch_items',
        'admin_attach_objective_import_section',
        'admin_stage_theory_import'
      )
  ), '[]'::jsonb),
  'batch_cols',
  coalesce((
    select jsonb_agg(column_name order by column_name)
    from information_schema.columns
    where table_schema = 'public' and table_name = 'import_batches'
      and column_name in ('document_role', 'answer_key', 'answer_match_summary', 'source_kind', 'group_id', 'extractor_version')
  ), '[]'::jsonb),
  'has_import_batch_sections', to_regclass('public.import_batch_sections') is not null,
  'has_apply_reparse', to_regprocedure('public.admin_apply_import_reparse(uuid,jsonb,text)') is not null,
  'has_bulk_confirm_selected', to_regprocedure('public.admin_bulk_confirm_import_answers(uuid,uuid[])') is not null,
  'has_bulk_confirm_batch_only', to_regprocedure('public.admin_bulk_confirm_import_answers(uuid)') is not null,
  'has_option_labels_unique', to_regprocedure('public.import_option_labels_unique(jsonb)') is not null,
  'has_patch_101', to_regprocedure('public.admin_patch_import_item_working(uuid,jsonb,boolean)') is not null,
  'has_patch_102', to_regprocedure('public.admin_patch_import_item_working(uuid,jsonb,timestamptz,boolean)') is not null,
  'has_restage_102', to_regprocedure('public.admin_restage_mixed_import_batch(uuid,text,jsonb,jsonb,jsonb,jsonb)') is not null,
  'has_reparse_fp_099', to_regprocedure('public.import_reparse_item_fingerprint(uuid)') is not null,
  'save_mentions_options_ambiguous',
  coalesce((
    select pg_get_functiondef('public.admin_save_import_item(uuid,timestamptz,jsonb,boolean,text[],text,uuid)'::regprocedure)
           like '%IMPORT_OPTIONS_AMBIGUOUS%'
  ), false)
) as probe;
