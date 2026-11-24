import pg from "pg";

const client = new pg.Client({
  connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});
await client.connect();
const local = await client.query(
  `select version from supabase_migrations.schema_migrations
   where version like '20261113%' or version like '20261114%'
   order by version`,
);
console.log("LOCAL_MIGRATIONS", local.rows.map((r) => r.version));
const funcs = await client.query(
  `select p.proname, pg_get_function_identity_arguments(p.oid) as args
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in (
       'admin_patch_import_item_working',
       'import_option_labels_unique',
       'import_selected_option_unambiguous',
       'admin_bulk_confirm_import_answers',
       'admin_save_import_item'
     )
   order by 1, 2`,
);
console.log("FUNCS", funcs.rows);
await client.end();
