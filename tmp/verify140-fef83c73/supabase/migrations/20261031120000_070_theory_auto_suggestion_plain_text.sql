-- 070: Accept imported suggestion trees that store blocks at the root.
-- Import working_content historically uses { "blocks": [...] }.
-- Migration 069's extractor only read { "suggestion": { "blocks": [...] } },
-- so approved imported answers resolved as missing_reference_answer.
-- Does not change stored suggestion rows, marks, or auto-marking jobs.

create or replace function public.theory_auto_suggestion_plain_text(p_tree jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts text[] := '{}';
  v_block jsonb;
  v_child jsonb;
  v_text text;
  v_blocks jsonb;
begin
  if jsonb_typeof(p_tree) is distinct from 'object' then
    return null;
  end if;

  -- Preferred nested shape used by correction trees.
  if jsonb_typeof(p_tree -> 'suggestion' -> 'blocks') = 'array' then
    v_blocks := p_tree -> 'suggestion' -> 'blocks';
  -- Imported theory suggestions store blocks on the root object.
  elsif jsonb_typeof(p_tree -> 'blocks') = 'array' then
    v_blocks := p_tree -> 'blocks';
  else
    v_blocks := null;
  end if;

  if v_blocks is not null then
    for v_block in select value from jsonb_array_elements(v_blocks) loop
      v_text := nullif(btrim(v_block ->> 'text'), '');
      if v_text is not null then
        v_parts := v_parts || v_text;
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_tree -> 'parts') = 'array' then
    for v_child in select value from jsonb_array_elements(p_tree -> 'parts') loop
      v_text := public.theory_auto_suggestion_plain_text(v_child);
      if v_text is not null and btrim(v_text) <> '' then
        v_parts := v_parts || v_text;
      end if;
    end loop;
  end if;

  if coalesce(array_length(v_parts, 1), 0) = 0 then
    return null;
  end if;
  return array_to_string(v_parts, E'\n\n');
end;
$$;

revoke all on function public.theory_auto_suggestion_plain_text(jsonb) from public, anon, authenticated;
comment on function public.theory_auto_suggestion_plain_text(jsonb) is
  'Plain text from a theory suggestion tree. Accepts root blocks (import) and suggestion.blocks (correction tree).';
