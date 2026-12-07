-- missing_answer_candidate is informational once a correct option is selected.
-- Answer confirmation remains a separate gate in admin_save_import_item /
-- admin_save_import_batch_item. Do not treat this code as a hard content block.

CREATE OR REPLACE FUNCTION public.import_batch_has_blocking_warnings(p_warnings jsonb, p_resolved jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where w ->> 'severity' = 'error'
      and coalesce(w ->> 'code', '') is distinct from 'missing_answer_candidate'
      and not coalesce(p_resolved, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
  );
$function$;
