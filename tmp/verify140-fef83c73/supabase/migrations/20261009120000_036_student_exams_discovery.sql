-- 036: Cross-subject student discovery for published objective Past Papers.
-- Reuses the 034 start/session/results engine.

create or replace function public.student_exams_catalogue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb;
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
    'durationMinutes', p.duration_minutes,
    'questionCount', (select count(*) from public.exam_paper_questions epq where epq.paper_id=p.id),
    'startable', public.student_past_paper_reason(p.id) is null,
    'reason', public.student_past_paper_reason(p.id),
    'resumeAttemptId', (
      select ea.id from public.exam_attempts ea
      where ea.student_id=v_uid and ea.exam_paper_id=p.id and ea.learning_mode='past_paper' and ea.status='in_progress'
      order by ea.started_at desc limit 1
    )
  ) order by p.year desc nulls last, s.name, p.paper_number nulls last, p.created_at), '[]'::jsonb)
  into v_items
  from public.exam_papers p
  join public.subjects s on s.id=p.subject_id and s.is_active
  where p.status='published' and p.paper_type='objective';

  return jsonb_build_object('entitled',public.has_active_entitlement(v_uid),'papers',v_items);
end;
$$;

revoke all on function public.student_exams_catalogue() from public, anon;
grant execute on function public.student_exams_catalogue() to authenticated;

comment on function public.student_exams_catalogue() is
  'Student-safe cross-subject objective Past Paper listing. Contains no question content or answer keys.';
