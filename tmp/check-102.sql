select proname, pg_get_function_identity_arguments(oid) as args
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in (
    'admin_patch_import_item_working',
    'admin_restage_mixed_import_batch',
    'import_working_payload_valid',
    'import_working_answer_content_changed',
    'import_mixed_recovery_fingerprint'
  )
order by 1, 2;

select
  public.import_option_labels_unique(null::jsonb) as sql_null,
  public.import_option_labels_unique('null'::jsonb) as json_null,
  public.import_option_labels_unique('{"label":"A"}'::jsonb) as non_array,
  public.import_option_labels_unique('[{"label":"A","text":"1"},{"label":"a","text":"2"}]'::jsonb) as dup,
  public.import_selected_option_unambiguous('{"x":1}'::jsonb, 'A') as non_array_selected;
