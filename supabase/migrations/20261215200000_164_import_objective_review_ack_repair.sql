-- Corrective migration after 163_import_review_warning_resolution.
--
-- Production may already have migration 163 applied (theory scope review RPC +
-- invalidate trigger + a strict item_kind = 'objective' acknowledgement filter).
-- That filter silently skips legacy objective rows whose item_kind is still null,
-- so Confirm and save holds the item instead of banking it.
--
-- This migration adds an explicit acknowledgement RPC and replaces the affected
-- functions with maintainable definitions. It does not rewrite prior migrations.

create or replace function public.import_objective_review_code_resolvable(
  p_item_kind text,
  p_warnings jsonb,
  p_working jsonb,
  p_code text
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_code text := nullif(trim(p_code), '');
  v_auto text[];
begin
  if v_code is null then
    return false;
  end if;
  -- Legacy objective rows may still have a null item_kind.
  if p_item_kind is not null and p_item_kind is distinct from 'objective' then
    return false;
  end if;
  if not exists (
    select 1
    from jsonb_array_elements(coalesce(p_warnings, '[]'::jsonb)) w
    where w ->> 'code' = v_code
      and w ->> 'severity' in ('error', 'warning')
  ) then
    return false;
  end if;
  if v_code in (
    'theory_prompt_in_option',
    'missing_answer_candidate',
    'answer_conflict',
    'multiple_answer_candidates',
    'ambiguous_answer_restatement'
  ) then
    return true;
  end if;
  if left(v_code, 12) = 'explanation_' and v_code is distinct from 'missing_explanation' then
    return true;
  end if;
  v_auto := coalesce(
    public.import_working_option_structure_resolutions(p_working, p_warnings),
    '{}'::text[]
  );
  return v_code = any (v_auto);
end;
$$;

comment on function public.import_objective_review_code_resolvable(text, jsonb, jsonb, text) is
  'True when an objective (or legacy null item_kind) review warning code may be acknowledged against the supplied working copy.';

revoke all on function public.import_objective_review_code_resolvable(text, jsonb, jsonb, text)
  from public, anon, authenticated;

create or replace function public.admin_acknowledge_objective_review_warnings(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_warning_codes text[]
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
  v_history jsonb;
  v_code text;
  v_added integer := 0;
  v_updated timestamptz;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then
    raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_item.item_kind is not null and v_item.item_kind is distinct from 'objective' then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and public.admin_can_view_import_batch(b.id)
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_item.review_state in ('saved', 'excluded') then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.import_batches
    where id = v_item.batch_id and status = 'abandoned'
  ) then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  v_history := coalesce(v_item.review_history, '[]'::jsonb);

  foreach v_code in array coalesce(p_warning_codes, '{}'::text[]) loop
    v_code := nullif(trim(v_code), '');
    if v_code is null then
      continue;
    end if;
    if not public.import_objective_review_code_resolvable(
      v_item.item_kind, v_item.warnings, v_item.working, v_code
    ) then
      raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
    end if;
    if not v_resolved @> jsonb_build_array(v_code) then
      v_resolved := v_resolved || jsonb_build_array(v_code);
      v_history := v_history || jsonb_build_array(jsonb_build_object(
        'at', now(),
        'by', v_uid,
        'kind', 'warning_resolved',
        'note', v_code
      ));
      v_added := v_added + 1;
    end if;
  end loop;

  if v_added = 0 then
    return jsonb_build_object(
      'updatedAt', v_item.updated_at,
      'resolvedWarnings', v_resolved,
      'added', 0
    );
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set resolved_warnings = v_resolved,
      review_history = v_history,
      updated_by = v_uid,
      updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_acknowledge_review_warnings',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('codes', coalesce(p_warning_codes, '{}'::text[]), 'added', v_added)
  );

  return jsonb_build_object(
    'updatedAt', v_updated,
    'resolvedWarnings', v_resolved,
    'added', v_added
  );
end;
$$;

comment on function public.admin_acknowledge_objective_review_warnings(uuid, timestamptz, text[]) is
  'Persists staff acknowledgement of objective review warnings such as theory_prompt_in_option before save.';

revoke all on function public.admin_acknowledge_objective_review_warnings(uuid, timestamptz, text[])
  from public, anon;
grant execute on function public.admin_acknowledge_objective_review_warnings(uuid, timestamptz, text[])
  to authenticated;

-- Single-warning resolution path used by the review UI; allow legacy null item_kind.
create or replace function public.admin_resolve_import_item_warning(
  p_item_id uuid,
  p_expected_updated_at timestamp with time zone,
  p_warning_code text,
  p_resolution_note text default null
)
returns timestamp with time zone
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text := nullif(trim(p_warning_code), '');
  v_updated_at timestamptz;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or v_code is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then
    raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and public.admin_can_view_import_batch(b.id)
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_item.review_state in ('saved', 'excluded') then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.import_batches
    where id = v_item.batch_id and status = 'abandoned'
  ) then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  if not public.import_objective_review_code_resolvable(
    v_item.item_kind, v_item.warnings, v_item.working, v_code
  ) then
    raise exception 'IMPORT_WARNING_NOT_RESOLVABLE' using errcode = '23514';
  end if;

  if coalesce(v_item.resolved_warnings, '[]'::jsonb) @> jsonb_build_array(v_code) then
    return v_item.updated_at;
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    resolved_warnings = coalesce(resolved_warnings, '[]'::jsonb) || jsonb_build_array(v_code),
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'warning_resolved',
      'note', coalesce(nullif(trim(p_resolution_note), ''), v_code)
    )),
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_resolve_warning',
    'import_batch_items',
    p_item_id,
    jsonb_build_object('warningCode', v_code, 'note', nullif(trim(p_resolution_note), ''))
  );

  return v_updated_at;
end;
$$;

revoke all on function public.admin_resolve_import_item_warning(uuid, timestamptz, text, text)
  from public, anon;
grant execute on function public.admin_resolve_import_item_warning(uuid, timestamptz, text, text)
  to authenticated;

-- Explicit update path: acknowledgements use the resolvable helper (null item_kind allowed).
create or replace function public.admin_update_import_batch_item(
  p_item_id uuid,
  p_expected_updated_at timestamp with time zone,
  p_working jsonb,
  p_review_state text,
  p_duplicate_decision text,
  p_linked_question_id uuid,
  p_answer_confirmed boolean,
  p_review_event text default null,
  p_event_ref text default null,
  p_acknowledge_warnings text[] default null
)
returns timestamp with time zone
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_history jsonb;
  v_resolved jsonb;
  v_code text;
  v_answer_confirmed boolean;
  v_next_state text := coalesce(nullif(trim(p_review_state), ''), 'pending');
  v_updated_at timestamptz;
  v_decision text := nullif(trim(p_duplicate_decision), '');
  v_event text := nullif(trim(p_review_event), '');
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_working is null then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_next_state not in ('pending', 'approved', 'excluded') then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_decision is not null and v_decision not in ('new', 'link_existing') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_event is not null and v_event not in (
    'correction', 'answer_confirmed', 'duplicate_decision', 'approved', 'excluded', 'restored'
  ) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item
  from public.import_batch_items
  where id = p_item_id
  for update;

  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;

  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and public.admin_can_view_import_batch(b.id)
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.import_batches
    where id = v_item.batch_id and status = 'abandoned'
  ) then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;

  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.review_state = 'excluded' and v_next_state not in ('excluded', 'pending') then
    raise exception 'IMPORT_REVIEW_TRANSITION_DENIED' using errcode = '23514';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  if v_decision = 'link_existing' then
    if p_linked_question_id is null then
      raise exception 'IMPORT_LINK_TARGET_REQUIRED' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from jsonb_array_elements(coalesce(v_item.duplicate_matches, '[]'::jsonb)) m
      where m ->> 'targetType' = 'bank_question'
        and m ->> 'questionId' = p_linked_question_id::text
    ) then
      raise exception 'IMPORT_LINK_TARGET_INVALID' using errcode = '23514';
    end if;
  end if;

  -- Explanation-only edits keep confirmation. Question, option or label edits clear it
  -- unless this call explicitly confirms the working copy being saved.
  v_answer_confirmed := coalesce(p_answer_confirmed, false);
  if public.import_answer_content_changed(v_item.working, p_working)
     and coalesce(v_event, '') not in ('answer_confirmed', 'approved')
  then
    v_answer_confirmed := false;
  end if;

  v_history := coalesce(v_item.review_history, '[]'::jsonb);
  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  if p_acknowledge_warnings is not null then
    foreach v_code in array p_acknowledge_warnings loop
      v_code := nullif(trim(v_code), '');
      if v_code is null then
        continue;
      end if;
      if public.import_objective_review_code_resolvable(
           v_item.item_kind,
           v_item.warnings,
           p_working,
           v_code
         )
         and not v_resolved @> jsonb_build_array(v_code) then
        v_resolved := v_resolved || jsonb_build_array(v_code);
        v_history := v_history || jsonb_build_array(jsonb_build_object(
          'at', now(),
          'by', v_uid,
          'kind', 'warning_resolved',
          'note', v_code
        ));
      end if;
    end loop;
  end if;

  if v_event is not null then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', v_event,
      'note', nullif(trim(p_event_ref), '')
    ));
  elsif p_working is distinct from v_item.working then
    v_history := v_history || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'correction'
    ));
  end if;

  perform set_config('eps.import_item_internal', '1', true);
  update public.import_batch_items
  set
    working = p_working,
    review_state = v_next_state,
    duplicate_decision = v_decision,
    linked_question_id = p_linked_question_id,
    answer_confirmed = v_answer_confirmed,
    answer_confirmed_by = case when v_answer_confirmed then v_uid else null end,
    answer_confirmed_at = case when v_answer_confirmed then coalesce(v_item.answer_confirmed_at, now()) else null end,
    resolved_warnings = v_resolved,
    review_history = v_history,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  return v_updated_at;
end;
$$;

revoke all on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text, text[]
) from public, anon;
grant execute on function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text, text[]
) to authenticated;

-- Invalidate theory_prompt acknowledgements when answer content changes, including legacy null item_kind.
create or replace function public.import_invalidate_changed_warning_resolutions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.item_kind = 'theory' and
     (public.theory_import_strip_control(old.working) - 'totalMarks' - 'assets')
       is distinct from (public.theory_import_strip_control(new.working) - 'totalMarks' - 'assets') then
    new.resolved_warnings := new.resolved_warnings - 'prompt_answer_scope_mismatch';
  elsif (new.item_kind = 'objective' or new.item_kind is null)
      and public.import_working_answer_content_changed(old.working, new.working)
      and old.resolved_warnings @> '["theory_prompt_in_option"]'::jsonb then
    new.resolved_warnings := new.resolved_warnings - 'theory_prompt_in_option';
  end if;
  return new;
end;
$$;

revoke all on function public.import_invalidate_changed_warning_resolutions()
  from public, anon, authenticated;

drop trigger if exists import_invalidate_changed_warning_resolutions on public.import_batch_items;
create trigger import_invalidate_changed_warning_resolutions
before update of working on public.import_batch_items
for each row execute function public.import_invalidate_changed_warning_resolutions();

-- Page-open duplicate refresh updates match metadata without bumping updated_at.
-- import_batch_items has no updated_at trigger, so omitting the column keeps the
-- review stamp valid. Rows are locked in id order before they are read, so a
-- concurrent reuse decision is visible to this refresh or is applied after it.
-- Saved rows stay unchanged. The bank probe uses only this batch's normalized
-- question texts, through the expression index, instead of signing every
-- objective question in the subject.
create index if not exists questions_subject_objective_norm_idx
  on public.questions (
    subject_id,
    (public.import_normalize_text(question_text))
  )
  where question_type = 'objective';

create or replace function public.admin_refresh_import_batch_duplicates(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_subject uuid;
  v_count integer := 0;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select p.subject_id
  into v_subject
  from public.import_batches b
  left join public.exam_papers p on p.id = b.exam_paper_id
  where b.id = p_batch_id and public.admin_can_view_import_batch(b.id);

  if not found then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if v_subject is null then
    return 0;
  end if;

  perform set_config('eps.import_item_internal', '1', true);

  with locked as (
    select i.id,
           i.working,
           i.duplicate_decision,
           i.linked_question_id,
           coalesce(i.duplicate_matches, '[]'::jsonb) as duplicate_matches,
           i.saved_question_id,
           i.review_state,
           public.import_normalize_text(i.working ->> 'questionText') as norm_text,
           public.import_option_signature(i.working -> 'options') as opt_sig
    from public.import_batch_items i
    where i.batch_id = p_batch_id
    order by i.id
    for update
  ),
  needles as (
    select distinct l.norm_text
    from locked l
    where l.saved_question_id is null
      and l.review_state is distinct from 'saved'
  ),
  bank as (
    select q.id,
           left(n.norm_text, 120) as preview,
           n.norm_text,
           coalesce(string_agg(
             upper(coalesce(o.option_label, '')) || ':' || public.import_normalize_text(o.option_text),
             '|' order by upper(coalesce(o.option_label, ''))
           ) filter (where o.id is not null), '') as opt_sig
    from needles n
    join public.questions q
      on q.subject_id = v_subject
     and q.question_type = 'objective'
     and public.import_normalize_text(q.question_text) = n.norm_text
    left join public.question_options o on o.question_id = q.id
    group by q.id, n.norm_text
  ),
  hits as (
    select l.id as item_id,
           jsonb_build_object(
             'targetType', 'bank_question',
             'questionId', b.id,
             'preview', b.preview,
             'kind', 'exact'
           ) as match,
           b.id::text as sort_key,
           'bank_question' as target_type
    from locked l
    join bank b
      on b.norm_text = l.norm_text
     and b.opt_sig = l.opt_sig
    where l.saved_question_id is null
      and l.review_state is distinct from 'saved'
      and (
        b.id is distinct from l.saved_question_id
        or b.id is not distinct from l.linked_question_id
      )
    union all
    select l.id,
           jsonb_build_object(
             'targetType', 'import_item',
             'itemId', peer.id,
             'preview', left(coalesce(peer.working ->> 'questionText', ''), 120),
             'kind', 'batch_exact'
           ),
           peer.id::text,
           'import_item'
    from locked l
    join locked peer
      on peer.id <> l.id
     and peer.norm_text = l.norm_text
     and peer.opt_sig = l.opt_sig
    where l.saved_question_id is null
      and l.review_state is distinct from 'saved'
  ),
  aggregated as (
    select l.id,
           l.duplicate_decision,
           l.linked_question_id,
           l.duplicate_matches,
           l.saved_question_id,
           l.review_state,
           coalesce((
             select jsonb_agg(h.match order by h.sort_key, h.target_type)
             from hits h
             where h.item_id = l.id
           ), '[]'::jsonb) as matches
    from locked l
  ),
  decided as (
    select a.*,
           case
             when jsonb_array_length(a.matches) = 0 then null
             when a.duplicate_decision = 'link_existing'
               and a.linked_question_id is not null
               and exists (
                 select 1
                 from jsonb_array_elements(a.matches) m
                 where m ->> 'targetType' = 'bank_question'
                   and m ->> 'questionId' = a.linked_question_id::text
               ) then a.duplicate_decision
             when a.duplicate_decision = 'new' and jsonb_array_length(a.matches) > 0 then a.duplicate_decision
             else null
           end as next_decision,
           case
             when jsonb_array_length(a.matches) = 0 then null
             when a.duplicate_decision = 'link_existing'
               and a.linked_question_id is not null
               and exists (
                 select 1
                 from jsonb_array_elements(a.matches) m
                 where m ->> 'targetType' = 'bank_question'
                   and m ->> 'questionId' = a.linked_question_id::text
               ) then a.linked_question_id
             else null
           end as next_link
    from aggregated a
  )
  update public.import_batch_items i
  set duplicate_matches = d.matches,
      duplicate_decision = d.next_decision,
      linked_question_id = d.next_link
  from decided d
  where i.id = d.id
    and d.saved_question_id is null
    and d.review_state is distinct from 'saved'
    and (
      d.matches is distinct from d.duplicate_matches
      or d.next_decision is distinct from d.duplicate_decision
      or d.next_link is distinct from d.linked_question_id
    );

  select count(*)::integer into v_count
  from public.import_batch_items
  where batch_id = p_batch_id;
  return v_count;
end;
$$;

revoke all on function public.admin_refresh_import_batch_duplicates(uuid)
  from public, anon;
grant execute on function public.admin_refresh_import_batch_duplicates(uuid)
  to authenticated;

-- Some science papers mark sub-parts with Latin gamma (U+0263 / U+01A5) rather
-- than Greek gamma. Map those to the existing ASCII stable-key segment.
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
    when 'ɣ' then 'gamma'
    when 'ɤ' then 'gamma'
    when 'δ' then 'delta'
    else lower(nullif(trim(p_label), ''))
  end;
$function$;

revoke all on function public.theory_import_key_label(text) from public, anon, authenticated;
grant execute on function public.theory_import_key_label(text) to authenticated;

-- Compare working copies after figure-marker lines are removed.
create or replace function public.import_json_without_asset_markers(p_value jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_elem jsonb;
  v_out jsonb;
  v_text text;
begin
  if p_value is null then
    return 'null'::jsonb;
  end if;
  case jsonb_typeof(p_value)
    when 'string' then
      v_text := p_value #>> '{}';
      v_text := regexp_replace(
        v_text,
        '(^|\n)[[:space:]]*!\[[^]]*\]\(eps-asset:[^)]+\)[[:space:]]*',
        '\1',
        'g'
      );
      v_text := regexp_replace(v_text, E'\n{3,}', E'\n\n', 'g');
      -- btrim() removes spaces only, so a figure marker leaves a trailing newline
      -- and the recovery comparison rejects an otherwise unchanged question.
      v_text := regexp_replace(v_text, E'^[\\n\\r\\t ]+|[\\n\\r\\t ]+$', '', 'g');
      return to_jsonb(v_text);
    when 'array' then
      v_out := '[]'::jsonb;
      for v_elem in select value from jsonb_array_elements(p_value) loop
        v_out := v_out || jsonb_build_array(public.import_json_without_asset_markers(v_elem));
      end loop;
      return v_out;
    when 'object' then
      v_out := '{}'::jsonb;
      for v_key, v_val in select key, value from jsonb_each(p_value) loop
        if v_key in ('assets', 'approvals', 'approved', 'rubric', 'rubricApproval') then
          v_out := v_out || jsonb_build_object(v_key, v_val);
        else
          v_out := v_out || jsonb_build_object(v_key, public.import_json_without_asset_markers(v_val));
        end if;
      end loop;
      return v_out;
    else
      return p_value;
  end case;
end;
$$;

revoke all on function public.import_json_without_asset_markers(jsonb)
  from public, anon, authenticated;

create or replace function public.import_asset_identity(p_asset jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_asset ->> 'id',
    'paragraph', p_asset -> 'paragraph',
    'role', p_asset ->> 'role',
    'alt', coalesce(p_asset ->> 'alt', ''),
    'sourcePath', coalesce(p_asset ->> 'sourcePath', ''),
    'staffReplacement', coalesce(p_asset -> 'staffReplacement', 'false'::jsonb)
  );
$$;

revoke all on function public.import_asset_identity(jsonb)
  from public, anon, authenticated;

create or replace function public.import_asset_path_ok(
  p_batch_id uuid,
  p_item_id uuid,
  p_path text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_path ~ (
      '^' || p_batch_id::text || '/assets/' || p_item_id::text || '/[A-Za-z0-9._-]+$'
    )
    and exists (
      select 1
      from storage.objects
      where bucket_id = 'question-imports'
        and name = p_path
    );
$$;

revoke all on function public.import_asset_path_ok(uuid, uuid, text)
  from public, anon, authenticated;

-- zone is prompt, suggestion, or other (a marker outside question or answer text).
create or replace function public.import_collect_asset_markers(p_value jsonb, p_zone text)
returns table(zone text, path text)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_elem jsonb;
  v_match text[];
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return;
  end if;
  if jsonb_typeof(p_value) = 'string' then
    if p_zone is null then
      if position('eps-asset:' in (p_value #>> '{}')) > 0 then
        zone := 'other';
        path := 'invalid';
        return next;
      end if;
      return;
    end if;
    for v_match in select regexp_matches(p_value #>> '{}', '!\[[^]]*\]\(eps-asset:([^)]+)\)', 'g') loop
      zone := p_zone;
      path := v_match[1];
      return next;
    end loop;
    return;
  end if;
  if jsonb_typeof(p_value) = 'array' then
    for v_elem in select value from jsonb_array_elements(p_value) loop
      return query select * from public.import_collect_asset_markers(v_elem, p_zone);
    end loop;
    return;
  end if;
  if jsonb_typeof(p_value) = 'object' then
    for v_key, v_val in select key, value from jsonb_each(p_value) loop
      if v_key = 'assets' then
        continue;
      elsif v_key in ('questionText', 'prompt') then
        return query select * from public.import_collect_asset_markers(v_val, 'prompt');
      elsif v_key in ('explanation', 'suggestion') then
        return query select * from public.import_collect_asset_markers(v_val, 'suggestion');
      else
        return query select * from public.import_collect_asset_markers(v_val, p_zone);
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.import_collect_asset_markers(jsonb, text)
  from public, anon, authenticated;

-- Records storage paths for figures already on the working copy.
-- Callers cannot replace wording, options, answers, warnings, acknowledgements,
-- or the original extraction. Paths must already exist under this item.
drop function if exists public.admin_record_import_asset_recovery(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb);

create or replace function public.admin_record_import_asset_recovery(
  p_item_id uuid,
  p_expected_updated_at timestamp with time zone,
  p_working jsonb
)
returns timestamp with time zone
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_old_assets jsonb;
  v_new_assets jsonb;
  v_old jsonb;
  v_new jsonb;
  v_warning jsonb;
  v_paragraph jsonb;
  v_warnings jsonb;
  v_resolved jsonb;
  v_key text;
  v_covered integer[];
  v_updated_at timestamptz;
  v_zone text;
  v_path text;
  v_role text;
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or jsonb_typeof(p_working) is distinct from 'object' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select * into v_item
  from public.import_batch_items
  where id = p_item_id
  for update;
  if not found then
    raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.import_batches b
    where b.id = v_item.batch_id and public.admin_can_view_import_batch(b.id)
  ) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.import_batches
    where id = v_item.batch_id and status = 'abandoned'
  ) or v_item.review_state in ('saved', 'excluded')
    or v_item.saved_question_id is not null then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;

  if public.import_json_without_asset_markers(v_item.working - 'assets' - 'approvals' - 'rubric' - 'rubricApproval')
     is distinct from public.import_json_without_asset_markers(p_working - 'assets' - 'approvals' - 'rubric' - 'rubricApproval') then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  v_old_assets := coalesce(v_item.working -> 'assets', '[]'::jsonb);
  v_new_assets := coalesce(p_working -> 'assets', '[]'::jsonb);
  if jsonb_typeof(v_old_assets) <> 'array' or jsonb_typeof(v_new_assets) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if (
    select count(*) from jsonb_array_elements(v_new_assets)
  ) is distinct from (
    select count(distinct candidate ->> 'id') from jsonb_array_elements(v_new_assets) candidate
  ) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for v_old in select value from jsonb_array_elements(v_old_assets) loop
    select value into v_new
    from jsonb_array_elements(v_new_assets) candidate
    where candidate ->> 'id' = v_old ->> 'id'
    limit 1;
    if v_new is null
       or public.import_asset_identity(v_old) is distinct from public.import_asset_identity(v_new) then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if nullif(v_old ->> 'storagePath', '') is not null
       and v_new ->> 'storagePath' is distinct from v_old ->> 'storagePath' then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if nullif(v_new ->> 'storagePath', '') is not null
       and not public.import_asset_path_ok(v_item.batch_id, v_item.id, v_new ->> 'storagePath') then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if nullif(v_new ->> 'mime', '') is not null
       and v_new ->> 'mime' !~ '^image/(png|jpeg|gif|bmp|webp|svg\+xml)$' then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
  end loop;

  for v_new in select value from jsonb_array_elements(v_new_assets) loop
    if nullif(v_new ->> 'storagePath', '') is not null and (
      select count(*) from jsonb_array_elements(v_new_assets) candidate
      where candidate ->> 'storagePath' = v_new ->> 'storagePath'
    ) <> 1 then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if nullif(v_new ->> 'storagePath', '') is not null and not exists (
      select 1 from jsonb_array_elements(v_old_assets) existing
      where existing ->> 'id' = v_new ->> 'id'
        and existing ->> 'storagePath' = v_new ->> 'storagePath'
    ) and not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'question-imports'
        and object.name = v_new ->> 'storagePath'
        and object.user_metadata -> 'importRecovery' = jsonb_build_object(
          'id', v_new -> 'id', 'paragraph', v_new -> 'paragraph',
          'role', v_new -> 'role', 'sourcePath', v_new -> 'sourcePath'
        )
    ) then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_old_assets) existing
      where existing ->> 'id' = v_new ->> 'id'
    ) then
      continue;
    end if;
    if coalesce(v_new ->> 'staffReplacement', '') = 'true'
       or coalesce(v_new ->> 'role', '') not in ('question', 'explanation', 'shared')
       or coalesce(v_new ->> 'id', '') !~ '^[A-Za-z0-9:._/-]{1,180}$'
       or coalesce(v_new ->> 'paragraph', '') !~ '^[0-9]{1,6}$'
       or nullif(v_new ->> 'storagePath', '') is null
       or coalesce(v_new ->> 'mime', '') !~ '^image/(png|jpeg|gif|bmp|webp|svg\+xml)$'
       or not public.import_asset_path_ok(v_item.batch_id, v_item.id, v_new ->> 'storagePath') then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
  end loop;

  for v_zone, v_path in
    select marker.zone, marker.path
    from public.import_collect_asset_markers(p_working, null) marker
  loop
    if v_zone is null or v_zone not in ('prompt', 'suggestion') then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    select candidate ->> 'role' into v_role
    from jsonb_array_elements(v_new_assets) candidate
    where candidate ->> 'storagePath' = v_path
    limit 1;
    if v_role is null
       or not public.import_asset_path_ok(v_item.batch_id, v_item.id, v_path)
       or (v_zone = 'prompt' and v_role not in ('question', 'shared'))
       or (v_zone = 'suggestion' and v_role not in ('explanation', 'shared')) then
      raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
    end if;
  end loop;

  v_working := p_working - 'approvals' - 'rubric' - 'rubricApproval';
  if v_item.item_kind = 'theory' then
    v_working := jsonb_set(v_working, '{approvals}', coalesce(v_item.working -> 'approvals', '{}'::jsonb), true);
    v_working := jsonb_set(v_working, '{rubric}', coalesce(v_item.working -> 'rubric', '[]'::jsonb), true);
    if v_item.working ? 'rubricApproval' then
      v_working := jsonb_set(v_working, '{rubricApproval}', v_item.working -> 'rubricApproval', true);
    end if;
  end if;

  select coalesce(array_agg(distinct (asset ->> 'paragraph')::integer), '{}'::integer[])
  into v_covered
  from jsonb_array_elements(coalesce(v_working -> 'assets', '[]'::jsonb)) asset
  where nullif(asset ->> 'storagePath', '') is not null
    and asset ->> 'paragraph' ~ '^[0-9]{1,6}$'
    and exists (
      select 1 from public.import_collect_asset_markers(v_working, null) marker
      where marker.path = asset ->> 'storagePath'
    );

  v_warnings := coalesce((
    select jsonb_agg(warning.value order by warning.ordinality)
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb)) with ordinality as warning(value, ordinality)
    where not (
      warning.value ->> 'code' = 'unsupported_content'
      and coalesce(jsonb_array_length(warning.value -> 'paragraphs'), 0) > 0
      and not exists (
        select 1
        from jsonb_array_elements(warning.value -> 'paragraphs') paragraph
        where (paragraph #>> '{}') !~ '^[0-9]+$'
           or (paragraph #>> '{}')::integer <> all (v_covered)
      )
    )
  ), '[]'::jsonb);

  v_resolved := coalesce(v_item.resolved_warnings, '[]'::jsonb);
  for v_warning in
    select value
    from jsonb_array_elements(coalesce(v_item.warnings, '[]'::jsonb))
  loop
    if v_warning ->> 'code' is distinct from 'unsupported_content' then
      continue;
    end if;
    if exists (
      select 1
      from jsonb_array_elements(v_warnings) kept
      where kept = v_warning
    ) then
      continue;
    end if;
    for v_paragraph in
      select value from jsonb_array_elements(coalesce(v_warning -> 'paragraphs', '[]'::jsonb))
    loop
      v_key := 'unsupported_content:' || (v_paragraph #>> '{}');
      if v_key ~ '^unsupported_content:[0-9]+$'
         and not v_resolved @> jsonb_build_array(v_key) then
        v_resolved := v_resolved || jsonb_build_array(v_key);
      end if;
    end loop;
  end loop;

  perform set_config('eps.import_item_internal', '1', true);
  perform set_config('eps.theory_import_internal', '1', true);
  update public.import_batch_items
  set
    working = v_working,
    warnings = v_warnings,
    resolved_warnings = v_resolved,
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'by', v_uid,
      'kind', 'asset_recovery',
      'note', null
    )),
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated_at;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_asset_recovery',
    'import_batch_items',
    p_item_id,
    jsonb_build_object(
      'assets',
      coalesce((
        select jsonb_agg(jsonb_build_object('id', asset ->> 'id', 'storagePath', asset ->> 'storagePath'))
        from jsonb_array_elements(coalesce(v_working -> 'assets', '[]'::jsonb)) asset
        where nullif(asset ->> 'storagePath', '') is not null
      ), '[]'::jsonb)
    )
  );

  return v_updated_at;
end;
$$;

revoke all on function public.admin_record_import_asset_recovery(uuid, timestamptz, jsonb)
  from public, anon;
grant execute on function public.admin_record_import_asset_recovery(uuid, timestamptz, jsonb)
  to authenticated;

-- A recovered figure marker is not a wording edit. Bulk confirmation still
-- rejects a real change to the stem, options, or candidate answer.
create or replace function public.import_working_matches_extracted_candidate(
  p_working jsonb,
  p_extracted jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_candidate text;
  v_ext_opt jsonb;
  v_work_opt jsonb;
  v_label text;
  v_working_question text;
  v_extracted_question text;
begin
  if coalesce(p_extracted ->> 'reviewStatus', '') <> 'needs_confirmation' then
    return false;
  end if;
  if coalesce(p_extracted -> 'answer' ->> 'status', '') <> 'candidate' then
    return false;
  end if;
  v_candidate := upper(nullif(trim(p_extracted -> 'answer' ->> 'label'), ''));
  if v_candidate is null then
    return false;
  end if;
  if upper(nullif(trim(p_working ->> 'correctOptionLabel'), '')) is distinct from v_candidate then
    return false;
  end if;
  v_working_question := regexp_replace(
    coalesce(p_working ->> 'questionText', ''),
    '(^|\n)[[:space:]]*!\[[^]]*\]\(eps-asset:[^)]+\)[[:space:]]*',
    '\1',
    'g'
  );
  v_extracted_question := regexp_replace(
    coalesce(p_extracted ->> 'questionText', ''),
    '(^|\n)[[:space:]]*!\[[^]]*\]\(eps-asset:[^)]+\)[[:space:]]*',
    '\1',
    'g'
  );
  if public.import_confirmation_text(v_working_question)
     is distinct from public.import_confirmation_text(v_extracted_question) then
    return false;
  end if;
  if jsonb_array_length(coalesce(p_extracted -> 'options', '[]'::jsonb))
     <> jsonb_array_length(coalesce(p_working -> 'options', '[]'::jsonb)) then
    return false;
  end if;

  for v_ext_opt in select * from jsonb_array_elements(coalesce(p_extracted -> 'options', '[]'::jsonb)) loop
    v_label := upper(coalesce(v_ext_opt ->> 'label', ''));
    select w into v_work_opt
    from jsonb_array_elements(coalesce(p_working -> 'options', '[]'::jsonb)) w
    where upper(coalesce(w ->> 'label', '')) = v_label
    limit 1;
    if v_work_opt is null then
      return false;
    end if;
    if public.import_confirmation_text(v_work_opt ->> 'text')
       is distinct from public.import_confirmation_text(v_ext_opt ->> 'text') then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- A free display slot is already room. Shifting later questions only when the
-- target number is occupied keeps a later save from opening a publication gap.
do $guard$
declare
  definition text := pg_get_functiondef('public.admin_save_import_batch_item(uuid)'::regprocedure);
  old_clause text := 'where paper_id = v_paper_id and display_order >= v_order;';
  new_clause text := $clause$where paper_id = v_paper_id and display_order >= v_order
      and exists (
        select 1 from public.exam_paper_questions occupied
        where occupied.paper_id = v_paper_id and occupied.display_order = v_order
      );$clause$;
begin
  if position(old_clause in definition) = 0 then
    if position('occupied.display_order = v_order' in definition) = 0 then
      raise exception 'Expected one objective display-order shift';
    end if;
  elsif length(definition) - length(replace(definition, old_clause, '')) <> length(old_clause) then
    raise exception 'Expected one objective display-order shift';
  else
    execute replace(definition, old_clause, new_clause);
  end if;
end;
$guard$;

do $guard$
declare
  definition text := pg_get_functiondef('public.admin_save_theory_import_item(uuid, timestamp with time zone)'::regprocedure);
  old_clause text := 'where paper_id = v_paper.id and display_order >= v_order;';
  new_clause text := $clause$where paper_id = v_paper.id and display_order >= v_order
      and exists (
        select 1 from public.exam_paper_questions occupied
        where occupied.paper_id = v_paper.id and occupied.display_order = v_order
      );$clause$;
  occurrences integer := (length(definition) - length(replace(definition, old_clause, ''))) / length(old_clause);
begin
  if occurrences = 0 then
    if position('occupied.display_order = v_order' in definition) = 0 then
      raise exception 'Expected two theory display-order shifts, found 0';
    end if;
  elsif occurrences <> 2 then
    raise exception 'Expected two theory display-order shifts, found %', occurrences;
  else
    execute replace(definition, old_clause, new_clause);
  end if;
end;
$guard$;

-- An abandoned import is no longer an open review. It must not keep a finished
-- paper unpublished after the active import has been saved and attached.
create or replace function public.exam_paper_import_blockers(p_paper_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'batchId', b.id, 'itemId', i.id, 'number', coalesce(i.source_number, i.sequence),
    'kind', coalesce(i.item_kind, 'objective'), 'reason', case
      when i.review_state = 'excluded' then 'exclusion_reason'
      when i.review_state = 'saved' then 'not_attached'
      else 'pending' end
  ) order by b.id, i.sequence, i.id), '[]'::jsonb)
  from public.exam_papers p
  join public.import_batches b on b.exam_paper_id = p.id or exists (
    select 1 from public.import_batch_sections section
    where section.batch_id = b.id and section.exam_paper_id = p.id
  )
  join public.import_batch_items i on i.batch_id = b.id
  left join public.import_batch_sections s on s.id = i.section_id
  where p.id = p_paper_id
    and b.status is distinct from 'abandoned'
    and b.document_role is distinct from 'answers'
    and (s.exam_paper_id = p.id or (s.exam_paper_id is null and b.exam_paper_id = p.id
      and (p.paper_type = 'mixed' or p.paper_type::text = coalesce(i.item_kind, 'objective'))))
    and not (
      (i.review_state = 'excluded' and public.import_item_has_exclusion_reason(i.review_history))
      or (i.review_state = 'saved' and exists (
        select 1 from public.exam_paper_questions q
        where q.paper_id = p.id and q.question_id = coalesce(i.saved_question_id, i.linked_question_id)
      ))
    );
$$;

revoke all on function public.exam_paper_import_blockers(uuid) from public, anon, authenticated;

-- A lowercase continuation such as "two effects of air masses…" is the rest of a
-- truncated "State …" prompt, not an answer line. Answer-shaped children start
-- with a capital or a markdown marker, matching looksLikePlainAnswerPhrase.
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
               and coalesce(c.prompt, '') ~ '^\s*(\*|[A-Z])'
               and length(trim(coalesce(c.prompt, ''))) between 12 and 220
           )::integer
      into v_child_count, v_answer_like
    from public.theory_question_parts c
    where c.question_id = p_question_id
      and c.stable_key like v_parent.stable_key || '/%'
      and c.stable_key !~ (replace(v_parent.stable_key, '/', '\/') || '\/[^/]+\/');

    if v_child_count >= 2 and v_answer_like >= 2 and (v_capped or v_answer_like = v_child_count) then
      return true;
    end if;
  end loop;

  return false;
end;
$function$;

revoke all on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) from public, anon;
grant execute on function public.theory_question_has_ambiguous_answer_shaped_parts(uuid) to authenticated;
