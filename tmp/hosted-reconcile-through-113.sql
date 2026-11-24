-- READ-ONLY hosted reconciliation probe through migration 113.
-- Do not INSERT/UPDATE/DELETE. Evidence only.

select jsonb_build_object(
  'recorded_count', (select count(*) from supabase_migrations.schema_migrations),
  'recorded_latest', (select version from supabase_migrations.schema_migrations order by version desc limit 1),
  'has_109', exists (select 1 from supabase_migrations.schema_migrations where version = '20261115230000'),
  'has_110', exists (select 1 from supabase_migrations.schema_migrations where version = '20261115240000'),
  'has_111', exists (select 1 from supabase_migrations.schema_migrations where version = '20261115250000'),
  'has_112', exists (select 1 from supabase_migrations.schema_migrations where version = '20261116120000'),
  'has_113', exists (select 1 from supabase_migrations.schema_migrations where version = '20261124120000'),
  'import_group_id', exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='import_batches' and column_name='import_group_id'
  ),
  'import_batch_sections', to_regclass('public.import_batch_sections') is not null,
  'item_kind', exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='import_batch_items' and column_name='item_kind'
  ),
  'admin_apply_import_reparse', to_regprocedure('public.admin_apply_import_reparse(uuid,jsonb,text)') is not null,
  'import_reparse_item_fingerprint', to_regprocedure('public.import_reparse_item_fingerprint(uuid)') is not null,
  'admin_bulk_confirm_import_answers_2arg', to_regprocedure('public.admin_bulk_confirm_import_answers(uuid,uuid[])') is not null,
  'import_option_labels_unique', to_regprocedure('public.import_option_labels_unique(jsonb)') is not null,
  'admin_patch_import_item_working', to_regprocedure('public.admin_patch_import_item_working(uuid,timestamptz,jsonb)') is not null
    or to_regprocedure('public.admin_patch_import_item_working(uuid,timestamp with time zone,jsonb)') is not null,
  'admin_restage_mixed_import_batch', exists (
    select 1 from pg_proc where proname = 'admin_restage_mixed_import_batch'
  ),
  'theory_import_bank_prompt', to_regprocedure('public.theory_import_bank_prompt(jsonb)') is not null,
  'admin_link_theory_import_item', to_regprocedure('public.admin_link_theory_import_item(uuid,timestamptz,uuid)') is not null
    or to_regprocedure('public.admin_link_theory_import_item(uuid,timestamp with time zone,uuid)') is not null,
  'theory_import_assert_bank_reuse_match', to_regprocedure('public.theory_import_assert_bank_reuse_match(uuid,jsonb,uuid)') is not null,
  'bulk_confirm_has_theory_exclude', coalesce((
    select pg_get_functiondef(p.oid) ilike '%theory%'
      and pg_get_functiondef(p.oid) ilike '%item_kind%'
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_bulk_confirm_import_answers'
    order by p.oid desc limit 1
  ), false),
  'save_theory_has_link_existing', coalesce((
    select pg_get_functiondef(p.oid) ilike '%link_existing%'
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_save_theory_import_item'
    order by p.oid desc limit 1
  ), false),
  'save_theory_has_full_assert', coalesce((
    select pg_get_functiondef(p.oid) ilike '%theory_import_assert_bank_reuse_match%'
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_save_theory_import_item'
    order by p.oid desc limit 1
  ), false),
  'unsupported_paragraph_resolution', exists (
    select 1 from pg_proc where proname ilike '%unsupported%paragraph%' or proname ilike '%resolve_unsupported%'
  ),
  'archive_import_helpers', exists (
    select 1 from pg_proc where proname ilike '%archive%import%' or proname = 'admin_archive_import_batch'
  )
) as probe;
