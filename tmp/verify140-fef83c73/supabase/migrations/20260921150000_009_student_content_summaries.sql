-- Narrow student-facing aggregates for published learning content.
-- Does NOT expose question text, options, explanations, model answers or keys.
-- Students already cannot SELECT questions directly (admin-only RLS).

create or replace function public.student_published_subject_counts()
returns table (
  subject_id uuid,
  topic_count bigint,
  objective_count bigint,
  theory_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    s.id as subject_id,
    (
      select count(*)::bigint
      from public.topics t
      where t.subject_id = s.id
        and t.is_active = true
    ) as topic_count,
    (
      select count(*)::bigint
      from public.questions q
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'objective'
    ) as objective_count,
    (
      select count(*)::bigint
      from public.questions q
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'theory'
    ) as theory_count
  from public.subjects s
  where s.is_active = true
    and auth.uid() is not null;
$$;

create or replace function public.student_published_topic_counts(p_subject_id uuid)
returns table (
  topic_id uuid,
  objective_count bigint,
  theory_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    t.id as topic_id,
    (
      select count(*)::bigint
      from public.questions q
      where q.topic_id = t.id
        and q.status = 'published'
        and q.question_type = 'objective'
    ) as objective_count,
    (
      select count(*)::bigint
      from public.questions q
      where q.topic_id = t.id
        and q.status = 'published'
        and q.question_type = 'theory'
    ) as theory_count
  from public.topics t
  join public.subjects s on s.id = t.subject_id
  where t.subject_id = p_subject_id
    and t.is_active = true
    and s.is_active = true
    and auth.uid() is not null;
$$;

revoke all on function public.student_published_subject_counts() from public;
revoke all on function public.student_published_topic_counts(uuid) from public;

grant execute on function public.student_published_subject_counts() to authenticated;
grant execute on function public.student_published_topic_counts(uuid) to authenticated;

comment on function public.student_published_subject_counts() is
  'Authenticated students may read aggregate published topic/question counts only.';

comment on function public.student_published_topic_counts(uuid) is
  'Authenticated students may read per-topic published question counts for one active subject.';
