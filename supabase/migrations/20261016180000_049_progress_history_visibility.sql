-- 049: Hide/restore is a display preference for Progress attempt history.
-- Does not delete attempts, answers, assessments or audit rows.
-- Does not change progress statistics, weak-topic evidence or revision completion.
-- Applied migrations are not edited. student_progress_history(text, uuid, integer, integer)
-- stays callable and now excludes hidden rows. The five-argument overload selects
-- the visible list (false) or the hidden list (true).

create table if not exists public.student_progress_hidden_attempts (
  student_id uuid not null references public.profiles (id) on delete cascade,
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  hidden_at timestamptz not null default clock_timestamp(),
  primary key (student_id, attempt_id)
);

create index if not exists student_progress_hidden_attempts_student_idx
  on public.student_progress_hidden_attempts (student_id, hidden_at desc);

alter table public.student_progress_hidden_attempts enable row level security;

drop policy if exists student_progress_hidden_attempts_select_own on public.student_progress_hidden_attempts;
create policy student_progress_hidden_attempts_select_own
  on public.student_progress_hidden_attempts
  for select
  to authenticated
  using (student_id = auth.uid());

revoke all on table public.student_progress_hidden_attempts from public, anon, authenticated;
grant select on table public.student_progress_hidden_attempts to authenticated;

create or replace function public.student_progress_history(
  p_mode text,
  p_subject_id uuid,
  p_limit integer,
  p_offset integer,
  p_hidden boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_mode text := nullif(trim(coalesce(p_mode, 'all')), '');
  v_limit integer;
  v_offset integer;
  v_hidden boolean := coalesce(p_hidden, false);
  v_out jsonb;
begin
  if v_mode is null or v_mode = 'all' then
    v_mode := null;
  elsif v_mode not in ('learn', 'past_paper', 'mock_instant', 'mock_end') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_limit is null then
    v_limit := 5;
  elsif p_limit between 1 and 20 then
    v_limit := p_limit;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;
  if p_offset is null then
    v_offset := 0;
  elsif p_offset between 0 and 100000 then
    v_offset := p_offset;
  else
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  with rows as (
    select
      a.id,
      a.subject_id,
      s.name as subject_name,
      s.slug as subject_slug,
      a.learning_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'instant'
        when a.learning_mode = 'mock' then 'end'
        else null
      end as feedback_mode,
      case
        when a.learning_mode = 'mock' and coalesce(a.practice_setup ->> 'feedbackMode', 'end') = 'instant' then 'mock_instant'
        when a.learning_mode = 'mock' then 'mock_end'
        when a.learning_mode = 'past_paper' then 'past_paper'
        else 'learn'
      end as delivery,
      a.submitted_at,
      coalesce(a.practice_setup ->> 'questionType', '') = 'theory' as theory,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then a.percentage
        when ta.status = 'marked' then ta.percentage
        else null
      end as percentage,
      case
        when coalesce(a.practice_setup ->> 'questionType', '') <> 'theory' then null
        when ta.status = 'marked' then 'marked'
        else 'awaiting'
      end as assessment_status
    from public.exam_attempts a
    join public.subjects s on s.id = a.subject_id
    left join public.theory_assessments ta on ta.attempt_id = a.id
    where a.student_id = v_uid
      and a.status in ('submitted', 'auto_submitted')
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (
        case
          when v_hidden then exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
          else not exists (
            select 1
            from public.student_progress_hidden_attempts h
            where h.student_id = v_uid and h.attempt_id = a.id
          )
        end
      )
  ),
  filtered as (
    select * from rows where v_mode is null or delivery = v_mode
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'limit', v_limit,
    'offset', v_offset,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'subjectId', subject_id,
        'subjectName', subject_name,
        'subjectSlug', subject_slug,
        'learningMode', learning_mode,
        'feedbackMode', feedback_mode,
        'submittedAt', submitted_at,
        'percentage', percentage,
        'questionType', case when theory then 'theory' else 'objective' end,
        'assessmentStatus', assessment_status
      ) order by submitted_at desc, id desc)
      from (
        select * from filtered
        order by submitted_at desc, id desc
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

create or replace function public.student_progress_history(
  p_mode text default 'all',
  p_subject_id uuid default null,
  p_limit integer default 5,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.student_progress_history(p_mode, p_subject_id, p_limit, p_offset, false);
end;
$$;

create or replace function public.student_set_progress_history_hidden(
  p_attempt_id uuid,
  p_hidden boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.student_progress_actor();
  v_owner uuid;
  v_status text;
begin
  if p_attempt_id is null or p_hidden is null then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  perform set_config('lock_timeout', '3s', true);

  select a.student_id, a.status into v_owner, v_status
  from public.exam_attempts a
  where a.id = p_attempt_id;

  if not found or v_owner is distinct from v_uid then
    raise exception 'PROGRESS_FORBIDDEN' using errcode = '42501';
  end if;

  if v_status not in ('submitted', 'auto_submitted') then
    raise exception 'PROGRESS_BAD_REQUEST' using errcode = '22023';
  end if;

  if p_hidden then
    insert into public.student_progress_hidden_attempts (student_id, attempt_id)
    values (v_uid, p_attempt_id)
    on conflict (student_id, attempt_id) do nothing;
  else
    delete from public.student_progress_hidden_attempts
    where student_id = v_uid and attempt_id = p_attempt_id;
  end if;

  return jsonb_build_object('status', 'ok', 'hidden', p_hidden, 'attemptId', p_attempt_id);
exception
  when lock_not_available then
    raise exception 'PROGRESS_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_progress_history(text, uuid, integer, integer, boolean) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer, boolean) to authenticated;

revoke all on function public.student_progress_history(text, uuid, integer, integer) from public, anon;
grant execute on function public.student_progress_history(text, uuid, integer, integer) to authenticated;

revoke all on function public.student_set_progress_history_hidden(uuid, boolean) from public, anon;
grant execute on function public.student_set_progress_history_hidden(uuid, boolean) to authenticated;

comment on table public.student_progress_hidden_attempts is
  'Display preference only. Hiding an attempt does not delete it or change scores, evidence or access.';

comment on function public.student_progress_history(text, uuid, integer, integer, boolean) is
  'Active student only. One page of that student''s completed attempts. p_hidden selects the hidden list. No answer keys. Statistics are unchanged.';

comment on function public.student_set_progress_history_hidden(uuid, boolean) is
  'Active student only. Owns the attempt. Writes a display preference and never deletes the attempt.';
