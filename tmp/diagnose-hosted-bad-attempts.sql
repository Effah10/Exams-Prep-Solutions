-- Read-only: find in-progress attempts that finalize would try to close.
with student as (
  select p.id
  from public.profiles p
  where p.role = 'student' and p.is_active
  order by p.created_at
  limit 1
)
select
  ea.id,
  ea.learning_mode,
  ea.status,
  ea.section_mode,
  ea.active_section,
  ea.expires_at,
  ea.section_a_expires_at,
  ea.section_b_expires_at,
  ea.started_at,
  ea.exam_paper_id,
  ea.practice_setup->>'questionType' as qtype,
  ea.paper_snapshot->>'paperType' as paper_type,
  (select count(*) from public.attempt_questions aq where aq.attempt_id = ea.id) as q_count,
  (select count(*) from public.attempt_questions aq
    where aq.attempt_id = ea.id
      and coalesce(aq.question_snapshot->>'questionType','objective') = 'objective') as obj_count,
  (select count(*) from public.attempt_questions aq
    where aq.attempt_id = ea.id
      and coalesce(aq.question_snapshot->>'questionType','objective') = 'theory') as th_count
from public.exam_attempts ea, student s
where ea.student_id = s.id
  and ea.status = 'in_progress'
  and ea.learning_mode in ('past_paper', 'mock')
  and (
    (ea.section_mode = 'sectioned' and ea.active_section = 'A' and ea.section_a_expires_at is not null and ea.section_a_expires_at <= now())
    or (ea.section_mode = 'sectioned' and ea.active_section = 'B' and ea.section_b_expires_at is not null and ea.section_b_expires_at <= now())
    or (coalesce(ea.section_mode, 'legacy') <> 'sectioned' and ea.expires_at is not null and ea.expires_at <= now())
  )
order by ea.started_at desc
limit 20;
