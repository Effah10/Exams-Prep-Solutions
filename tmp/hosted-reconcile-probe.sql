-- READ-ONLY probe: which import/reparse objects exist on hosted
select version from supabase_migrations.schema_migrations
where version >= '20261013' order by version;

select p.proname,
       pg_get_function_identity_arguments(p.oid) as args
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
    'admin_reset_import_batch_items'
  )
order by 1, 2;

-- Marker columns/objects from 096–099 era
select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'import_batches'
  and column_name in ('document_role', 'answer_key', 'answer_match_summary', 'source_kind', 'group_id')
order by 1;

select to_regclass('public.import_batch_sections') as import_batch_sections;
select to_regprocedure('public.admin_apply_import_reparse(uuid,jsonb,text)') as apply_reparse;
select to_regprocedure('public.admin_bulk_confirm_import_answers(uuid,uuid[])') as bulk_confirm_selected;
select to_regprocedure('public.import_option_labels_unique(jsonb)') as option_labels_unique;
select to_regprocedure('public.admin_patch_import_item_working(uuid,jsonb,boolean)') as patch_101;
select to_regprocedure('public.admin_patch_import_item_working(uuid,jsonb,timestamptz,boolean)') as patch_102;
select to_regprocedure('public.admin_restage_mixed_import_batch(uuid,text,jsonb,jsonb,jsonb,jsonb)') as restage_102;
