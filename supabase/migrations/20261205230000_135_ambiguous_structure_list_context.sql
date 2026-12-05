-- Align publish gate with TypeScript structure detection:
-- require a list-context parent (capped ways/reasons, or How/Describe/… opener),
-- and do not treat Q7-style term labels ending in ";" / "." as answer-shaped children.

create or replace function public.theory_question_has_ambiguous_answer_shaped_parts(p_question_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_model text;
  v_parent record;
  v_child_count integer;
  v_answer_like integer;
  v_parent_prompt text;
  v_keep_sentinel text;
  v_capped boolean;
  v_list_context boolean;
begin
  select coalesce(q.model_answer, '') into v_model
  from public.questions q
  where q.id = p_question_id;
  if not found then
    return false;
  end if;

  for v_parent in
    select p.id,
           p.stable_key,
           coalesce(nullif(trim(p.prompt), ''), '') as prompt
    from public.theory_question_parts p
    where p.question_id = p_question_id
      and exists (
        select 1
        from public.theory_question_parts c
        where c.question_id = p_question_id
          and c.stable_key like p.stable_key || '/%'
          and c.stable_key !~ (replace(p.stable_key, '/', '\/') || '\/[^/]+\/')
      )
  loop
    v_parent_prompt := v_parent.prompt;
    v_keep_sentinel := '[[eps:structure:keep:' || lower(replace(v_parent.stable_key, '/', '.')) || ']]';
    if position(v_keep_sentinel in v_model) > 0 then
      continue;
    end if;

    v_capped := v_parent_prompt ~* '\m((any[[:space:]]+)?(one|two|three|four|five|six|seven|eight|[0-9]+)[[:space:]]+(distinct[[:space:]]+)?(justified[[:space:]]+)?(reasons?|ways?|factors?|points?|functions?|uses?|effects?|causes?|advantages?|disadvantages?|benefits?|characteristics?|features?|methods?|measures?|problems?|solutions?|examples?))\M'
      or v_model ~* '\m((any[[:space:]]+)?(one|two|three|four|five|six|seven|eight|[0-9]+)[[:space:]]+(distinct[[:space:]]+)?(justified[[:space:]]+)?(reasons?|ways?|factors?|points?|functions?|uses?|effects?|causes?|advantages?|disadvantages?|benefits?|characteristics?|features?|methods?|measures?|problems?|solutions?|examples?))\M';

    v_list_context := v_capped
      or v_parent_prompt ~* '^(how|describe|explain|justify|outline|discuss|highlight|list|give|name|state)\y';

    if not v_list_context then
      continue;
    end if;

    select count(*)::integer,
           count(*) filter (
             where coalesce(c.prompt, '') !~* '\?$'
               and coalesce(c.prompt, '') !~* '[;.]$'
               and coalesce(c.prompt, '') !~* '^\s*(what|which|who|where|when|why|how|state|explain|describe|define|list|name|give|write|calculate|determine|derive|draw|sketch|compare|contrast|distinguish|differentiate|justify|highlight|discuss|outline|mention|identify|show|prove|find|evaluate|suggest)\M'
               and length(trim(coalesce(c.prompt, ''))) between 12 and 220
           )::integer
      into v_child_count, v_answer_like
    from public.theory_question_parts c
    where c.question_id = p_question_id
      and c.stable_key like v_parent.stable_key || '/%'
      and c.stable_key !~ (replace(v_parent.stable_key, '/', '\/') || '\/[^/]+\/');

    -- List-context parent with ≥2 answer-like children, or every direct child is
    -- answer-like under a truncated How/Describe… header.
    if v_child_count >= 2 and v_answer_like >= 2 and (v_capped or v_answer_like = v_child_count) then
      return true;
    end if;
  end loop;

  return false;
end;
$function$;

revoke all on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) from public, anon;
grant execute on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) to authenticated;

comment on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) is
  'True when theory children look like answer lists under a list-context parent (capped ways/reasons or How/Describe…) and staff has not confirmed Keep as separate. Term-label siblings (ending ;/.) are excluded.';
