-- Read-only moderation filters and counts. Preserve the original queue and mutation RPCs.
create function public.admin_ranking_queue_filtered(
  p_query text, p_subject text, p_paper text, p_visibility text, p_submission text, p_page integer
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_result jsonb;
  v_query text := lower(left(trim(coalesce(p_query, '')), 100));
begin
  perform public.admin_ranking_require();
  with entries as materialized (
    select e.id, e.display_nickname, e.nickname_frozen, e.display_redacted, e.percentage,
           ep.id::text as paper_id, ep.title, ep.year, ep.session::text as session, s.id::text as subject_id, s.name as subject_name,
           c.version_number, e.excluded_at is not null as excluded, e.hidden_by_withdrawal,
           e.recorded_at, public.ranking_entry_visibility(e.id) as visibility, a.status::text as attempt_status
    from public.ranking_entries e
    join public.ranking_cohorts c on c.id = e.cohort_id
    join public.exam_papers ep on ep.id = e.exam_paper_id
    join public.subjects s on s.id = ep.subject_id
    join public.exam_attempts a on a.id = e.attempt_id
  ), filtered as (
    select * from entries
    where (v_query = '' or id::text = v_query or strpos(lower(display_nickname), v_query) > 0
      or strpos(lower(nickname_frozen), v_query) > 0)
      and (nullif(p_subject, '') is null or subject_id = p_subject)
      and (nullif(p_paper, '') is null or paper_id = p_paper)
      and (nullif(p_visibility, '') is null or visibility = p_visibility)
      and (nullif(p_submission, '') is null or attempt_status = p_submission)
  ), page as (
    select * from filtered order by recorded_at desc, id limit 20
    offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'visible', (select count(*) from filtered where visibility = 'visible'),
    'excluded', (select count(*) from filtered where excluded),
    'subjects', (select coalesce(jsonb_agg(jsonb_build_object('value', subject_id, 'label', subject_name) order by subject_name, subject_id), '[]'::jsonb)
      from (select distinct subject_id, subject_name from entries) x),
    'papers', (select coalesce(jsonb_agg(jsonb_build_object('value', paper_id, 'label', concat_ws(' · ', title, year, session, subject_name)) order by title, year, paper_id), '[]'::jsonb)
      from (select distinct paper_id, title, year, session, subject_name from entries where nullif(p_subject, '') is null or subject_id = p_subject) x),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
      'entryId', id, 'nickname', display_nickname, 'nicknameFrozen', nickname_frozen,
      'nicknameRedacted', display_redacted, 'score', percentage,
      'paperTitle', title, 'year', year, 'session', session, 'subjectName', subject_name, 'cohortVersion', version_number,
      'excluded', excluded, 'withdrawn', hidden_by_withdrawal,
      'visibility', visibility, 'attemptStatus', attempt_status
    ) order by recorded_at desc, id), '[]'::jsonb) from page)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.admin_ranking_queue_filtered(text,text,text,text,text,integer) from public, anon;
grant execute on function public.admin_ranking_queue_filtered(text,text,text,text,text,integer) to authenticated;
