select jsonb_build_object(
  'has_import_group_id',
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'import_batches' and column_name = 'import_group_id'
  ),
  'current_database', current_database(),
  'server_addr', inet_server_addr()::text
) as probe;
