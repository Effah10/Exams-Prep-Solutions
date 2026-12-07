-- Corrective hardening for student published-content summary RPCs (009).
-- Does not invent subject↔country mappings (none exist on subjects today).
--
-- Changes:
-- 1) Require public.is_active_student() (active student role), not merely auth.uid().
-- 2) Empty search_path with fully qualified relations.
-- 3) Exclude questions whose topic is inactive from objective/theory counts.
-- 4) topic_count = active topics that have ≥1 published question ("published topics").
-- 5) Explicit revoke from public/anon; grant execute only to authenticated.
-- 6) Ownership stays with the migration role (postgres). Do not reassign to
--    authenticated/anon. Admin-only SELECT on public.questions is unchanged;
--    these RPCs remain aggregate-only SECURITY DEFINER helpers.
--
-- Product decision: shared Ghana-based learning bank for GH, NG, SL, LR, GM.
-- profiles.country_code is the student's country (identity), not a content filter.
-- Do not invent subject↔country eligibility tables for this shared bank.
-- See docs/student-shared-ghana-content.md.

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
set search_path = ''
as $$
  select
    s.id as subject_id,
    (
      select count(*)::bigint
      from public.topics t
      where t.subject_id = s.id
        and t.is_active = true
        and exists (
          select 1
          from public.questions q
          where q.topic_id = t.id
            and q.subject_id = s.id
            and q.status = 'published'
        )
    ) as topic_count,
    (
      select count(*)::bigint
      from public.questions q
      inner join public.topics t
        on t.id = q.topic_id
       and t.subject_id = s.id
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'objective'
        and t.is_active = true
    ) as objective_count,
    (
      select count(*)::bigint
      from public.questions q
      inner join public.topics t
        on t.id = q.topic_id
       and t.subject_id = s.id
      where q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'theory'
        and t.is_active = true
    ) as theory_count
  from public.subjects s
  where s.is_active = true
    and public.is_active_student();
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
set search_path = ''
as $$
  select
    t.id as topic_id,
    (
      select count(*)::bigint
      from public.questions q
      where q.topic_id = t.id
        and q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'objective'
    ) as objective_count,
    (
      select count(*)::bigint
      from public.questions q
      where q.topic_id = t.id
        and q.subject_id = s.id
        and q.status = 'published'
        and q.question_type = 'theory'
    ) as theory_count
  from public.topics t
  inner join public.subjects s
    on s.id = t.subject_id
  where t.subject_id = p_subject_id
    and t.is_active = true
    and s.is_active = true
    and public.is_active_student();
$$;

revoke all on function public.student_published_subject_counts() from public;
revoke all on function public.student_published_subject_counts() from anon;
revoke all on function public.student_published_topic_counts(uuid) from public;
revoke all on function public.student_published_topic_counts(uuid) from anon;

grant execute on function public.student_published_subject_counts() to authenticated;
grant execute on function public.student_published_topic_counts(uuid) to authenticated;

comment on function public.student_published_subject_counts() is
  'Active students only. Published-topic and published-question aggregates for active subjects. Shared Ghana learning bank for all supported WAEC countries — country_code is not a content filter. topic_count = active topics with ≥1 published question. Questions under inactive topics are excluded.';

comment on function public.student_published_topic_counts(uuid) is
  'Active students only. Per-active-topic published objective/theory counts for one active subject. Shared Ghana learning bank — country_code is not a content filter. Inactive topics omitted.';
