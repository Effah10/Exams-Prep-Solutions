-- READ-ONLY follow-up: function presence for 101-113 evidence.
select jsonb_build_object(
  'procs', (
    select jsonb_object_agg(proname, true)
    from (
      select distinct proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and proname in (
          'import_option_labels_unique',
          'import_selected_option_unambiguous',
          'admin_patch_import_item_working',
          'admin_restage_mixed_import_batch',
          'admin_bulk_confirm_import_answers',
          'theory_import_bank_prompt',
          'admin_save_theory_import_item',
          'admin_link_theory_import_item',
          'theory_import_assert_bank_reuse_match',
          'theory_import_working_reuse_fingerprint',
          'admin_archive_import_batch',
          'admin_restore_import_batch',
          'admin_resolve_unsupported_paragraph',
          'admin_replace_import_asset'
        )
    ) s
  ),
  'save_theory_markers', (
    select jsonb_build_object(
      'link_existing', def ilike '%link_existing%',
      'assert_match', def ilike '%theory_import_assert_bank_reuse_match%',
      'bank_prompt', def ilike '%theory_import_bank_prompt%',
      'import_link_content_mismatch', def ilike '%IMPORT_LINK_CONTENT_MISMATCH%'
    )
    from (
      select pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname='public' and p.proname='admin_save_theory_import_item'
      order by p.oid desc limit 1
    ) d
  ),
  'recorded_after_oct', (
    select coalesce(jsonb_agg(version order by version), '[]'::jsonb)
    from supabase_migrations.schema_migrations
    where version >= '20261014'
  )
) as probe;
