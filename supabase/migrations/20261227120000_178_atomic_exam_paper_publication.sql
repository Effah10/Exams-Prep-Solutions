-- Keep the existing single-paper permission, readiness, locking and audit checks.
create function public.admin_publish_exam_papers_atomic(p_paper_ids uuid[])
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_id uuid;
  v_result jsonb;
  v_results jsonb := '{}'::jsonb;
begin
  if not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_paper_ids is null or cardinality(p_paper_ids) not between 1 and 100
      or array_position(p_paper_ids, null::uuid) is not null then
    raise exception 'EXAM_PAPER_SELECTION_INVALID' using errcode = '22023';
  end if;

  -- The exception handler rolls back every write in this block before returning
  -- the paper responsible for a deterministic readiness failure.
  begin
    for v_id in select distinct id from unnest(p_paper_ids) as ids(id) order by id loop
      v_result := public.admin_publish_exam_paper(v_id, true);
      if not coalesce((v_result->>'ok')::boolean, false)
          and v_result->>'reason' is distinct from 'already_published' then
        raise exception 'EXAM_PAPER_BATCH_BLOCKED' using errcode = 'P0178';
      end if;
      v_results := v_results || jsonb_build_object(v_id::text,
        case when v_result->>'reason' = 'already_published' then 'already_published' else 'published' end);
    end loop;
  exception when sqlstate 'P0178' then
    return jsonb_build_object('ok', false, 'paperId', v_id, 'reason', v_result->>'reason');
  end;
  return jsonb_build_object('ok', true, 'results', v_results);
end;
$$;

revoke all on function public.admin_publish_exam_papers_atomic(uuid[]) from public, anon;
grant execute on function public.admin_publish_exam_papers_atomic(uuid[]) to authenticated;

-- The existing membership row stores the confirmed component identity.
create function public.guard_new_exam_group_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('eps.exam.organise:' || new.subject_id::text, 0));
  if exists (
    select 1 from public.exam_groups g
    where g.subject_id = new.subject_id
      and g.year is not distinct from new.year and g.session is not distinct from new.session
      and g.country_code is not distinct from new.country_code
      and g.exam_body is not distinct from new.exam_body
      and g.examination is not distinct from new.examination
      and g.source_classification is not distinct from new.source_classification
      and g.candidate_category is not distinct from new.candidate_category
      and coalesce(g.exam_version, '') = coalesce(new.exam_version, '')
  ) then
    raise exception 'EXAM_GROUP_IDENTITY_EXISTS' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_new_exam_group_identity() from public, anon, authenticated;
create trigger exam_group_unique_identity_on_insert
before insert on public.exam_groups
for each row execute function public.guard_new_exam_group_identity();

create function public.admin_organise_exam_component(
  p_paper_id uuid,
  p_profile_key text,
  p_expected_components text[],
  p_component_key text,
  p_component_label text,
  p_component_order integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_paper public.exam_papers%rowtype;
  v_group public.exam_groups%rowtype;
  v_member public.exam_group_members%rowtype;
  v_matches uuid[];
  v_subject_slug text;
  v_locked_subject uuid;
  v_profile text;
  v_label text;
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- Serialize all automatic decisions for a subject before reading membership.
  select * into strict v_paper from public.exam_papers where id = p_paper_id;
  v_locked_subject := v_paper.subject_id;
  perform pg_advisory_xact_lock(hashtextextended('eps.exam.organise:' || v_locked_subject::text, 0));
  select * into strict v_paper from public.exam_papers where id = p_paper_id for update;
  if v_paper.subject_id is distinct from v_locked_subject then
    raise exception 'EXAM_GROUP_IDENTITY_CONFLICT' using errcode = 'P0001';
  end if;
  if v_paper.status = 'archived' or v_paper.year is null or v_paper.session not in ('may_june', 'nov_dec')
      or v_paper.session is null or nullif(btrim(v_paper.country_code), '') is null
      or nullif(btrim(v_paper.exam_body), '') is null or nullif(btrim(v_paper.examination), '') is null then
    raise exception 'EXAM_GROUP_IDENTITY_INCOMPLETE' using errcode = 'P0001';
  end if;
  select slug into strict v_subject_slug from public.subjects where id = v_paper.subject_id;
  v_profile := case v_subject_slug
    when 'english-language' then 'english_language'
    when 'mathematics' then 'core_mathematics'
    when 'integrated-science' then 'integrated_science'
    else 'standard_objective_theory'
  end;
  v_label := case p_component_key
    when 'p1_part_a' then 'Paper 1 Part A'
    when 'p1_part_b' then 'Paper 1 Part B'
    when 'p1_complete' then 'Paper 1 Objective'
    when 'p2_complete' then 'Paper 2 Theory'
    when 'objective' then 'Objective'
    when 'theory' then 'Theory'
    when 'practical' then 'Practical'
  end;
  if p_profile_key is distinct from v_profile or v_label is null
      or not coalesce(public.exam_group_expected_components_valid(p_profile_key, p_expected_components), false)
      or not coalesce(p_component_key = any(p_expected_components), false)
      or not coalesce(public.exam_group_component_order_ok(p_profile_key, p_component_key, p_component_order, p_expected_components), false)
      or not coalesce(public.exam_group_component_paper_type_ok(p_component_key, v_paper.paper_type::text), false) then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(g.id), '{}'::uuid[]) into v_matches
  from public.exam_groups g
  where g.subject_id = v_paper.subject_id and g.year = v_paper.year
    and g.session = v_paper.session and g.country_code = v_paper.country_code
    and public.exam_group_identity_matches(g, v_paper);
  if cardinality(v_matches) > 1 then
    raise exception 'EXAM_GROUP_AMBIGUOUS' using errcode = 'P0001';
  end if;
  if cardinality(v_matches) = 0 then
    return public.admin_confirm_exam_group(p_profile_key, p_expected_components,
      jsonb_build_array(jsonb_build_object('paperId', p_paper_id, 'componentKey', p_component_key,
        'componentLabel', v_label, 'componentOrder', p_component_order)));
  end if;
  select * into strict v_group from public.exam_groups where id = v_matches[1] for update;
  if not v_group.structure_confirmed or v_group.profile_key is distinct from p_profile_key
      or v_group.expected_components is distinct from p_expected_components then
    raise exception 'EXAM_GROUP_PROFILE_CONFLICT' using errcode = 'P0001';
  end if;
  select * into v_member from public.exam_group_members where paper_id = p_paper_id;
  if found then
    if v_member.group_id = v_group.id and v_member.component_key = p_component_key
        and v_member.component_order = p_component_order then
      return jsonb_build_object('ok', true, 'groupId', v_group.id);
    end if;
    raise exception 'EXAM_GROUP_PAPER_ALREADY_LINKED' using errcode = 'P0001';
  end if;
  return public.admin_add_exam_group_member(v_group.id, p_paper_id, p_component_key, v_label, p_component_order);
end;
$$;

revoke all on function public.admin_organise_exam_component(uuid, text, text[], text, text, integer) from public, anon;
grant execute on function public.admin_organise_exam_component(uuid, text, text[], text, text, integer) to authenticated;

create function public.admin_save_organised_exam_paper(
  payload jsonb, p_profile_key text, p_expected_components text[],
  p_component_key text, p_component_label text, p_component_order integer, p_reuse_draft boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_id uuid;
  v_association jsonb;
  v_candidates uuid[];
  v_number text;
  v_source text := nullif(btrim(payload->>'source_classification'), '');
  v_classified jsonb;
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- Acquire the same lock before the save takes a paper row lock.
  perform pg_advisory_xact_lock(hashtextextended('eps.exam.organise:' || (payload->>'subject_id')::uuid::text, 0));
  if p_reuse_draft and payload->>'id' is null then
    select array_agg(p.id) into v_candidates
    from public.exam_groups g
    join public.exam_group_members m on m.group_id = g.id
    join public.exam_papers p on p.id = m.paper_id
    where g.subject_id = (payload->>'subject_id')::uuid
      and g.year = (payload->>'year')::integer and g.session = payload->>'session'
      and g.country_code = upper(btrim(payload->>'country_code'))
      and g.exam_body = upper(btrim(payload->>'exam_body'))
      and g.examination = btrim(payload->>'examination')
      and g.source_classification is not distinct from nullif(btrim(payload->>'source_classification'), '')
      and g.candidate_category is not distinct from nullif(btrim(payload->>'candidate_category'), '')
      and coalesce(g.exam_version, '') = coalesce(nullif(btrim(payload->>'exam_version'), ''), '')
      and g.structure_confirmed and g.profile_key = p_profile_key
      and g.expected_components = p_expected_components
      and m.component_key = p_component_key and m.component_order = p_component_order
      and p.paper_type::text = payload->>'paper_type'
      and public.exam_group_identity_matches(g, p);
    if cardinality(v_candidates) > 1 then
      raise exception 'EXAM_GROUP_AMBIGUOUS' using errcode = 'P0001';
    end if;
    if cardinality(v_candidates) = 1 then
      perform 1 from public.exam_papers where id = v_candidates[1] and status = 'draft' for update;
      if not found then raise exception 'EXAM_GROUP_DESTINATION_NOT_DRAFT' using errcode = 'P0001'; end if;
      v_association := public.admin_organise_exam_component(v_candidates[1], p_profile_key,
        p_expected_components, p_component_key, p_component_label, p_component_order);
      if v_association->>'ok' is distinct from 'true' or v_association->>'groupId' is null then
        raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
      end if;
      return v_candidates[1];
    end if;
  end if;
  v_number := case p_component_key
    when 'p1_part_a' then '1A' when 'p1_part_b' then '1B' when 'p1_complete' then '1'
    when 'objective' then '1' when 'p2_complete' then '2' when 'theory' then '2'
    when 'practical' then '3' end;
  if nullif(btrim(payload->>'paper_number'), '') is null and v_number is not null then
    payload := payload || jsonb_build_object('paper_number', v_number);
  end if;
  v_id := public.admin_save_exam_paper(payload);
  if v_source is not null then
    v_classified := public.admin_set_exam_paper_source_classification(array[v_id], v_source);
    if coalesce((v_classified->>'updated')::integer, 0)
        + coalesce((v_classified->>'unchanged')::integer, 0) <> 1 then
      raise exception 'EXAM_GROUP_SOURCE_FAILED' using errcode = 'P0001';
    end if;
  end if;
  v_association := public.admin_organise_exam_component(v_id, p_profile_key, p_expected_components,
    p_component_key, p_component_label, p_component_order);
  if v_association->>'ok' is distinct from 'true' or v_association->>'groupId' is null then
    raise exception 'EXAM_GROUP_INVALID' using errcode = 'P0001';
  end if;
  return v_id;
end;
$$;

revoke all on function public.admin_save_organised_exam_paper(jsonb, text, text[], text, text, integer, boolean) from public, anon;
grant execute on function public.admin_save_organised_exam_paper(jsonb, text, text[], text, text, integer, boolean) to authenticated;

create function public.admin_delete_exam_group_papers(p_group_id uuid, p_expected_paper_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_paper_ids uuid[];
  v_paper_id uuid;
  v_detached jsonb;
begin
  if auth.uid() is null or not public.admin_has_permission('content.delete')
      or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  perform 1 from public.exam_groups where id = p_group_id for update;
  if not found then raise exception 'EXAM_GROUP_NOT_FOUND' using errcode = 'P0001'; end if;
  select array_agg(paper_id order by paper_id) into v_paper_ids
  from public.exam_group_members where group_id = p_group_id;
  if v_paper_ids is null or v_paper_ids is distinct from
      array(select distinct id from unnest(p_expected_paper_ids) as ids(id) order by id) then
    raise exception 'EXAM_GROUP_SELECTION_CHANGED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.exam_sittings where group_id = p_group_id) then
    raise exception 'EXAM_GROUP_COMPONENT_IN_USE' using errcode = 'P0001';
  end if;
  foreach v_paper_id in array v_paper_ids loop
    v_detached := public.admin_detach_exam_group_member(p_group_id, v_paper_id);
    if v_detached->>'ok' is distinct from 'true'
        or v_detached->>'paperId' is distinct from v_paper_id::text
        or v_detached->>'groupId' is distinct from p_group_id::text then
      raise exception 'EXAM_GROUP_DETACH_FAILED' using errcode = 'P0001';
    end if;
    if public.admin_delete_exam_paper(v_paper_id) is distinct from v_paper_id then
      raise exception 'EXAM_GROUP_DELETE_FAILED' using errcode = 'P0001';
    end if;
  end loop;
  delete from public.exam_groups where id = p_group_id;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'exam_group_deleted', 'exam_groups', p_group_id, jsonb_build_object('paperIds', v_paper_ids));
end;
$$;

revoke all on function public.admin_delete_exam_group_papers(uuid, uuid[]) from public, anon;
grant execute on function public.admin_delete_exam_group_papers(uuid, uuid[]) to authenticated;
