select public.theory_auto_suggestion_plain_text(
  '{"blocks":[{"text":"Time Management"},{"text":"Education"}]}'::jsonb
) as root_blocks;

select public.theory_auto_suggestion_plain_text(
  '{"suggestion":{"blocks":[{"text":"Nested"}]}}'::jsonb
) as nested;
