-- Academic rankings overview for the refined student Dashboard and Rankings pages.
-- Does not edit 050. Adds a papers list and overview facts derived from existing entries.

create or replace function public.ranking_papers_json(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'entryId', x.entry_id,
    'paperId', x.paper_id,
    'subjectSlug', x.subject_slug,
    'subjectName', x.subject_name,
    'title', x.title,
    'year', x.year,
    'cohortId', x.cohort_id,
    'version', x.version,
    'versionCount', x.version_count,
    'durationMinutes', x.duration_minutes,
    'questionCount', x.question_count,
    'score', x.score,
    'participants', x.participants,
    'average', x.average,
    'ready', x.ready,
    'rank', x.rank,
    'topPercent', x.top_percent,
    'visibility', x.visibility
  ) order by x.recorded_at desc, x.entry_id), '[]'::jsonb)
    into v_rows
  from (
    select
      e.id as entry_id,
      e.exam_paper_id as paper_id,
      s.slug as subject_slug,
      s.name as subject_name,
      p.title,
      p.year,
      e.cohort_id,
      c.version_number as version,
      (select count(*)::integer from public.ranking_cohorts rc where rc.exam_paper_id = e.exam_paper_id) as version_count,
      c.duration_minutes,
      c.question_count,
      e.percentage as score,
      pub.participants,
      pub.average,
      pub.ready,
      case when pub.ready and pub.visibility = 'visible' then 1 + pub.higher else null end as rank,
      case when pub.ready and pub.visibility = 'visible'
        then ceil((100.0 * pub.at_least) / nullif(pub.participants, 0))::integer
        else null end as top_percent,
      pub.visibility,
      e.recorded_at
    from public.ranking_entries e
    join public.exam_papers p on p.id = e.exam_paper_id
    join public.subjects s on s.id = p.subject_id
    join public.ranking_cohorts c on c.id = e.cohort_id
    cross join lateral (
      select
        count(*)::integer as participants,
        avg(r.percentage) as average,
        count(*) >= 5 as ready,
        public.ranking_entry_visibility(e.id) as visibility,
        count(*) filter (where r.percentage > e.percentage)::integer as higher,
        count(*) filter (where r.percentage >= e.percentage)::integer as at_least
      from public.ranking_public_rows(e.cohort_id) r
    ) pub
    where e.student_id = p_student_id
  ) x;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.ranking_papers_json(uuid) from public, anon, authenticated;

create or replace function public.ranking_overview_json(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_part jsonb := public.ranking_participation_json(p_student_id);
  v_count integer := 0;
  v_best jsonb := null;
begin
  select count(*)::integer into v_count
  from public.ranking_entries
  where student_id = p_student_id;

  select jsonb_build_object(
    'rank', x.rank_value,
    'topPercent', case when x.ready and x.visibility = 'visible'
      then ceil((100.0 * x.at_least) / nullif(x.participants, 0))::integer else null end,
    'participants', x.participants,
    'paperId', x.paper_id,
    'subjectSlug', x.subject_slug,
    'subjectName', x.subject_name,
    'title', x.title,
    'year', x.year,
    'cohortId', x.cohort_id,
    'score', x.score
  )
  into v_best
  from (
    select
      e.exam_paper_id as paper_id,
      s.slug as subject_slug,
      s.name as subject_name,
      p.title,
      p.year,
      e.cohort_id,
      e.percentage as score,
      pub.participants,
      pub.ready,
      pub.visibility,
      pub.higher,
      pub.at_least,
      case when pub.ready and pub.visibility = 'visible' then 1 + pub.higher else null end as rank_value
    from public.ranking_entries e
    join public.exam_papers p on p.id = e.exam_paper_id
    join public.subjects s on s.id = p.subject_id
    cross join lateral (
      select
        count(*)::integer as participants,
        count(*) >= 5 as ready,
        public.ranking_entry_visibility(e.id) as visibility,
        count(*) filter (where r.percentage > e.percentage)::integer as higher,
        count(*) filter (where r.percentage >= e.percentage)::integer as at_least
      from public.ranking_public_rows(e.cohort_id) r
    ) pub
    where e.student_id = p_student_id
  ) x
  where x.rank_value is not null
  order by x.rank_value asc, x.participants desc, x.score desc
  limit 1;

  return jsonb_build_object(
    'papersRanked', v_count,
    'nickname', v_part -> 'nickname',
    'participate', coalesce((v_part ->> 'participate')::boolean, false),
    'withdrawn', coalesce((v_part ->> 'withdrawn')::boolean, false),
    'best', v_best
  );
end;
$$;

revoke all on function public.ranking_overview_json(uuid) from public, anon, authenticated;

create or replace function public.student_ranking_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
begin
  perform public.ranking_reconcile_owner();
  return jsonb_build_object(
    'participation', public.ranking_participation_json(v_uid),
    'recent', public.ranking_recent_json(v_uid),
    'overview', public.ranking_overview_json(v_uid),
    'papers', public.ranking_papers_json(v_uid)
  );
end;
$$;

create or replace function public.student_ranking_page(
  p_subject_slug text default null,
  p_paper_id uuid default null,
  p_cohort_id uuid default null,
  p_page integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 50);
  v_paper public.exam_papers%rowtype;
  v_subject public.subjects%rowtype;
  v_cohort public.ranking_cohorts%rowtype;
  v_entry public.ranking_entries%rowtype;
  v_participants integer := 0;
  v_average numeric;
  v_versions integer := 0;
  v_visibility text;
  v_higher integer := 0;
  v_at_least integer := 0;
  v_ready boolean := false;
  v_rows jsonb := '[]'::jsonb;
  v_podium jsonb := '[]'::jsonb;
  v_you jsonb := null;
  v_filters jsonb;
  v_allowed boolean := false;
  v_recent jsonb;
  v_pick uuid;
begin
  perform public.ranking_reconcile_owner();
  v_filters := public.ranking_filters_json();
  v_recent := public.ranking_recent_json(v_uid);

  -- Prefer the caller's paper. Otherwise open the latest personal board, then any published cohort paper.
  if p_paper_id is null then
    if v_recent is not null and (v_recent ->> 'paperId') is not null then
      v_pick := (v_recent ->> 'paperId')::uuid;
      if p_subject_slug is not null and btrim(p_subject_slug) <> ''
         and (v_recent ->> 'subjectSlug') is distinct from btrim(p_subject_slug) then
        v_pick := null;
      end if;
    end if;
    if v_pick is null then
      select p.id into v_pick
      from public.exam_papers p
      join public.subjects s on s.id = p.subject_id
      where exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = p.id)
        and (p_subject_slug is null or btrim(p_subject_slug) = '' or s.slug = btrim(p_subject_slug))
      order by p.year desc nulls last, p.updated_at desc, p.id
      limit 1;
    end if;
    p_paper_id := v_pick;
  end if;

  if p_paper_id is not null then
    select * into v_paper from public.exam_papers where id = p_paper_id;
    if found then
      select * into v_subject from public.subjects where id = v_paper.subject_id;
      v_allowed := (v_paper.status = 'published' and v_paper.paper_type = 'objective' and v_subject.is_active)
        or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = v_paper.id);
      if p_subject_slug is not null and btrim(p_subject_slug) <> '' and v_subject.slug is distinct from btrim(p_subject_slug) then
        v_allowed := false;
      end if;
    end if;
  end if;

  if v_allowed then
    select count(*)::integer into v_versions from public.ranking_cohorts where exam_paper_id = v_paper.id;
    if p_cohort_id is not null then
      select * into v_cohort from public.ranking_cohorts where id = p_cohort_id and exam_paper_id = v_paper.id;
    end if;
    if v_cohort.id is null then
      select * into v_cohort
      from public.ranking_cohorts
      where exam_paper_id = v_paper.id
      order by version_number desc
      limit 1;
    end if;

    if v_cohort.id is not null then
      select count(*)::integer, avg(percentage)
        into v_participants, v_average
      from public.ranking_public_rows(v_cohort.id);
      v_ready := v_participants >= 5;

      if v_ready then
        select coalesce(jsonb_agg(jsonb_build_object(
          'entryId', id,
          'nickname', case when display_redacted then null else display_nickname end,
          'nicknameRedacted', display_redacted,
          'rank', place,
          'score', percentage,
          'isYou', is_you
        ) order by percentage desc, id), '[]'::jsonb)
        into v_rows
        from (
          select id, display_nickname, display_redacted, percentage, place, is_you
          from (
            select id, display_nickname, display_redacted, percentage,
                   rank() over (order by percentage desc) as place,
                   student_id = v_uid as is_you
            from public.ranking_public_rows(v_cohort.id)
          ) ranked
          order by percentage desc, id
          limit 20 offset (v_page - 1) * 20
        ) page;
      end if;

      if v_ready then
        select coalesce(jsonb_agg(jsonb_build_object(
          'rank', place,
          'more', greatest(members - least(members, 8), 0),
          'entries', entries
        ) order by place), '[]'::jsonb)
        into v_podium
        from (
          select g.place,
                 g.members,
                 coalesce((
                   select jsonb_agg(jsonb_build_object(
                     'entryId', slice.id,
                     'nickname', case when slice.display_redacted then null else slice.display_nickname end,
                     'nicknameRedacted', slice.display_redacted,
                     'rank', slice.place,
                     'score', slice.percentage,
                     'isYou', slice.is_you
                   ) order by slice.id)
                   from (
                     select r.id, r.display_nickname, r.display_redacted, r.percentage, r.place, r.is_you
                     from (
                       select id, percentage, display_nickname, display_redacted,
                              rank() over (order by percentage desc) as place,
                              student_id = v_uid as is_you
                       from public.ranking_public_rows(v_cohort.id)
                     ) r
                     where r.place = g.place
                     order by r.id
                     limit 8
                   ) slice
                 ), '[]'::jsonb) as entries
          from (
            select place, count(*)::integer as members
            from (
              select rank() over (order by percentage desc) as place
              from public.ranking_public_rows(v_cohort.id)
            ) places
            where place <= 3
            group by place
          ) g
        ) podium;
      end if;
    end if;

    select * into v_entry
    from public.ranking_entries
    where student_id = v_uid and exam_paper_id = v_paper.id;

    if found then
      v_visibility := public.ranking_entry_visibility(v_entry.id);
      if v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready then
        select count(*) filter (where percentage > v_entry.percentage)::integer,
               count(*) filter (where percentage >= v_entry.percentage)::integer
          into v_higher, v_at_least
        from public.ranking_public_rows(v_cohort.id);
      end if;
      v_you := jsonb_build_object(
        'entryId', v_entry.id,
        'nickname', case when v_entry.display_redacted then null else v_entry.display_nickname end,
        'nicknameRedacted', v_entry.display_redacted,
        'score', v_entry.percentage,
        'rank', case
          when v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready
          then 1 + v_higher else null end,
        'topPercent', case
          when v_cohort.id is not null and v_entry.cohort_id = v_cohort.id and v_visibility = 'visible' and v_ready
          then ceil((100.0 * v_at_least) / v_participants)::integer else null end,
        'participants', v_participants,
        'average', v_average,
        'ready', v_ready and v_visibility = 'visible' and v_cohort.id is not null and v_entry.cohort_id = v_cohort.id,
        'visibility', v_visibility,
        'cohortId', v_entry.cohort_id,
        'version', (select version_number from public.ranking_cohorts where id = v_entry.cohort_id),
        'onThisCohort', v_cohort.id is not null and v_entry.cohort_id = v_cohort.id
      );
    end if;
  end if;

  return jsonb_build_object(
    'participation', public.ranking_participation_json(v_uid),
    'filters', v_filters,
    'recent', v_recent,
    'overview', public.ranking_overview_json(v_uid),
    'papers', public.ranking_papers_json(v_uid),
    'board', case when v_allowed then jsonb_build_object(
      'paperId', v_paper.id,
      'subjectSlug', v_subject.slug,
      'subjectName', v_subject.name,
      'title', v_paper.title,
      'year', v_paper.year,
      'cohortId', v_cohort.id,
      'version', v_cohort.version_number,
      'versionCount', v_versions,
      'durationMinutes', coalesce(v_cohort.duration_minutes, v_paper.duration_minutes),
      'questionCount', coalesce(v_cohort.question_count, (
        select count(*)::integer from public.exam_paper_questions q where q.paper_id = v_paper.id
      )),
      'participants', v_participants,
      'average', v_average,
      'ready', v_ready,
      'page', v_page,
      'pageSize', 20,
      'total', v_participants,
      'podium', v_podium,
      'rows', v_rows,
      'you', v_you
    ) else null end
  );
end;
$$;
