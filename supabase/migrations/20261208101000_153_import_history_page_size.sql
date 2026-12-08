  -- Read-only workspace discovery. Existing import RLS determines visibility.
  -- Explicit document groups carry links to later-arriving answer files. Paper IDs
  -- are identity; filenames and metadata are search terms only.
  create or replace function public.admin_import_workspace_page(
    p_archived boolean, p_search text, p_subject uuid, p_year integer,
    p_status text, p_paper uuid, p_page integer, p_size integer
  )
  returns jsonb
  language sql stable security invoker set search_path = ''
  as $$
    with visible as materialized (
      select id, import_group_id, exam_paper_id, source_filename, status, updated_at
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
            bool_and(b.status = 'completed') completed,
            string_agg(b.source_filename,' ') filenames
      from batches b
      left join lateral (
        select max(i.updated_at) latest from public.import_batch_items i where i.batch_id = b.id
      ) items on true
      group by b.workspace_id,b.paper_ids
    ), filtered as (
      select g.* from grouped g
      where (p_paper is null or p_paper = any(g.paper_ids))
        and (p_status is null or (p_status = 'completed' and g.completed)
                              or (p_status = 'in_review' and not g.completed))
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
        'completed', completed, 'updatedAt', updated_at,
        'papers', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id, 'subject', s.name, 'title', p.title, 'year', p.year,
            'type', p.paper_type, 'number', p.paper_number, 'body', p.exam_body,
            'examination', p.examination, 'session', p.session, 'country', p.country_code
          ) order by p.id)
          from public.exam_papers p join public.subjects s on s.id = p.subject_id
          where p.id = any(page.paper_ids)
        ), '[]'::jsonb)
      ) order by updated_at desc, workspace_id) from page), '[]'::jsonb)
    );
  $$;

  revoke all on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) from public, anon;
  grant execute on function public.admin_import_workspace_page(boolean,text,uuid,integer,text,uuid,integer,integer) to authenticated;
