-- Examination session classification.
--
-- exam_papers.session keeps its existing single column:
--   'may_june' | 'nov_dec'  historical WASSCE sittings
--   'custom'                staff-created papers outside either sitting
--   null                    legacy paper whose sitting has not been confirmed
--
-- New papers must carry an explicit session. Existing null rows stay valid so
-- they can be corrected deliberately instead of being guessed.

alter table public.exam_papers drop constraint if exists exam_papers_session_check;
alter table public.exam_papers
  add constraint exam_papers_session_check
  check (session is null or session in ('may_june', 'nov_dec', 'custom'));

create index if not exists exam_papers_status_session_idx
  on public.exam_papers (status, session);

-- The session chosen when an import is started. Answer-only documents inherit
-- the question import and leave this null.
alter table public.import_batches
  add column if not exists paper_session text;
alter table public.import_batches drop constraint if exists import_batches_paper_session_check;
alter table public.import_batches
  add constraint import_batches_paper_session_check
  check (paper_session is null or paper_session in ('may_june', 'nov_dec', 'custom'));

comment on column public.import_batches.paper_session is
  'Examination session selected before upload; used when the import creates its draft paper.';

create or replace function public.exam_papers_session_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Staff requests must classify new papers. Service-role maintenance (no auth.uid) keeps
    -- the legacy "unknown" path so historical fixtures and restores still load.
    if new.session is null and auth.uid() is not null then
      raise exception 'PAPER_SESSION_REQUIRED' using errcode = '23514';
    end if;
    return new;
  end if;

  -- A confirmed classification never silently returns to "unknown".
  if old.session is not null and new.session is null then
    raise exception 'PAPER_SESSION_REQUIRED' using errcode = '23514';
  end if;

  if old.status = 'published'
     and new.session is distinct from old.session
     and coalesce(current_setting('eps.paper_session_change', true), '') <> '1' then
    raise exception 'PAPER_SESSION_CONFIRM_REQUIRED' using errcode = '23514';
  end if;

  -- Staff cannot newly publish an unclassified paper. Papers that are already
  -- published keep working and can still be edited for unrelated details.
  if new.status = 'published'
     and old.status is distinct from 'published'
     and new.session is null
     and auth.uid() is not null then
    raise exception 'PAPER_SESSION_REQUIRED_TO_PUBLISH' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists exam_papers_session_guard_trg on public.exam_papers;
create trigger exam_papers_session_guard_trg
  before insert or update of session, status on public.exam_papers
  for each row execute function public.exam_papers_session_guard();

-- Explicit, audited session correction for one or more existing papers.
create or replace function public.admin_set_exam_paper_sessions(
  p_paper_ids uuid[],
  p_session text,
  p_confirm_published boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := auth.uid();
  v_session text := nullif(trim(p_session), '');
  v_ids uuid[];
  v_paper public.exam_papers%rowtype;
  v_updated integer := 0;
  v_unchanged integer := 0;
begin
  if v_uid is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_session is null or v_session not in ('may_june', 'nov_dec', 'custom') then
    raise exception 'PAPER_SESSION_INVALID' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct id), '{}'::uuid[]) into v_ids
  from unnest(coalesce(p_paper_ids, '{}'::uuid[])) id
  where id is not null;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 100 then
    raise exception 'PAPER_SELECTION_INVALID' using errcode = '22023';
  end if;

  if (select count(*) from public.exam_papers where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1 from public.exam_papers where id = any (v_ids) order by id for update;

  if exists (select 1 from public.exam_papers where id = any (v_ids) and status = 'archived') then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.exam_papers
    where id = any (v_ids) and status = 'published' and session is distinct from v_session
  ) then
    if not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;
    if not coalesce(p_confirm_published, false) then
      raise exception 'PAPER_SESSION_CONFIRM_REQUIRED' using errcode = '23514';
    end if;
  end if;

  perform set_config('eps.paper_session_change', '1', true);
  for v_paper in select * from public.exam_papers where id = any (v_ids) order by id loop
    if v_paper.session is not distinct from v_session then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;
    -- The identity trigger rejects a change that would duplicate another paper.
    update public.exam_papers
    set session = v_session, updated_by = v_uid, updated_at = now()
    where id = v_paper.id;
    v_updated := v_updated + 1;
    insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
    values (
      v_uid,
      'exam_paper_session_corrected',
      'exam_papers',
      v_paper.id,
      jsonb_build_object('from', v_paper.session, 'to', v_session, 'status', v_paper.status)
    );
  end loop;
  perform set_config('eps.paper_session_change', '', true);

  return jsonb_build_object('updated', v_updated, 'unchanged', v_unchanged);
end;
$$;

revoke all on function public.admin_set_exam_paper_sessions(uuid[], text, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_sessions(uuid[], text, boolean) to authenticated;

-- Read-only report of papers whose session is missing, with any filename evidence.
-- Suggestions are hints only and are never applied automatically.
create or replace function public.admin_exam_paper_session_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(report) order by report.subject, report.year desc nulls last, report.id)
    from (
      select
        p.id,
        s.name as subject,
        p.year,
        p.paper_type as "paperType",
        p.status,
        p.paper_number as "paperNumber",
        p.title,
        sources.filenames,
        case
          when sources.filenames is null then null
          when sources.nov and not sources.may then 'nov_dec'
          when sources.may and not sources.nov then 'may_june'
          else null
        end as "suggestedSession"
      from public.exam_papers p
      join public.subjects s on s.id = p.subject_id
      left join lateral (
        select
          array_agg(distinct b.source_filename order by b.source_filename) as filenames,
          bool_or(b.source_filename ~* '(nov|dec)') as nov,
          bool_or(b.source_filename ~* '(may|june)') as may
        from public.import_batches b
        where b.exam_paper_id = p.id
           or exists (
             select 1 from public.import_batch_sections bs
             where bs.batch_id = b.id and bs.exam_paper_id = p.id
           )
      ) sources on true
      where p.session is null
        and p.status in ('draft', 'published')
    ) report
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_exam_paper_session_audit() from public, anon;
grant execute on function public.admin_exam_paper_session_audit() to authenticated;

-- Student catalogue: one aggregate pass instead of repeated per-paper subqueries,
-- plus section metadata. Staff pairs never combine different explicit sessions.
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
    'durationMinutes', p.duration_minutes,
    'sectionADurationMinutes', p.section_a_duration_minutes,
    'sectionBDurationMinutes', p.section_b_duration_minutes,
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
   and obj.paper_type = 'objective'
  join public.subjects os on os.id = obj.subject_id and os.is_active
  join public.exam_papers th
    on th.id = pair.theory_paper_id
   and th.status = 'published'
   and th.paper_type = 'theory'
  join public.subjects ts on ts.id = th.subject_id and ts.is_active
  where obj.session is not distinct from th.session;

  return jsonb_build_object(
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items,
    'fullExamPairs', v_pairs
  );
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

comment on function public.student_exams_catalogue() is
  'Published objective, theory and mixed Past Papers with catalogue metadata only, plus same-session staff Full exam pairings.';
