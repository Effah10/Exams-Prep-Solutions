insert into supabase_migrations.schema_migrations (version) values ('20261115240000') on conflict do nothing;

select public.import_batch_has_blocking_warnings(
  '[{"code":"unsupported_content","severity":"error","message":"Paragraph 490 contains unsupported content."}]'::jsonb,
  '["unsupported_content:490"]'::jsonb
) as cleared;

select public.import_batch_has_blocking_warnings(
  '[{"code":"unsupported_content","severity":"error","message":"Paragraph 435 contains unsupported content."},{"code":"unsupported_content","severity":"error","message":"Paragraph 490 contains unsupported content."}]'::jsonb,
  '["unsupported_content:490"]'::jsonb
) as sibling_still_blocks;
