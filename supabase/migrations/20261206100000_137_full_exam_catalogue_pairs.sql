-- Full-exam catalogue: richer match metadata, include published mixed papers,
-- and optional staff pairings when auto-match would be ambiguous.

create table if not exists public.exam_paper_full_exam_pairs (
  id uuid primary key default gen_random_uuid(),
  objective_paper_id uuid not null references public.exam_papers(id) on delete cascade,
  theory_paper_id uuid not null references public.exam_papers(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid null,
  constraint exam_paper_full_exam_pairs_distinct check (objective_paper_id <> theory_paper_id),
  constraint exam_paper_full_exam_pairs_unique_objective unique (objective_paper_id),
  constraint exam_paper_full_exam_pairs_unique_theory unique (theory_paper_id)
);

create index if not exists exam_paper_full_exam_pairs_objective_idx
  on public.exam_paper_full_exam_pairs (objective_paper_id);
create index if not exists exam_paper_full_exam_pairs_theory_idx
  on public.exam_paper_full_exam_pairs (theory_paper_id);

alter table public.exam_paper_full_exam_pairs enable row level security;

-- Students never read this table directly. The security-definer catalogue RPC
-- returns only pairs whose papers are already in that student's published list.
revoke all on table public.exam_paper_full_exam_pairs from public, anon, authenticated;

drop policy if exists exam_paper_full_exam_pairs_student_select on public.exam_paper_full_exam_pairs;

drop policy if exists exam_paper_full_exam_pairs_admin_all on public.exam_paper_full_exam_pairs;
create policy exam_paper_full_exam_pairs_admin_all
  on public.exam_paper_full_exam_pairs
  for all
  to authenticated
  using (public.admin_has_permission('content.edit'))
  with check (public.admin_has_permission('content.edit'));

comment on table public.exam_paper_full_exam_pairs is
  'Staff-confirmed Objective+Theory Full exam pairings when automatic match keys are ambiguous or incomplete. Not directly readable by students.';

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
    'questionCount', (select count(*) from public.exam_paper_questions epq where epq.paper_id = p.id),
    'startable', public.student_past_paper_reason(p.id) is null,
    'reason', public.student_past_paper_reason(p.id),
    'resumeAttemptId', (
      select ea.id from public.exam_attempts ea
      where ea.student_id = v_uid and ea.exam_paper_id = p.id and ea.learning_mode = 'past_paper' and ea.status = 'in_progress'
      order by ea.started_at desc limit 1
    )
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id = p.subject_id and s.is_active
  where p.status = 'published'
    and p.paper_type in ('objective', 'theory', 'mixed');

  -- Only pairs whose both components are already in the published catalogue set
  -- (active subject + published objective/theory). Draft or inactive sides are omitted.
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
  join public.subjects ts on ts.id = th.subject_id and ts.is_active;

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
  'Published objective, theory and mixed Past Papers plus staff Full exam pairings. Drafts and prompts are excluded.';
