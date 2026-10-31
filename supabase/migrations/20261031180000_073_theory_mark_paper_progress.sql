-- 073 Mark paper progress (read-only), student result views, and subject paper meta.
-- Does not rewrite 071/072 scoring or release rules.

-- ---------------------------------------------------------------------------
-- Admin progress (active marking > queue; finishing while release settles)
-- ---------------------------------------------------------------------------

create or replace function public.admin_theory_mark_paper_progress(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.exam_attempts%rowtype;
  v_assessment public.theory_assessments%rowtype;
  v_waiting integer := 0;
  v_marking integer := 0;
  v_completed integer := 0;
  v_attention integer := 0;
  v_selected integer := 0;
  v_phase text;
  v_questions jsonb := '[]'::jsonb;
  v_row record;
  v_job record;
  v_marks jsonb;
  v_comment text;
  v_cap integer;
  v_today integer;
  v_daily_cap boolean := false;
  v_structure numeric;
  v_issues jsonb := '[]'::jsonb;
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    raise exception 'AUTO_MARK_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_assessment from public.theory_assessments where attempt_id = p_attempt_id;
  v_structure := public.theory_paper_structure_maximum(p_attempt_id);
  v_issues := public.theory_assessment_issues(p_attempt_id);

  for v_row in
    select aq.id, aq.display_order, aq.maximum_marks
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    v_selected := v_selected + 1;
    select job.status, job.awarded_total, job.maximum_total, job.review_reason
      into v_job
    from public.theory_auto_jobs job
    where job.attempt_question_id = v_row.id
      and job.status is distinct from 'superseded'
    order by job.updated_at desc
    limit 1;

    select coalesce(jsonb_object_agg(m.node_key, m.marks_awarded), '{}'::jsonb)
      into v_marks
    from public.theory_assessment_marks m
    where m.attempt_question_id = v_row.id;
    select c.comment into v_comment
    from public.theory_assessment_questions c
    where c.attempt_question_id = v_row.id;

    if v_job.status is null then
      v_attention := v_attention + 1;
    elsif v_job.status = 'queued' then
      v_waiting := v_waiting + 1;
    elsif v_job.status in ('leased', 'dispatched') then
      v_marking := v_marking + 1;
    elsif v_job.status in ('successful', 'resolved_manual') then
      v_completed := v_completed + 1;
    else
      v_attention := v_attention + 1;
    end if;

    v_questions := v_questions || jsonb_build_array(jsonb_build_object(
      'attemptQuestionId', v_row.id,
      'displayOrder', v_row.display_order,
      'jobStatus', v_job.status,
      'reviewReason', v_job.review_reason,
      'awarded', coalesce(v_job.awarded_total, (
        select sum(m.marks_awarded) from public.theory_assessment_marks m where m.attempt_question_id = v_row.id
      )),
      'maximum', coalesce(v_job.maximum_total, v_row.maximum_marks),
      'marks', coalesce(v_marks, '{}'::jsonb),
      'comment', coalesce(v_comment, '')
    ));
  end loop;

  select daily_cap into v_cap from public.theory_auto_settings where id = true;
  -- Cap blocks starting queued work; keep the flag visible even while another answer is processing.
  if v_cap is not null and v_waiting > 0 then
    select count(*)::integer into v_today
    from public.theory_auto_operations
    where dispatched_at >= date_trunc('day', clock_timestamp());
    v_daily_cap := v_today >= v_cap;
  end if;

  -- Priority: marked > active marking > finishing > daily cap (queued-only) > waiting > attention.
  -- Active processing must not be hidden behind waiting or daily_cap.
  if v_assessment.status = 'marked' then
    v_phase := 'marked';
  elsif v_marking > 0 then
    v_phase := 'marking';
  elsif v_selected > 0 and v_completed = v_selected and v_attention = 0 then
    v_phase := 'finishing';
  elsif v_daily_cap and v_waiting > 0 then
    v_phase := 'daily_cap';
  elsif v_waiting > 0 then
    v_phase := 'waiting';
  elsif v_attention > 0 then
    v_phase := 'needs_attention';
  elsif v_completed > 0 then
    v_phase := 'finishing';
  else
    v_phase := 'needs_attention';
  end if;

  return jsonb_build_object(
    'attemptId', p_attempt_id,
    'phase', v_phase,
    'waiting', v_waiting,
    'marking', v_marking,
    'completed', v_completed,
    'needsAttention', v_attention,
    'selected', v_selected,
    'dailyCapReached', v_daily_cap,
    'structureMaximum', v_structure,
    'assessment', case when v_assessment.attempt_id is null then null else jsonb_build_object(
      'status', v_assessment.status,
      'revision', v_assessment.revision,
      'awardedTotal', v_assessment.awarded_total,
      'maximumTotal', v_assessment.maximum_total,
      'percentage', v_assessment.percentage,
      'assessedAt', v_assessment.assessed_at
    ) end,
    'questions', v_questions,
    'issues', v_issues
  );
end;
$$;

revoke all on function public.admin_theory_mark_paper_progress(uuid) from public, anon;
grant execute on function public.admin_theory_mark_paper_progress(uuid) to authenticated;

-- Lightweight queue snapshot for admin list auto-refresh (same permission).
create or replace function public.admin_theory_marking_queue_snapshot(
  p_subject_id uuid default null,
  p_paper_id uuid default null,
  p_status text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.admin_has_permission('assessments.mark') then
    raise exception 'AUTO_MARK_FORBIDDEN' using errcode = '42501';
  end if;
  -- Reuse the existing queue loader shape via admin_theory_marking_queue when present.
  return public.admin_theory_marking_queue(p_subject_id, p_paper_id, p_status, p_limit, p_offset);
end;
$$;

revoke all on function public.admin_theory_marking_queue_snapshot(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_theory_marking_queue_snapshot(uuid, uuid, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Student unread theory/objective released results (one viewed system)
-- ---------------------------------------------------------------------------

create table if not exists public.student_result_views (
  student_id uuid not null references public.profiles (id) on delete cascade,
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  viewed_at timestamptz not null default clock_timestamp(),
  primary key (student_id, attempt_id)
);

create index if not exists student_result_views_student_idx
  on public.student_result_views (student_id, viewed_at desc);

alter table public.student_result_views enable row level security;
revoke all on table public.student_result_views from public, anon, authenticated;
-- Access only through security-definer RPCs below.

create or replace function public.student_mark_result_viewed(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_attempt public.exam_attempts%rowtype;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Only count released results: objective scored attempts or marked theory assessments.
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    if not exists (
      select 1 from public.theory_assessments ta
      where ta.attempt_id = p_attempt_id and ta.status = 'marked'
    ) then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  else
    if v_attempt.status not in ('submitted', 'auto_submitted') or v_attempt.objective_score is null then
      raise exception 'ASSESSMENT_INCOMPLETE' using errcode = 'P0001';
    end if;
  end if;

  insert into public.student_result_views (student_id, attempt_id, viewed_at)
  values (v_uid, p_attempt_id, clock_timestamp())
  on conflict (student_id, attempt_id) do update set viewed_at = excluded.viewed_at;

  return jsonb_build_object('ok', true, 'attemptId', p_attempt_id);
end;
$$;

revoke all on function public.student_mark_result_viewed(uuid) from public, anon;
grant execute on function public.student_mark_result_viewed(uuid) to authenticated;

create or replace function public.student_unread_result_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_count integer := 0;
begin
  select count(*)::integer into v_count
  from public.exam_attempts ea
  where ea.student_id = v_uid
    and ea.learning_mode = 'past_paper'
    and ea.status in ('submitted', 'auto_submitted')
    and not exists (
      select 1 from public.student_result_views v
      where v.student_id = v_uid and v.attempt_id = ea.id
    )
    and (
      (
        coalesce(ea.practice_setup ->> 'questionType', '') = 'theory'
        and exists (
          select 1 from public.theory_assessments ta
          where ta.attempt_id = ea.id and ta.status = 'marked'
        )
      )
      or (
        coalesce(ea.practice_setup ->> 'questionType', '') is distinct from 'theory'
        and ea.objective_score is not null
      )
    );
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.student_unread_result_count() from public, anon;
grant execute on function public.student_unread_result_count() to authenticated;

create or replace function public.student_subject_recent_results(p_subject_id uuid, p_limit integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_learning_active_student();
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
begin
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'results', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'results', coalesce((
      select jsonb_agg(row_to_json(listed)::jsonb)
      from (
        select
          ea.id as "attemptId",
          nullif(ea.paper_snapshot ->> 'title', '') as title,
          case
            when (ea.paper_snapshot ->> 'year') ~ '^[0-9]+$' then (ea.paper_snapshot ->> 'year')::integer
            else null
          end as year,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then 'theory'
            else 'objective'
          end as "paperType",
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.awarded_total
            else ea.objective_score
          end as awarded,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.maximum_total
            else ea.maximum_score
          end as maximum,
          case
            when coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' then ta.percentage
            else ea.percentage
          end as percentage,
          coalesce(ta.assessed_at, ea.submitted_at) as "releasedAt",
          (v.attempt_id is null) as unread
        from public.exam_attempts ea
        left join public.theory_assessments ta on ta.attempt_id = ea.id and ta.status = 'marked'
        left join public.student_result_views v on v.student_id = v_uid and v.attempt_id = ea.id
        where ea.student_id = v_uid
          and ea.subject_id = p_subject_id
          and ea.learning_mode = 'past_paper'
          and ea.status in ('submitted', 'auto_submitted')
          and (
            (coalesce(ea.practice_setup ->> 'questionType', '') = 'theory' and ta.attempt_id is not null)
            or (coalesce(ea.practice_setup ->> 'questionType', '') is distinct from 'theory' and ea.objective_score is not null)
          )
        order by coalesce(ta.assessed_at, ea.submitted_at) desc nulls last
        limit v_limit
      ) listed
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.student_subject_recent_results(uuid, integer) from public, anon;
grant execute on function public.student_subject_recent_results(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Subject papers: selection requirement + total marks from paper config
-- ---------------------------------------------------------------------------

create or replace function public.student_subject_papers(p_subject_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_reason text;
  v_count integer;
  v_answer_count integer;
  v_total_marks numeric;
  v_rule text;
  v_config jsonb;
  v_additional integer;
  v_required_ids text[];
  v_pool_min numeric;
  v_pool_max numeric;
  v_req_sum numeric;
begin
  v_uid := public.student_learning_active_student();
  if not exists (select 1 from public.subjects s where s.id = p_subject_id and s.is_active) then
    return jsonb_build_object('subjectId', p_subject_id, 'entitled', public.has_active_entitlement(v_uid), 'papers', '[]'::jsonb);
  end if;

  for v_row in
    select p.id, p.title, p.year, p.paper_type, p.duration_minutes, p.instructions, p.paper_number,
           p.question_selection_rule, coalesce(p.question_selection_config, '{}'::jsonb) as question_selection_config
    from public.exam_papers p
    where p.subject_id = p_subject_id
      and p.status = 'published'
    order by p.year desc nulls last, p.paper_number nulls last, p.created_at
  loop
    v_reason := public.student_past_paper_reason(v_row.id);
    select count(*)::integer into v_count from public.exam_paper_questions epq where epq.paper_id = v_row.id;
    v_rule := coalesce(v_row.question_selection_rule, 'answer_all');
    v_config := v_row.question_selection_config;
    v_answer_count := v_count;
    v_total_marks := null;
    v_additional := null;
    v_required_ids := '{}'::text[];

    if v_row.paper_type = 'theory' then
      if v_rule in ('answer_all', '') then
        select coalesce(sum(epq.marks), 0) into v_total_marks
        from public.exam_paper_questions epq where epq.paper_id = v_row.id;
        v_answer_count := v_count;
      elsif v_rule = 'answer_any' then
        begin
          v_answer_count := nullif(v_config ->> 'count', '')::integer;
        exception when invalid_text_representation then
          v_answer_count := null;
        end;
        select min(epq.marks), max(epq.marks) into v_pool_min, v_pool_max
        from public.exam_paper_questions epq where epq.paper_id = v_row.id and epq.marks is not null;
        if v_answer_count is not null and v_pool_min is not null and v_pool_min = v_pool_max then
          v_total_marks := v_answer_count * v_pool_min;
        else
          v_total_marks := null;
        end if;
      elsif v_rule = 'required_plus_any' then
        begin
          v_additional := nullif(v_config ->> 'additionalCount', '')::integer;
        exception when invalid_text_representation then
          v_additional := null;
        end;
        select coalesce(array_agg(value), '{}'::text[])
          into v_required_ids
        from jsonb_array_elements_text(coalesce(v_config -> 'requiredQuestionIds', '[]'::jsonb)) as value;
        if v_additional is not null then
          v_answer_count := coalesce(array_length(v_required_ids, 1), 0) + v_additional;
          select coalesce(sum(epq.marks), 0) into v_req_sum
          from public.exam_paper_questions epq
          where epq.paper_id = v_row.id and epq.question_id::text = any (v_required_ids);
          select min(epq.marks), max(epq.marks) into v_pool_min, v_pool_max
          from public.exam_paper_questions epq
          where epq.paper_id = v_row.id
            and epq.question_id::text <> all (v_required_ids)
            and epq.marks is not null;
          if v_additional = 0 then
            v_total_marks := nullif(v_req_sum, 0);
          elsif v_pool_min is not null and v_pool_min = v_pool_max then
            v_total_marks := v_req_sum + (v_additional * v_pool_min);
          else
            v_total_marks := null;
          end if;
        else
          v_answer_count := null;
          v_total_marks := null;
        end if;
      end if;
    else
      v_answer_count := v_count;
      v_total_marks := v_count;
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'title', v_row.title,
      'year', v_row.year,
      'paperType', v_row.paper_type,
      'paperNumber', v_row.paper_number,
      'durationMinutes', v_row.duration_minutes,
      'instructions', v_row.instructions,
      'questionCount', v_count,
      'answerCount', v_answer_count,
      'totalMarks', v_total_marks,
      'questionSelectionRule', v_rule,
      'startable', v_reason is null,
      'reason', v_reason
    ));
  end loop;

  return jsonb_build_object(
    'subjectId', p_subject_id,
    'entitled', public.has_active_entitlement(v_uid),
    'papers', v_items
  );
end;
$$;

revoke all on function public.student_subject_papers(uuid) from public, anon;
grant execute on function public.student_subject_papers(uuid) to authenticated;
