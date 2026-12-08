-- 154: Shared Import Centre lifecycle for badges, filters and primary actions.
-- Status filter uses live item progress + paper attachment/publication, applied
-- before pagination. Paper link alone is not "saved and linked"; 50/50 saved is
-- not "published".

create or replace function public.import_batch_lifecycle(p_batch_id uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  with batch as (
    select b.*
    from public.import_batches b
    where b.id = p_batch_id
  ),
  progress as (
    select
      count(*)::integer as total,
      count(*) filter (where i.review_state = 'saved')::integer as saved,
      count(*) filter (where i.review_state = 'excluded')::integer as skipped,
      count(*) filter (
        where i.review_state not in ('saved', 'excluded')
          and coalesce(i.answer_confirmed, false)
          and not public.import_batch_has_blocking_warnings(i.warnings, i.resolved_warnings)
      )::integer as ready
    from public.import_batch_items i
    where i.batch_id = p_batch_id
  ),
  attachment as (
    select
      exists (
        select 1
        from public.import_batch_items i
        join public.exam_paper_questions epq on epq.question_id = i.saved_question_id
        join batch b on true
        where i.batch_id = p_batch_id
          and i.saved_question_id is not null
          and (
            epq.paper_id = b.exam_paper_id
            or epq.paper_id in (
              select s.exam_paper_id from public.import_batch_sections s
              where s.batch_id = b.id and s.exam_paper_id is not null
            )
          )
      ) as questions_attached,
      exists (
        select 1 from batch b
        where b.exam_paper_id is not null
           or exists (
             select 1 from public.import_batch_sections s
             where s.batch_id = b.id and s.exam_paper_id is not null
           )
      ) as has_paper,
      (
        select p.status
        from batch b
        join public.exam_papers p on p.id = b.exam_paper_id
        limit 1
      ) as paper_status
  )
  select case
    when (select status from batch) = 'abandoned' then 'archived'
    when (select status from batch) = 'failed'
      and coalesce((select total from progress), 0) = 0
      and (select extracted_at from batch) is not null then 'extraction_failed'
    when (select status from batch) = 'failed' then 'failed'
    when coalesce((select document_role from batch), '') = 'answers' then 'answers_only'
    when (select status from batch) = 'uploaded'
      and coalesce((select total from progress), 0) = 0
      and (select extracted_at from batch) is null then 'awaiting_extraction'
    when coalesce((select total from progress), 0) = 0 then 'no_questions'
    when coalesce((select total from progress), 0)
           - coalesce((select saved from progress), 0)
           - coalesce((select skipped from progress), 0) > 0 then 'in_review'
    when (select paper_status from attachment) = 'published'
      and (select questions_attached from attachment) then 'published'
    when (select has_paper from attachment)
      and (select questions_attached from attachment) then 'saved_linked'
    when coalesce((select saved from progress), 0) > 0 then 'saved_unlinked'
    else 'in_review'
  end;
$$;

revoke all on function public.import_batch_lifecycle(uuid) from public, anon;
grant execute on function public.import_batch_lifecycle(uuid) to authenticated;

create or replace function public.import_workspace_lifecycle(p_batch_ids uuid[])
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_batch_ids is null or cardinality(p_batch_ids) = 0 then 'no_questions'
    when bool_or(life = 'in_review') then 'in_review'
    when bool_or(life = 'awaiting_extraction') then 'awaiting_extraction'
    when bool_and(life in ('published')) then 'published'
    when bool_or(life = 'saved_linked') and not bool_or(life in ('saved_unlinked', 'in_review')) then 'saved_linked'
    when bool_or(life in ('saved_unlinked', 'saved_linked', 'published', 'answers_only')) then 'saved_unlinked'
    when bool_and(life = 'answers_only') then 'answers_only'
    when bool_or(life in ('failed', 'extraction_failed')) then 'failed'
    when bool_and(life = 'archived') then 'archived'
    else 'in_review'
  end
  from (
    select public.import_batch_lifecycle(id) as life
    from unnest(p_batch_ids) as id
  ) lives;
$$;

revoke all on function public.import_workspace_lifecycle(uuid[]) from public, anon;
grant execute on function public.import_workspace_lifecycle(uuid[]) to authenticated;

create or replace function public.admin_import_workspace_page(
  p_archived boolean, p_search text, p_subject uuid, p_year integer,
  p_status text, p_paper uuid, p_page integer, p_size integer
)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with visible as materialized (
    select id, import_group_id, exam_paper_id, source_filename, status, updated_at, document_role, extracted_at
    from public.import_batches
  ), links as (
    select id batch_id, exam_paper_id paper_id from visible where exam_paper_id is not null
    union
    select s.batch_id, s.exam_paper_id
    from public.import_batch_sections s join visible b on b.id = s.batch_id
    where s.exam_paper_id is not null
  ), group_links as (
    select coalesce(b.import_group_id,b.id) document_group,
          array_agg(distinct l.paper_id order by l.paper_id) paper_ids
    from visible b join links l on l.batch_id = b.id
    group by coalesce(b.import_group_id,b.id)
  ), batches as (
    select b.*, g.paper_ids,
          case when g.paper_ids is not null then 'papers:' || array_to_string(g.paper_ids,',')
                else 'unassigned:' || coalesce(b.import_group_id,b.id)::text end workspace_id
    from visible b left join group_links g on g.document_group = coalesce(b.import_group_id,b.id)
    where (b.status = 'abandoned') = coalesce(p_archived,false)
  ), grouped as (
    select b.workspace_id, b.paper_ids,
          array_agg(b.id order by b.updated_at desc,b.id) batch_ids,
          max(greatest(b.updated_at, items.latest)) updated_at,
          public.import_workspace_lifecycle(array_agg(b.id order by b.updated_at desc,b.id)) as lifecycle,
          string_agg(b.source_filename,' ') filenames
    from batches b
    left join lateral (
      select max(i.updated_at) latest from public.import_batch_items i where i.batch_id = b.id
    ) items on true
    group by b.workspace_id,b.paper_ids
  ), filtered as (
    select g.* from grouped g
    where (p_paper is null or p_paper = any(g.paper_ids))
      and (
        p_status is null
        or (p_status = 'completed' and g.lifecycle in ('saved_unlinked','saved_linked','published','answers_only'))
        or (p_status = 'in_review' and g.lifecycle in ('in_review','awaiting_extraction'))
        or (p_status = g.lifecycle)
      )
      and (
        (p_subject is null and p_year is null
          and (nullif(btrim(p_search),'') is null or strpos(lower(g.filenames), lower(btrim(p_search))) > 0))
        or exists (
          select 1 from public.exam_papers p
          join public.subjects s on s.id = p.subject_id
          where p.id = any(g.paper_ids)
            and (p_subject is null or p.subject_id = p_subject)
            and (p_year is null or p.year = p_year)
            and (nullif(btrim(p_search),'') is null or strpos(lower(concat_ws(' ',
              g.filenames,s.name,p.title,p.year,p.exam_body,p.examination,p.session,p.country_code,p.paper_type,p.paper_number
            )), lower(btrim(p_search))) > 0)
        )
      )
  ), paging as (select case when p_size in (5,10,20) then p_size else 5 end size), page as (
    select * from filtered order by updated_at desc, workspace_id
    limit (select size from paging) offset (greatest(1, least(coalesce(p_page,1),100000)) - 1) * (select size from paging)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'workspaces', coalesce((select jsonb_agg(jsonb_build_object(
      'id', workspace_id, 'batchIds', batch_ids, 'paperIds', coalesce(paper_ids,'{}'::uuid[]),
      'lifecycle', lifecycle,
      'completed', lifecycle in ('saved_unlinked','saved_linked','published','answers_only'),
      'updatedAt', updated_at,
      'papers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'subject', s.name, 'title', p.title, 'year', p.year,
          'type', p.paper_type, 'number', p.paper_number, 'body', p.exam_body,
          'examination', p.examination, 'session', p.session, 'country', p.country_code,
          'status', p.status
        ) order by p.id)
        from public.exam_papers p join public.subjects s on s.id = p.subject_id
        where p.id = any(page.paper_ids)
      ), '[]'::jsonb)
    ) order by updated_at desc, workspace_id) from page), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) from public, anon;
grant execute on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) to authenticated;

comment on function public.import_batch_lifecycle(uuid) is
  'Single server-side Import Centre lifecycle for one batch (badges, filters, actions).';
comment on function public.import_workspace_lifecycle(uuid[]) is
  'Roll up batch lifecycles for one Import Centre workspace row.';

-- Reopen a blank-resolved unsupported paragraph, or clear an Add-later deferral.
create or replace function public.admin_reopen_import_unsupported(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer
)
returns timestamptz
language plpgsql
security definer
set search_path to ''
set lock_timeout to '5s'
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text := 'unsupported_content:' || p_paragraph::text;
  v_later text := 'unsupported_later:' || p_paragraph::text;
  v_updated timestamptz;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if not public.admin_can_view_import_batch(v_item.batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_item.review_state = 'saved' then
    raise exception 'IMPORT_ITEM_LOCKED' using errcode = '55000';
  end if;
  if v_item.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_item.item_kind = 'theory' then
    perform public.theory_import_open_write();
  else
    perform set_config('eps.import_item_internal', '1', true);
  end if;
  update public.import_batch_items
  set
    resolved_warnings = coalesce((
      select jsonb_agg(to_jsonb(x))
      from jsonb_array_elements_text(coalesce(resolved_warnings, '[]'::jsonb)) x
      where x not in (v_code, v_later, 'unsupported_content', 'unsupported_later')
    ), '[]'::jsonb),
    review_history = coalesce(review_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', now(), 'by', v_uid, 'kind', 'unsupported_reopen', 'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'import_unsupported_reopen', 'import_batch_items', p_item_id, jsonb_build_object('paragraph', p_paragraph));
  return v_updated;
end;
$function$;

revoke all on function public.admin_reopen_import_unsupported(uuid, timestamptz, integer) from public, anon;
grant execute on function public.admin_reopen_import_unsupported(uuid, timestamptz, integer) to authenticated;

-- Defer a required figure so review can continue; still blocks publication.
create or replace function public.admin_defer_import_unsupported(
  p_item_id uuid,
  p_expected_updated_at timestamptz,
  p_paragraph integer
)
returns timestamptz
language plpgsql
security definer
set search_path to ''
set lock_timeout to '5s'
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.import_batch_items%rowtype;
  v_code text := 'unsupported_later:' || p_paragraph::text;
  v_updated timestamptz;
  v_found boolean := false;
begin
  if not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_item_id is null or p_expected_updated_at is null or p_paragraph is null or p_paragraph < 0 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_item from public.import_batch_items where id = p_item_id for update;
  if not found then raise exception 'IMPORT_ITEM_NOT_FOUND' using errcode = 'P0002'; end if;
  if not public.admin_can_view_import_batch(v_item.batch_id) then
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
      'at', now(), 'by', v_uid, 'kind', 'unsupported_later', 'note', v_code
    )),
    review_state = case when review_state = 'approved' then 'pending' else review_state end,
    updated_by = v_uid,
    updated_at = now()
  where id = p_item_id
  returning updated_at into v_updated;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'import_unsupported_later', 'import_batch_items', p_item_id, jsonb_build_object('paragraph', p_paragraph));
  return v_updated;
end;
$function$;

revoke all on function public.admin_defer_import_unsupported(uuid, timestamptz, integer) from public, anon;
grant execute on function public.admin_defer_import_unsupported(uuid, timestamptz, integer) to authenticated;
