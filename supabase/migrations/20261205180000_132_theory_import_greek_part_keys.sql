-- Align theory import part-key validation with the JS GREEK_KEY_MAP used by
-- theory-stage.ts (α→alpha, β→beta, γ→gamma, δ→delta). Stable keys must stay
-- ASCII for the stable_key check constraint; labels may remain Greek glyphs.

create or replace function public.theory_import_key_label(p_label text)
returns text
language sql
immutable
set search_path to ''
as $function$
  select case lower(nullif(trim(p_label), ''))
    when 'α' then 'alpha'
    when 'β' then 'beta'
    when 'γ' then 'gamma'
    when 'δ' then 'delta'
    else lower(nullif(trim(p_label), ''))
  end;
$function$;

revoke all on function public.theory_import_key_label(text) from public, anon, authenticated;
grant execute on function public.theory_import_key_label(text) to authenticated;

create or replace function public.theory_import_part_signature(
  p_parts jsonb,
  p_parent text default null,
  p_depth integer default 0
)
returns text[]
language plpgsql
immutable
set search_path to ''
as $function$
declare
  v_part jsonb;
  v_key text;
  v_label text;
  v_key_label text;
  v_order integer;
  v_out text[] := '{}';
  v_keys text[] := '{}';
  v_orders integer[] := '{}';
  v_child text[];
begin
  if p_parts is null or jsonb_typeof(p_parts) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_parts) <> 'array' then
    raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
  end if;
  if p_depth > 8 and jsonb_array_length(p_parts) > 0 then
    raise exception 'THEORY_TREE_TOO_DEEP' using errcode = '22023';
  end if;

  for v_part in select value from jsonb_array_elements(p_parts) loop
    v_key := nullif(trim(v_part ->> 'stableKey'), '');
    v_label := nullif(trim(v_part ->> 'label'), '');
    v_key_label := public.theory_import_key_label(v_label);
    v_order := nullif(v_part ->> 'order', '')::integer;
    if v_key is null or v_label is null or v_key_label is null or v_order is null or v_order < 1
       or nullif(trim(v_part ->> 'prompt'), '') is null
       or v_key !~ '^[a-z0-9][a-z0-9/_-]{0,79}$'
       or (p_parent is null and position('/' in v_key) > 0)
       or (p_parent is not null and v_key <> p_parent || '/' || v_key_label)
       or (p_parent is null and v_key <> v_key_label)
       or v_order = any (v_orders)
       or v_key = any (v_keys) then
      raise exception 'THEORY_INVALID_TREE' using errcode = '22023';
    end if;
    if v_part ? 'marks' and nullif(v_part ->> 'marks', '') is not null
       and (v_part ->> 'marks')::numeric <= 0 then
      raise exception 'THEORY_MARKS_INVALID' using errcode = '23514';
    end if;
    if v_part ? 'suggestion' then
      perform public.theory_import_validate_suggestion(v_part -> 'suggestion');
    end if;
    v_orders := v_orders || v_order;
    v_keys := v_keys || v_key;
    v_out := v_out || (
      v_key || '|' || v_key_label || '|' || coalesce(p_parent, '') || '|' || v_order::text || '|'
      || case when jsonb_typeof(v_part -> 'suggestion') = 'object' then 's' else '-' end
    );
    v_child := public.theory_import_part_signature(coalesce(v_part -> 'parts', '[]'::jsonb), v_key, p_depth + 1);
    v_out := v_out || v_child;
  end loop;

  return v_out;
end;
$function$;

comment on function public.theory_import_part_signature(jsonb, text, integer) is
  'Validates theory part trees. Greek labels map to ASCII key segments (alpha/beta/gamma/delta).';
