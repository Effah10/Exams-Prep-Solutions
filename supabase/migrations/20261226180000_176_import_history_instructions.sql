-- Import history, instruction recovery and student instruction delivery.
-- Does not rewrite published papers, attempts, answers or frozen structures.

create index if not exists import_batch_items_batch_updated_idx
  on public.import_batch_items (batch_id, updated_at desc);

-- One pass over the requested batches. Matches import_batch_lifecycle for each id.
create or replace function public.import_batch_lifecycles(p_batch_ids uuid[])
returns table (batch_id uuid, lifecycle text)
language sql
stable
security invoker
set search_path = ''
as $$
  with batch as (
    select b.*
    from public.import_batches b
    where b.id = any(p_batch_ids)
  ),
  progress as (
    select
      i.batch_id,
      count(*)::integer as total,
      count(*) filter (where i.review_state = 'saved')::integer as saved,
      count(*) filter (where i.review_state = 'excluded')::integer as skipped
    from public.import_batch_items i
    where i.batch_id = any(p_batch_ids)
    group by i.batch_id
  ),
  saved_dest as (
    select
      i.batch_id,
      coalesce(i.saved_question_id, i.linked_question_id) as question_id,
      coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
    from public.import_batch_items i
    join batch b on b.id = i.batch_id
    left join public.import_batch_sections s on s.id = i.section_id
    where i.review_state = 'saved'
  ),
  attachment as (
    select
      b.id as batch_id,
      (select count(*) from saved_dest d where d.batch_id = b.id)::integer as saved_required,
      not exists (
        select 1
        from saved_dest d
        where d.batch_id = b.id
          and (
            d.question_id is null
            or d.paper_id is null
            or not exists (
              select 1
              from public.exam_paper_questions epq
              where epq.paper_id = d.paper_id
                and epq.question_id = d.question_id
            )
          )
      ) as questions_fully_attached,
      (
        b.exam_paper_id is not null
        or exists (
          select 1 from public.import_batch_sections s
          where s.batch_id = b.id and s.exam_paper_id is not null
        )
      ) as has_paper,
      (
        select bool_and(p.status = 'published')
        from (
          select distinct coalesce(s.exam_paper_id, b.exam_paper_id) as paper_id
          from public.import_batch_sections s
          where s.batch_id = b.id
            and coalesce(s.exam_paper_id, b.exam_paper_id) is not null
          union
          select b.exam_paper_id
          where b.exam_paper_id is not null
        ) dest
        join public.exam_papers p on p.id = dest.paper_id
      ) as all_destinations_published
    from batch b
  )
  select
    b.id,
    case
      when b.status = 'abandoned' then 'archived'
      when b.status = 'failed'
        and coalesce(p.total, 0) = 0
        and b.extracted_at is not null then 'extraction_failed'
      when b.status = 'failed' then 'failed'
      when coalesce(b.document_role, '') = 'answers' then 'answers_only'
      when b.status = 'uploaded'
        and coalesce(p.total, 0) = 0
        and b.extracted_at is null then 'awaiting_extraction'
      when coalesce(p.total, 0) = 0 then 'no_questions'
      when coalesce(p.total, 0) - coalesce(p.saved, 0) - coalesce(p.skipped, 0) > 0 then 'in_review'
      when coalesce(p.saved, 0) = 0 then 'in_review'
      when coalesce(a.all_destinations_published, false)
        and a.questions_fully_attached
        and a.saved_required > 0 then 'published'
      when a.has_paper
        and a.questions_fully_attached
        and a.saved_required > 0 then 'saved_linked'
      when coalesce(p.saved, 0) > 0 then 'saved_unlinked'
      else 'in_review'
    end
  from batch b
  left join progress p on p.batch_id = b.id
  left join attachment a on a.batch_id = b.id;
$$;

revoke all on function public.import_batch_lifecycles(uuid[]) from public, anon;
grant execute on function public.import_batch_lifecycles(uuid[]) to authenticated;

create or replace function public.import_workspace_lifecycle_fast(p_batch_ids uuid[])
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
    select lifecycle as life
    from public.import_batch_lifecycles(p_batch_ids)
  ) lives;
$$;

revoke all on function public.import_workspace_lifecycle_fast(uuid[]) from public, anon;
grant execute on function public.import_workspace_lifecycle_fast(uuid[]) to authenticated;

-- Page first. Lifecycle is computed for the page, or for the filtered set only when a status filter needs it.
create or replace function public.admin_import_workspace_page(
  p_archived boolean, p_search text, p_subject uuid, p_year integer,
  p_status text, p_paper uuid, p_page integer, p_size integer
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with visible as materialized (
    select id, import_group_id, exam_paper_id, source_filename, status, updated_at, document_role, extracted_at
    from public.import_batches
    where history_hidden_at is null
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
  ), item_latest as (
    select i.batch_id, max(i.updated_at) latest
    from public.import_batch_items i
    join batches b on b.id = i.batch_id
    group by i.batch_id
  ), grouped as (
    select b.workspace_id, b.paper_ids,
          array_agg(b.id order by b.updated_at desc,b.id) batch_ids,
          max(greatest(b.updated_at, coalesce(items.latest, b.updated_at))) updated_at,
          string_agg(b.source_filename,' ') filenames,
          exists (
            select 1
            from public.exam_papers p
            where p.id = any(b.paper_ids)
              and p.status = 'published'
          ) as has_published_paper
    from batches b
    left join item_latest items on items.batch_id = b.id
    group by b.workspace_id,b.paper_ids
  ), searched as (
    select g.* from grouped g
    where (p_paper is null or p_paper = any(g.paper_ids))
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
  ), labelled as (
    select s.*,
      case
        when p_status is null then null
        else public.import_workspace_lifecycle_fast(s.batch_ids)
      end as lifecycle
    from searched s
  ), filtered as (
    select l.* from labelled l
    where p_status is null
      or (p_status = 'completed' and l.lifecycle in ('saved_unlinked','saved_linked','published','answers_only'))
      or (p_status = 'in_review' and l.lifecycle in ('in_review','awaiting_extraction'))
      or (p_status = l.lifecycle)
  ), paging as (select case when p_size in (5,10,20) then p_size else 5 end size), page as (
    select f.*,
      coalesce(f.lifecycle, public.import_workspace_lifecycle_fast(f.batch_ids)) as page_lifecycle
    from filtered f
    order by updated_at desc, workspace_id
    limit (select size from paging) offset (greatest(1, least(coalesce(p_page,1),100000)) - 1) * (select size from paging)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'workspaces', coalesce((select jsonb_agg(jsonb_build_object(
      'id', workspace_id, 'batchIds', batch_ids, 'paperIds', coalesce(paper_ids,'{}'::uuid[]),
      'lifecycle', page_lifecycle,
      'completed', page_lifecycle in ('saved_unlinked','saved_linked','published','answers_only'),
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

-- Students may read published instructions and section rules. Answers stay out of this summary.
create or replace function public.exam_structure_summary(p_structure jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_structure is null then null else jsonb_strip_nulls(jsonb_build_object(
    'profile', p_structure ->> 'profile',
    'label', p_structure ->> 'label',
    'instructions', p_structure ->> 'instructions',
    'totalQuestions', p_structure -> 'totalQuestions',
    'publication', p_structure -> 'publication',
    'parts', (
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'key', p.value ->> 'key',
        'label', p.value ->> 'label',
        'title', p.value ->> 'title',
        'instructions', p.value ->> 'instructions',
        'component', p.value ->> 'component',
        'sections', (
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'key', s.value ->> 'key',
            'label', s.value ->> 'label',
            'title', s.value ->> 'title',
            'instructions', s.value ->> 'instructions',
            'component', s.value ->> 'component',
            'kind', s.value ->> 'kind',
            'from', s.value -> 'from',
            'to', s.value -> 'to',
            'rule', s.value -> 'rule'
          )) order by s.ordinality)
          from jsonb_array_elements(p.value -> 'sections') with ordinality s
        )
      )) order by p.ordinality)
      from jsonb_array_elements(p_structure -> 'parts') with ordinality p
    )
  )) end;
$$;

create or replace function public.exam_structure_required_answers(p_structure jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_structure is null then null
    else (
      select sum(
        case
          when s.value -> 'rule' ->> 'mode' = 'choose'
            then greatest(1, coalesce((s.value -> 'rule' ->> 'pick')::integer, 1))
          else greatest(0, coalesce((s.value ->> 'to')::integer, 0) - coalesce((s.value ->> 'from')::integer, 0) + 1)
        end
      )::integer
      from jsonb_array_elements(p_structure -> 'parts') p
      cross join jsonb_array_elements(p.value -> 'sections') s
    )
  end;
$$;

revoke all on function public.exam_structure_required_answers(jsonb) from public, anon;
grant execute on function public.exam_structure_required_answers(jsonb) to authenticated;

create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
  v_pairs jsonb;
begin
  v_uid := public.student_learning_active_student();
  perform public.student_learning_finalize_due(v_uid);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'subjectId', s.id,
    'subjectName', s.name,
    'subjectSlug', s.slug,
    'year', p.year,
    'paperType', p.paper_type,
    'paperNumber', p.paper_number,
    'examBody', p.exam_body,
    'examination', p.examination,
    'session', p.session,
    'countryCode', p.country_code,
    'sourceClassification', p.source_classification,
    'candidateCategory', p.candidate_category,
    'examVersion', p.exam_version,
    'structure', public.exam_structure_summary(p.structure),
    'componentOnly', public.exam_structure_is_component_only(p.structure),
    'staffPaired', exists (
      select 1 from public.exam_paper_full_exam_pairs fp
      where fp.objective_paper_id = p.id or fp.theory_paper_id = p.id),
    'durationMinutes', p.duration_minutes,
    'sectionADurationMinutes', p.section_a_duration_minutes,
    'sectionBDurationMinutes', p.section_b_duration_minutes,
    'instructions', p.instructions,
    'answerCount', coalesce(public.exam_structure_required_answers(p.structure), case when p.question_selection_rule = 'answer_all' then counts.total when p.question_selection_rule = 'answer_any' then nullif(p.question_selection_config ->> 'count', '')::integer else null end),
    'questionCount', coalesce(counts.total, 0),
    'objectiveCount', coalesce(counts.objective, 0),
    'theoryCount', coalesce(counts.theory, 0),
    'publishedAt', coalesce(p.first_published_at, p.created_at),
    'startable', availability.reason is null,
    'reason', availability.reason,
    'resumeAttemptId', resume.id
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  left join lateral (
    select
      count(*)::integer as total,
      count(*) filter (where q.question_type = 'objective')::integer as objective,
      count(*) filter (where q.question_type = 'theory')::integer as theory
    from public.exam_paper_questions epq
    join public.questions q on q.id = epq.question_id
    where epq.paper_id = p.id
  ) counts on true
  cross join lateral (select public.student_past_paper_reason(p.id) as reason) availability
  left join lateral (
    select ea.id from public.exam_attempts ea
    where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
    order by ea.started_at desc limit 1
  ) resume on true
  where p.status = 'published'
    and p.paper_type in ('objective', 'theory', 'mixed');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', pair.id,
    'objectivePaperId', pair.objective_paper_id,
    'theoryPaperId', pair.theory_paper_id
  ) order by pair.created_at), '[]'::jsonb)
  into v_pairs
  from public.exam_paper_full_exam_pairs pair
  join public.exam_papers obj
    on obj.id = pair.objective_paper_id
   and obj.status = 'published'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where public.exam_full_exam_pair_compatible(obj, th);

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

-- Draft papers only. Empty fields are filled. Confirmed values stay unless p_replace is true.
create or replace function public.admin_confirm_import_paper_setup(
  p_paper_id uuid,
  p_instructions text,
  p_duration_minutes integer,
  p_expected_question_count integer,
  p_structure jsonb,
  p_replace boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_instructions text := nullif(btrim(coalesce(p_instructions, '')), '');
  v_issues text[];
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_paper.status <> 'draft' then
    raise exception 'PAPER_NOT_DRAFT' using errcode = 'P0001';
  end if;
  if v_instructions is not null and char_length(v_instructions) > 4000 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_duration_minutes is not null and (p_duration_minutes < 1 or p_duration_minutes > 1440) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_expected_question_count is not null and (p_expected_question_count < 1 or p_expected_question_count > 500) then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_structure is not null then
    v_issues := public.exam_structure_issues(p_structure);
    if v_issues is not null and cardinality(v_issues) > 0 then
      raise exception 'EXAM_STRUCTURE_INVALID' using errcode = 'P0001';
    end if;
  end if;

  update public.exam_papers
  set
    instructions = case
      when v_instructions is null then instructions
      when instructions is null or btrim(instructions) = '' or p_replace then v_instructions
      else instructions
    end,
    duration_minutes = case
      when p_duration_minutes is null then duration_minutes
      when duration_minutes is null or p_replace then p_duration_minutes
      else duration_minutes
    end,
    expected_question_count = case
      when p_expected_question_count is null then expected_question_count
      when expected_question_count is null or p_replace then p_expected_question_count
      else expected_question_count
    end,
    structure = case
      when p_structure is null then structure
      when structure is null or p_replace then p_structure
      else structure
    end,
    updated_at = now()
  where id = p_paper_id;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_paper_setup_confirmed',
    'exam_papers',
    p_paper_id,
    jsonb_build_object(
      'replace', coalesce(p_replace, false),
      'instructions', v_instructions is not null,
      'duration', p_duration_minutes is not null,
      'structure', p_structure is not null
    )
  );

  return jsonb_build_object('ok', true, 'paperId', p_paper_id);
end;
$$;

revoke all on function public.admin_confirm_import_paper_setup(uuid, text, integer, integer, jsonb, boolean) from public, anon;
grant execute on function public.admin_confirm_import_paper_setup(uuid, text, integer, integer, jsonb, boolean) to authenticated;

-- Recovered instruction metadata lives beside the immutable import section rows.
create table if not exists public.import_instruction_recoveries (
  batch_id uuid primary key references public.import_batches(id) on delete cascade,
  instructions text,
  duration_minutes integer,
  paper_number text,
  section_prompts jsonb not null default '[]'::jsonb,
  recovered_by uuid not null references public.profiles(id) on delete restrict,
  recovered_at timestamptz not null default now(),
  constraint import_instruction_recoveries_instructions_check
    check (instructions is null or char_length(btrim(instructions)) between 1 and 4000),
  constraint import_instruction_recoveries_duration_check
    check (duration_minutes is null or duration_minutes between 1 and 1440),
  constraint import_instruction_recoveries_prompts_check
    check (jsonb_typeof(section_prompts) = 'array')
);

alter table public.import_instruction_recoveries enable row level security;

drop policy if exists import_instruction_recoveries_select on public.import_instruction_recoveries;
create policy import_instruction_recoveries_select
  on public.import_instruction_recoveries
  for select
  to authenticated
  using (public.admin_can_view_import_batch(batch_id));

revoke all on table public.import_instruction_recoveries from public, anon;
grant select on table public.import_instruction_recoveries to authenticated;

-- Refresh recovered instruction metadata from a re-read of the uploaded document.
-- Immutable section rows, question text, saved questions, paper settings and attempts stay unchanged.
create or replace function public.admin_recover_import_instructions(
  p_batch_id uuid,
  p_sections jsonb,
  p_instructions text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_instructions text := nullif(btrim(coalesce(p_instructions, '')), '');
  v_detected jsonb;
  v_duration integer;
  v_paper_number text;
  v_prompts jsonb := '[]'::jsonb;
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_batch_id is null or not public.admin_can_view_import_batch(p_batch_id) then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_instructions is not null and char_length(v_instructions) > 4000 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;
  if p_sections is null or jsonb_typeof(p_sections) <> 'array' then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = 'P0001';
  end if;

  select value -> 'detected'
    into v_detected
  from jsonb_array_elements(p_sections)
  where coalesce(value -> 'detected' -> 'sectionPrompts', '[]'::jsonb) <> '[]'::jsonb
     or value -> 'detected' ->> 'instructions' is not null
  limit 1;

  if v_detected is null then
    v_detected := '{}'::jsonb;
  end if;
  if jsonb_typeof(v_detected -> 'sectionPrompts') = 'array' then
    v_prompts := v_detected -> 'sectionPrompts';
  end if;
  if coalesce(v_detected ->> 'durationMinutes', '') ~ '^[0-9]+$' then
    v_duration := (v_detected ->> 'durationMinutes')::integer;
  end if;
  v_paper_number := nullif(btrim(coalesce(v_detected ->> 'paperNumber', '')), '');

  insert into public.import_instruction_recoveries (
    batch_id, instructions, duration_minutes, paper_number, section_prompts, recovered_by, recovered_at
  ) values (
    p_batch_id, v_instructions, v_duration, v_paper_number, v_prompts, v_uid, now()
  )
  on conflict (batch_id) do update
    set instructions = excluded.instructions,
        duration_minutes = excluded.duration_minutes,
        paper_number = excluded.paper_number,
        section_prompts = excluded.section_prompts,
        recovered_by = excluded.recovered_by,
        recovered_at = excluded.recovered_at;

  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    v_uid,
    'import_instructions_recovered',
    'import_batches',
    p_batch_id,
    jsonb_build_object('instructions', v_instructions is not null)
  );

  return jsonb_build_object('ok', true, 'batchId', p_batch_id);
end;
$$;

revoke all on function public.admin_recover_import_instructions(uuid, jsonb, text) from public, anon;
grant execute on function public.admin_recover_import_instructions(uuid, jsonb, text) to authenticated;
