select public.import_batch_has_blocking_warnings(
  '[{"code":"explanation_mismatch_suspected","severity":"warning"}]'::jsonb,
  '[]'::jsonb
) as mismatch_blocks;

select public.import_batch_has_blocking_warnings(
  '[{"code":"missing_explanation","severity":"warning"}]'::jsonb,
  '[]'::jsonb
) as missing_expl_blocks;

select public.import_batch_has_blocking_warnings(
  '[{"code":"explanation_mismatch_suspected","severity":"warning"}]'::jsonb,
  '["explanation_mismatch_suspected"]'::jsonb
) as resolved_ok;

select public.import_batch_has_blocking_warnings(
  '[{"code":"unsupported_content","severity":"error"}]'::jsonb,
  '[]'::jsonb
) as error_blocks;
