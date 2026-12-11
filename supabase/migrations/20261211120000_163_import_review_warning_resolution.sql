-- Resolve review-only import warnings against the current working copy while
-- retaining extraction warnings as immutable audit evidence.

create or replace function public.import_batch_has_blocking_warnings(
  p_warnings jsonb,
  p_resolved jsonb
)
returns boolean
language sql
immutable
as $$
  select exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where coalesce(w ->> 'code', '') not in ('missing_answer_candidate', 'missing_explanation', 'manual_numbering')
    and (
      w ->> 'severity' = 'error'
      or w ->> 'code' = 'theory_prompt_in_option'
      or (w ->> 'severity' = 'warning' and coalesce(w ->> 'code', '') like 'explanation_%')
    )
      and not coalesce(p_resolved, '[]'::jsonb) @> jsonb_build_array(w ->> 'code')
      and not (
        w ->> 'code' = 'unsupported_content'
        and cardinality(public.import_unsupported_paragraph_keys(w)) > 0
        and public.import_unsupported_paragraph_keys(w)
          <@ array(select jsonb_array_elements_text(coalesce(p_resolved, '[]'::jsonb)))
      )
  );
$$;

create or replace function public.admin_resolve_theory_scope_review(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_resolution text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_resolved jsonb;
  v_updated timestamptz;
begin
  if p_item_id is null or p_expected_updated_at is null
     or p_resolution is null or p_resolution not in ('corrected', 'confirmed') then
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
  if v_item.review_state in ('saved', 'excluded') then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if exists (select 1 from public.import_batches where id = v_item.batch_id and status = 'abandoned') then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) warning
    where warning ->> 'code' = 'prompt_answer_scope_mismatch'
  ) then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  -- A review override never bypasses structural validation or missing content.
  perform public.theory_import_validate_tree(v_item.working);
  if not exists (
    select 1
    from public.theory_import_nodes(v_item.working) node
    where nullif(btrim(node.suggestion #>> '{blocks,0,text}'), '') is not null
  ) then
    raise exception 'THEORY_SCOPE_UNRESOLVED' using errcode = '23514';
  end if;
  if p_resolution = 'corrected' then
    if public.theory_import_scope_mismatch(v_item.working) then
      raise exception 'THEORY_SCOPE_STILL_PRESENT' using errcode = '23514';
    end if;
  end if;

  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  if not v_resolved @> jsonb_build_array('prompt_answer_scope_mismatch'::text) then
    v_resolved := v_resolved || jsonb_build_array('prompt_answer_scope_mismatch'::text);
  end if;

  perform public.theory_import_open_write();
  update public.import_batch_items
  set resolved_warnings = v_resolved,
      review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', v_uid,
        'kind', case when p_resolution = 'confirmed' then 'scope_confirmed' else 'scope_corrected' end
      )),
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    case when p_resolution = 'confirmed' then 'theory_import_scope_confirmed' else 'theory_import_scope_corrected' end,
    'import_batch_items', p_item_id,
    jsonb_build_object('preservedExtraction', true, 'resolution', p_resolution)
  );

  return jsonb_build_object('updatedAt', v_updated, 'resolvedWarnings', v_resolved);
end;
$$;

comment on function public.admin_resolve_theory_scope_review(uuid, timestamptz, text) is
  'Resolves a theory scope warning by a corrected working copy or an audited staff confirmation; structural validation remains mandatory.';

revoke all on function public.admin_resolve_theory_scope_review(uuid, timestamptz, text) from public, anon;
grant execute on function public.admin_resolve_theory_scope_review(uuid, timestamptz, text) to authenticated;

-- The save implementation already checks permission, the current resolution,
-- approval, tree validity and paper membership. Keep that single save path.
create or replace function public.admin_commit_theory_import_item(
  p_item_id uuid,
  p_expected_updated_at timestamptz
)
returns uuid
language sql security definer set search_path = '' set lock_timeout = '5s'
as $$
  select public.admin_save_theory_import_item($1, $2);
$$;

-- Retain the existing review RPC's locks, permissions and audit trail.
do $guard$
declare
  definition text := pg_get_functiondef('public.admin_update_import_batch_item(uuid,timestamptz,jsonb,text,text,uuid,boolean,text,text,text[])'::regprocedure);
  predicate text := 'where w ->> ''code'' = v_code';
begin
  if length(definition) - length(replace(definition, predicate, '')) <> length(predicate) then
    raise exception 'Expected one acknowledgement predicate';
  end if;
  execute replace(definition, predicate, predicate || $filter$
      and (
        v_code in ('theory_prompt_in_option', 'missing_answer_candidate',
                   'answer_conflict', 'multiple_answer_candidates', 'ambiguous_answer_restatement')
        or (left(v_code, 12) = 'explanation_' and w ->> 'severity' = 'warning')
        or v_code = any(public.import_working_option_structure_resolutions(p_working, v_item.warnings))
      )
      and v_item.item_kind = 'objective'
$filter$);
end;
$guard$;

do $guard$
declare
  definition text := pg_get_functiondef('public.admin_resolve_import_item_warning(uuid,timestamptz,text,text)'::regprocedure);
  predicate text := 'where w ->> ''code'' = v_code and w ->> ''severity'' in (''error'', ''warning'')';
begin
  if length(definition) - length(replace(definition, predicate, '')) <> length(predicate) then
    raise exception 'Expected one warning resolution predicate';
  end if;
  execute replace(definition, predicate, predicate || $filter$
    and v_item.item_kind = 'objective'
    and (
      v_code in ('theory_prompt_in_option', 'missing_answer_candidate',
                 'answer_conflict', 'multiple_answer_candidates', 'ambiguous_answer_restatement')
      or (left(v_code, 12) = 'explanation_' and w ->> 'severity' = 'warning')
      or v_code = any(public.import_working_option_structure_resolutions(v_item.working, v_item.warnings))
    )
$filter$);
end;
$guard$;

create function public.import_invalidate_changed_warning_resolutions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.item_kind = 'theory' and
     (public.theory_import_strip_control(old.working) - 'totalMarks' - 'assets')
       is distinct from (public.theory_import_strip_control(new.working) - 'totalMarks' - 'assets') then
    new.resolved_warnings := new.resolved_warnings - 'prompt_answer_scope_mismatch';
  elsif new.item_kind = 'objective' and public.import_working_answer_content_changed(old.working, new.working)
      and old.resolved_warnings @> '["theory_prompt_in_option"]'::jsonb then
    new.resolved_warnings := new.resolved_warnings - 'theory_prompt_in_option';
  end if;
  return new;
end;
$$;
revoke all on function public.import_invalidate_changed_warning_resolutions() from public, anon, authenticated;

create trigger import_invalidate_changed_warning_resolutions
before update of working on public.import_batch_items
for each row execute function public.import_invalidate_changed_warning_resolutions();


