insert into supabase_migrations.schema_migrations (version)
values ('20261031120000')
on conflict do nothing;

delete from public.theory_suggested_solutions
where question_id = 'a9f0f2b5-4e22-4301-883d-31234a5cac1a';

insert into public.theory_suggested_solutions (
  id, question_id, part_id, stable_key, extracted_content, working_content,
  provenance, approval_status, approved_at
) values (
  'b91519b6-2040-474f-b552-6691f61b91e4',
  'a9f0f2b5-4e22-4301-883d-31234a5cac1a',
  null,
  '',
  '{"blocks":[{"text":"Time Management"}]}'::jsonb,
  '{"blocks":[{"text":"Time Management"},{"text":"Education"}]}'::jsonb,
  'extracted_suggestion',
  'approved',
  now()
);

select public.theory_auto_resolve_reference('a9f0f2b5-4e22-4301-883d-31234a5cac1a') as resolved;
