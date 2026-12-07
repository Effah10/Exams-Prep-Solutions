-- Align publish gate with review panel: flag answer-shaped sibling groups even when
-- the stored parent prompt omitted the capped “N ways/reasons” wording (truncated
-- marking-scheme headers). Staff must collapse into the guide or Keep as separate.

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

    select count(*)::integer,
           count(*) filter (
             where coalesce(c.prompt, '') !~* '\?$'
               and coalesce(c.prompt, '') !~* '^\s*(what|which|who|where|when|why|how|state|explain|describe|define|list|name|give|write|calculate|determine|derive|draw|sketch|compare|contrast|distinguish|differentiate|justify|highlight|discuss|outline|mention|identify|show|prove|find|evaluate|suggest)\M'
               and length(trim(coalesce(c.prompt, ''))) between 12 and 220
           )::integer
      into v_child_count, v_answer_like
    from public.theory_question_parts c
    where c.question_id = p_question_id
      and c.stable_key like v_parent.stable_key || '/%'
      and c.stable_key !~ (replace(v_parent.stable_key, '/', '\/') || '\/[^/]+\/');

    -- Capped parent (or capped wording recovered from the guide) with ≥2 answer-like children,
    -- or every direct child is answer-like under a non-empty parent (truncated header case).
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
  'True when theory children look like answer lists (under a capped ways/reasons parent or as an all-plain-answer sibling group) and staff has not confirmed Keep as separate.';
