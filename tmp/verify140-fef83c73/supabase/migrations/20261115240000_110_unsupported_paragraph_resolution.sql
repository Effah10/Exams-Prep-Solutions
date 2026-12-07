-- Allow unsupported_content warnings to be resolved per paragraph
-- (e.g. unsupported_content:435) without clearing every sibling warning.
-- Bare unsupported_content still clears all instances of that code.
-- Warnings may carry paragraphs[] or only mention "paragraph N" in the message.

CREATE OR REPLACE FUNCTION public.import_unsupported_paragraph_keys(p_warning jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $function$
  select coalesce(array_agg(distinct key order by key), '{}'::text[])
  from (
    select 'unsupported_content:' || trim(both '"' from para::text) as key
    from jsonb_array_elements(
      case
        when jsonb_typeof(p_warning -> 'paragraphs') = 'array' then p_warning -> 'paragraphs'
        else '[]'::jsonb
      end
    ) para
    where trim(both '"' from para::text) ~ '^[0-9]+$'
    union all
    select 'unsupported_content:' || m[1]
    from regexp_matches(coalesce(p_warning ->> 'message', ''), 'paragraph\s+([0-9]+)', 'gi') as m
  ) keys
  where key is not null;
$function$;

CREATE OR REPLACE FUNCTION public.import_batch_has_blocking_warnings(p_warnings jsonb, p_resolved jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where coalesce(w ->> 'code', '') is distinct from 'missing_answer_candidate'
      and not coalesce(p_resolved, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
      and not (
        coalesce(w ->> 'code', '') = 'unsupported_content'
        and cardinality(public.import_unsupported_paragraph_keys(w)) > 0
        and public.import_unsupported_paragraph_keys(w)
          <@ array(select jsonb_array_elements_text(coalesce(p_resolved, '[]'::jsonb)))
      )
      and (
        w ->> 'severity' = 'error'
        or (
          w ->> 'severity' = 'warning'
          and coalesce(w ->> 'code', '') like 'explanation_%'
          and coalesce(w ->> 'code', '') is distinct from 'missing_explanation'
        )
      )
  );
$function$;

COMMENT ON FUNCTION public.import_batch_has_blocking_warnings(jsonb, jsonb) IS
  'True when unresolved error warnings remain, or unresolved explanation mismatch/displacement warnings remain. unsupported_content may be cleared per paragraph via unsupported_content:<n>. missing_answer_candidate and missing_explanation do not block.';

-- Keep staff-attached figures when a theory prompt/tree correction is saved.
CREATE OR REPLACE FUNCTION public.admin_correct_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_working jsonb
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_kept jsonb;
  v_rubric jsonb;
  v_rubric_approval jsonb;
  v_assets jsonb;
  v_updated timestamptz;
  v_state text;
begin
  if p_item_id is null or p_expected_updated_at is null or jsonb_typeof(p_working) <> 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_item.item_kind is distinct from 'theory' then
    raise exception 'THEORY_ITEM_REQUIRED' using errcode = '23514';
  end if;
  perform public.theory_import_require_owner(v_item.batch_id);
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_item.review_state = 'excluded' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  perform public.theory_import_validate_tree(p_working);
  if (select array(select unnest(public.theory_import_part_signature(coalesce(v_item.extracted -> 'parts', '[]'::jsonb), null)) order by 1))
     is distinct from (select array(select unnest(public.theory_import_part_signature(coalesce(p_working -> 'parts', '[]'::jsonb), null)) order by 1)) then
    raise exception 'THEORY_PART_IDENTITY_CHANGED' using errcode = '23514';
  end if;

  v_working := public.theory_import_strip_control(p_working);
  v_kept := public.theory_import_retain_approvals(v_item.working, v_working);
  v_rubric := coalesce(v_item.working -> 'rubric', '[]'::jsonb);
  v_rubric_approval := v_item.working -> 'rubricApproval';
  v_assets := v_item.working -> 'assets';
  v_working := jsonb_set(
    jsonb_set(v_working, '{approvals}', v_kept, true),
    '{rubric}',
    v_rubric,
    true
  );
  if jsonb_typeof(v_rubric_approval) = 'object'
     and v_rubric_approval ->> 'revision' = public.theory_import_rubric_revision(v_working, v_rubric) then
    v_working := jsonb_set(v_working, '{rubricApproval}', v_rubric_approval, true);
  end if;
  if jsonb_typeof(v_assets) = 'array' then
    v_working := jsonb_set(v_working, '{assets}', v_assets, true);
  end if;
  v_state := case
    when v_item.saved_question_id is null and v_item.review_state = 'approved' then 'pending'
    else v_item.review_state
  end;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set working = v_working,
      review_state = v_state,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid, 'kind', 'correction'
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'theory_import_correct', 'import_batch_items', p_item_id, jsonb_build_object('reviewState', v_state));
  return v_updated;
end;
$function$;

-- Attach a staff replacement figure for one unsupported paragraph on an import item.
CREATE OR REPLACE FUNCTION public.admin_attach_import_unsupported_replacement(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer,
  p_asset jsonb,
  p_inject_prompt boolean default true
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text;
  v_working jsonb;
  v_assets jsonb;
  v_marker text;
  v_prompt text;
  v_updated timestamptz;
  v_found boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0
     or jsonb_typeof(p_asset) <> 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_asset ->> 'storagePath', '')), '') is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = 'unsupported_content'
      and w ->> 'severity' = 'error'
      and (
        (jsonb_typeof(w -> 'paragraphs') = 'array' and w -> 'paragraphs' @> to_jsonb(p_paragraph))
        or (w ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
      )
  ) into v_found;
  if not v_found then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  v_code := 'unsupported_content:' || p_paragraph::text;
  v_working := coalesce(v_item.working, '{}'::jsonb);
  v_assets := coalesce(v_working -> 'assets', '[]'::jsonb);
  if jsonb_typeof(v_assets) <> 'array' then
    v_assets := '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_assets
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) is distinct from p_paragraph;
  v_assets := v_assets || jsonb_build_array(p_asset || jsonb_build_object(
    'paragraph', p_paragraph,
    'staffReplacement', true,
    'recovered', coalesce((p_asset ->> 'recovered')::boolean, false)
  ));
  v_working := jsonb_set(v_working, '{assets}', v_assets, true);

  if p_inject_prompt and v_item.item_kind = 'theory' then
    v_marker := '![' || coalesce(nullif(trim(p_asset ->> 'alt'), ''), 'Figure') || '](eps-asset:' || (p_asset ->> 'storagePath') || ')';
    v_prompt := coalesce(v_working ->> 'prompt', '');
    if position(v_marker in v_prompt) = 0 then
      v_prompt := nullif(trim(v_prompt), '');
      v_working := jsonb_set(
        v_working,
        '{prompt}',
        to_jsonb(case when v_prompt is null then v_marker else v_prompt || E'\n\n' || v_marker end),
        true
      );
    end if;
  end if;

  if v_item.item_kind = 'theory' then
    perform public.theory_import_open_write();
  else
    perform set_config('eps.import_item_internal', '1', true);
  end if;
  update public.import_batch_items
  set
    working = v_working,
    resolved_warnings = case
      when coalesce(resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then coalesce(resolved_warnings, '[]'::jsonb)
      else coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code)
    end,
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'unsupported_replaced',
      'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_unsupported_replaced',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('paragraph', p_paragraph, 'storagePath', p_asset ->> 'storagePath')
  );

  return v_updated;
end;
$function$;

REVOKE ALL ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean) TO authenticated;

-- Clear one unsupported paragraph when it is blank drawing space (no figure required).
CREATE OR REPLACE FUNCTION public.admin_resolve_import_unsupported_blank(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text;
  v_updated timestamptz;
  v_found boolean := false;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and b.created_by = v_uid
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  select exists (
    select 1
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) w
    where w ->> 'code' = 'unsupported_content'
      and w ->> 'severity' = 'error'
      and (
        (jsonb_typeof(w -> 'paragraphs') = 'array' and w -> 'paragraphs' @> to_jsonb(p_paragraph))
        or (w ->> 'message') ~* ('paragraph\s+' || p_paragraph::text || '([^0-9]|$)')
      )
  ) into v_found;
  if not v_found then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  v_code := 'unsupported_content:' || p_paragraph::text;

  if v_item.item_kind = 'theory' then
    perform public.theory_import_open_write();
  else
    perform set_config('eps.import_item_internal', '1', true);
  end if;
  update public.import_batch_items
  set
    resolved_warnings = case
      when coalesce(resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then coalesce(resolved_warnings, '[]'::jsonb)
      else coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code)
    end,
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'unsupported_blank',
      'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_unsupported_blank',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('paragraph', p_paragraph)
  );

  return v_updated;
end;
$function$;

REVOKE ALL ON FUNCTION public.admin_resolve_import_unsupported_blank(uuid, timestamptz, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_import_unsupported_blank(uuid, timestamptz, integer) TO authenticated;
