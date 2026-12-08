-- 155: Correct Import Centre lifecycle after 154.
-- "Saved and linked" / "Published" require EVERY saved question (including reused
-- bank items) to be attached to its intended paper (batch or section destination).
-- Answer sheets, empty extracts, and published+unfinished-revision rollups fixed.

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
  -- Intended paper per saved item: section link first, else batch paper.
  -- Bank reuse still lands as saved_question_id on the item.
  saved_dest as (
    select
      i.id as item_id,
      coalesce(i.saved_question_id, i.linked_question_id) as question_id,
      coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
    from public.import_batch_items i
    join batch b on true
    left join public.import_batch_sections s on s.id = i.section_id
    where i.batch_id = p_batch_id
      and i.review_state = 'saved'
  ),
  attachment as (
    select
      (select count(*) from saved_dest)::integer as saved_required,
      (
        select count(*) = 0
        from saved_dest d
        where d.question_id is null
           or d.paper_id is null
           or not exists (
             select 1
             from public.exam_paper_questions epq
             where epq.paper_id = d.paper_id
               and epq.question_id = d.question_id
           )
      ) as questions_fully_attached,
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
        from (
          select coalesce(
            (select exam_paper_id from batch),
            (select s.exam_paper_id
             from public.import_batch_sections s
             join batch b on b.id = s.batch_id
             where s.exam_paper_id is not null
             order by s.ordinal, s.id
             limit 1)
          ) as paper_id
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
        limit 1
      ) as paper_status,
      (
        select bool_and(p.status = 'published')
        from (
          select distinct coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
          from batch b
          left join public.import_batch_sections s on s.batch_id = b.id
          where coalesce(s.exam_paper_id, b.exam_paper_id) is not null
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
      ) as all_destinations_published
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
    when coalesce((select saved from progress), 0) = 0 then 'in_review'
    when coalesce((select all_destinations_published from attachment), false)
      and (select questions_fully_attached from attachment)
      and (select saved_required from attachment) > 0 then 'published'
    when (select has_paper from attachment)
      and (select questions_fully_attached from attachment)
      and (select saved_required from attachment) > 0 then 'saved_linked'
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
    -- Unfinished question review always wins, even beside a published paper.
    when bool_or(life = 'in_review') then 'in_review'
    when bool_or(life = 'awaiting_extraction') then 'awaiting_extraction'
    when bool_or(life in ('failed', 'extraction_failed')) then 'failed'
    when bool_and(life = 'archived') then 'archived'
    when bool_and(life = 'answers_only') then 'answers_only'
    when bool_and(life in ('published', 'answers_only')) then 'published'
    when bool_and(life in ('saved_linked', 'published', 'answers_only'))
      and bool_or(life = 'saved_linked') then 'saved_linked'
    when bool_and(life = 'published') then 'published'
    when bool_or(life in ('saved_unlinked', 'saved_linked', 'published')) then 'saved_unlinked'
    when bool_and(life = 'no_questions') then 'no_questions'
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
          string_agg(b.source_filename,' ') filenames,
          exists (
            select 1
            from public.exam_papers p
            where p.id = any(b.paper_ids)
              and p.status = 'published'
          ) as has_published_paper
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
      'hasPublishedPaper', has_published_paper,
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
  'Import Centre lifecycle: saved_linked/published only when every saved item is on its intended paper.';
comment on function public.import_workspace_lifecycle(uuid[]) is
  'Workspace rollup; unfinished review wins over a published companion paper.';
