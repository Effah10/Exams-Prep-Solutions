-- Tighten admin_attach_import_unsupported_replacement:
-- 1) Validate the storage object before resolving the warning.
-- 2) Replace prior prompt markers for the same paragraph when attaching a new figure.
-- MIME comes from storage.objects metadata (not caller trust). Conflicting caller mime is rejected.
-- Depends on migration 110 (already applied locally; not yet on hosted).

DROP FUNCTION IF EXISTS public.import_validate_unsupported_replacement_asset(uuid, uuid, jsonb);

CREATE OR REPLACE FUNCTION public.import_validate_unsupported_replacement_asset(
  p_batch_id uuid,
  p_item_id uuid,
  p_asset jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  v_path text;
  v_stored_mime text;
  v_caller_mime text;
  v_prefix text;
  v_object record;
begin
  if jsonb_typeof(p_asset) <> 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  v_path := nullif(trim(coalesce(p_asset ->> 'storagePath', '')), '');
  if v_path is null or position('..' in v_path) > 0 or position('\' in v_path) > 0 then
    raise exception 'IMPORT_ASSET_INVALID' using errcode = '22023';
  end if;

  v_prefix := p_batch_id::text || '/assets/' || p_item_id::text || '/';
  if left(v_path, length(v_prefix)) is distinct from v_prefix then
    raise exception 'IMPORT_ASSET_UNAUTHORIZED' using errcode = '42501';
  end if;

  select o.name, o.metadata
    into v_object
  from storage.objects o
  where o.bucket_id = 'question-imports'
    and o.name = v_path
  limit 1;

  if not found then
    raise exception 'IMPORT_ASSET_MISSING' using errcode = 'P0002';
  end if;

  -- Storage metadata is authoritative; caller mime must match when provided.
  v_stored_mime := lower(nullif(trim(coalesce(
    v_object.metadata ->> 'mimetype',
    v_object.metadata ->> 'contentType',
    ''
  )), ''));
  if v_stored_mime = 'image/jpg' then
    v_stored_mime := 'image/jpeg';
  end if;

  if v_stored_mime is null
     or v_stored_mime not in ('image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/webp') then
    raise exception 'IMPORT_ASSET_MIME' using errcode = '22023';
  end if;

  v_caller_mime := lower(nullif(trim(coalesce(p_asset ->> 'mime', '')), ''));
  if v_caller_mime = 'image/jpg' then
    v_caller_mime := 'image/jpeg';
  end if;
  if v_caller_mime is not null and v_caller_mime is distinct from v_stored_mime then
    raise exception 'IMPORT_ASSET_MIME' using errcode = '22023';
  end if;

  if v_path !~* '\.(png|jpe?g|gif|bmp|webp)$' then
    raise exception 'IMPORT_ASSET_MIME' using errcode = '22023';
  end if;

  return v_stored_mime;
end;
$function$;

REVOKE ALL ON FUNCTION public.import_validate_unsupported_replacement_asset(uuid, uuid, jsonb) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.import_replace_eps_asset_markers(
  p_text text,
  p_remove_paths text[],
  p_new_marker text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
declare
  v_lines text[];
  v_line text;
  v_kept text[] := '{}'::text[];
  v_path text;
  v_line_path text;
  v_drop boolean;
  v_out text;
begin
  if p_text is null then
    return case when nullif(trim(coalesce(p_new_marker, '')), '') is null then null else p_new_marker end;
  end if;

  v_lines := string_to_array(replace(p_text, E'\r\n', E'\n'), E'\n');
  foreach v_line in array v_lines loop
    v_drop := false;
    if v_line ~ '^!\[[^\]]*\]\(eps-asset:[^)]+\)$' then
      v_line_path := substring(v_line from '\(eps-asset:([^)]+)\)$');
      foreach v_path in array coalesce(p_remove_paths, '{}'::text[]) loop
        -- Exact path only so a similar prefix (e.g. fig.png vs fig.png2) is left alone.
        if v_line_path is not null and v_line_path = v_path then
          v_drop := true;
          exit;
        end if;
      end loop;
    end if;
    if not v_drop then
      v_kept := array_append(v_kept, v_line);
    end if;
  end loop;

  v_out := trim(both E'\n' from array_to_string(v_kept, E'\n'));
  if nullif(trim(coalesce(p_new_marker, '')), '') is null then
    return nullif(v_out, '');
  end if;
  if position(p_new_marker in coalesce(v_out, '')) > 0 then
    return v_out;
  end if;
  if nullif(v_out, '') is null then
    return p_new_marker;
  end if;
  return v_out || E'\n\n' || p_new_marker;
end;
$function$;

REVOKE ALL ON FUNCTION public.import_replace_eps_asset_markers(text, text[], text) FROM public, anon, authenticated;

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
  v_prior_paths text[] := '{}'::text[];
  v_marker text;
  v_prompt text;
  v_question text;
  v_updated timestamptz;
  v_found boolean := false;
  v_storage_path text;
  v_mime text;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0
     or jsonb_typeof(p_asset) <> 'object' then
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

  -- Validate before any warning resolution or working mutation; keep storage MIME.
  v_mime := public.import_validate_unsupported_replacement_asset(v_item.batch_id, v_item.id, p_asset);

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

  select coalesce(array_agg(elem ->> 'storagePath'), '{}'::text[])
    into v_prior_paths
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) = p_paragraph
    and nullif(trim(coalesce(elem ->> 'storagePath', '')), '') is not null;

  select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into v_assets
  from jsonb_array_elements(v_assets) elem
  where coalesce((elem ->> 'paragraph')::integer, -1) is distinct from p_paragraph;

  v_storage_path := trim(p_asset ->> 'storagePath');
  v_assets := v_assets || jsonb_build_array(p_asset || jsonb_build_object(
    'paragraph', p_paragraph,
    'staffReplacement', true,
    'recovered', coalesce((p_asset ->> 'recovered')::boolean, false),
    'storagePath', v_storage_path,
    'mime', v_mime
  ));
  v_working := jsonb_set(v_working, '{assets}', v_assets, true);

  v_marker := '![' || coalesce(nullif(trim(p_asset ->> 'alt'), ''), 'Figure') || '](eps-asset:' || v_storage_path || ')';

  if p_inject_prompt and v_item.item_kind = 'theory' then
    v_prompt := public.import_replace_eps_asset_markers(
      v_working ->> 'prompt',
      v_prior_paths,
      v_marker
    );
    v_working := jsonb_set(v_working, '{prompt}', to_jsonb(coalesce(v_prompt, '')), true);
  elsif p_inject_prompt and v_item.item_kind is distinct from 'theory' then
    v_question := public.import_replace_eps_asset_markers(
      v_working ->> 'questionText',
      v_prior_paths,
      v_marker
    );
    v_working := jsonb_set(v_working, '{questionText}', to_jsonb(coalesce(v_question, '')), true);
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
    jsonb_build_object('paragraph', p_paragraph, 'storagePath', v_storage_path, 'mime', v_mime)
  );

  return v_updated;
end;
$function$;

COMMENT ON FUNCTION public.admin_attach_import_unsupported_replacement(uuid, timestamptz, integer, jsonb, boolean) IS
  'Attach a validated import-bucket figure for one unsupported paragraph; replaces prior asset and matching prompt marker for that paragraph only.';
