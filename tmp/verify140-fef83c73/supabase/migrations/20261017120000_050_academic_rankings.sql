-- 050: Academic rankings for completed objective Past Papers.
-- Applied migrations are unchanged. Weekly activity, streaks, XP and rewards are not part of this migration.
--
-- Rules enforced here, not by the client:
-- * Only a completed objective Past Paper can rank. Learn, Mock and theory never do.
-- * Consent, nickname and competitive conditions are frozen when the attempt starts.
--   Turning rankings on later cannot make that attempt eligible. Attempts that started
--   before ranking_settings.launch_at are never eligible.
-- * The earliest eligible completion per student per paper owns the ranking entry.
--   A later recording cannot keep the slot if an earlier eligible completion exists.
--   Exclusion does not promote a later score.
-- * A cohort is the frozen question membership and content, the objective scoring rule,
--   and the configured duration. The same paper id with different conditions is a new cohort.
-- * Rank uses exam_attempts.percentage (the existing 2 d.p. score). Equal scores share a
--   competition rank. Completion time is not a rank.
-- * Ranks and "Top X%" are returned only when at least five entries are publicly visible.
-- * Withdrawal is recorded on last_withdrawal_at and is not cleared by joining again.
--   An attempt that started at or before that time stays hidden. Rejoining does not
--   unhide entries or free the first-attempt slot.
-- * Inactive profiles, pending deletion and attempts that are no longer submitted/auto-submitted
--   leave the public board. Admin exclusion is a ranking decision, not a change to the exam score.
-- * Recording runs after scoring and swallows its own errors so a ranking failure cannot
--   roll back the submitted attempt. student_reconcile_ranking retries that record.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('rankings.moderate', '{students.view}', true, 24)
on conflict (key) do update
set requires = excluded.requires,
    delegable = excluded.delegable,
    sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

create table public.ranking_settings (
  singleton boolean primary key default true check (singleton),
  launch_at timestamptz not null,
  minimum_participants integer not null default 5 check (minimum_participants = 5)
);

insert into public.ranking_settings (singleton, launch_at)
values (true, clock_timestamp());

comment on table public.ranking_settings is
  'One row. launch_at is the cutoff for competitive attempts. minimum_participants stays 5.';

create table public.student_ranking_participation (
  student_id uuid primary key references public.profiles (id) on delete restrict,
  participate boolean not null default false,
  nickname text,
  withdrawn_at timestamptz,
  last_withdrawal_at timestamptz,
  updated_at timestamptz not null default now(),
  check (nickname is null or char_length(trim(nickname)) between 2 and 20),
  check (participate = false or (withdrawn_at is null and nickname is not null))
);

comment on table public.student_ranking_participation is
  'The student setting read at Past Paper start. It is not applied backwards to an attempt already frozen.';
comment on column public.student_ranking_participation.withdrawn_at is
  'Set while the student is currently withdrawn. Joining again clears this and leaves last_withdrawal_at in place.';
comment on column public.student_ranking_participation.last_withdrawal_at is
  'Advanced on every withdrawal and never cleared. An attempt started at or before this time is hidden if it is recorded later.';

create table public.ranking_cohorts (
  id uuid primary key default gen_random_uuid(),
  exam_paper_id uuid not null references public.exam_papers (id) on delete restrict,
  conditions_hash text not null check (char_length(conditions_hash) = 64),
  version_number integer not null check (version_number >= 1),
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  question_count integer not null check (question_count >= 1),
  scoring_rule text not null check (char_length(scoring_rule) between 8 and 80),
  created_at timestamptz not null default now(),
  unique (exam_paper_id, conditions_hash),
  unique (exam_paper_id, version_number)
);

comment on table public.ranking_cohorts is
  'One comparable set of frozen question content, scoring rule and duration. A later paper edit starts a new version and leaves this one in place.';

create table public.ranking_entries (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  exam_paper_id uuid not null references public.exam_papers (id) on delete restrict,
  cohort_id uuid not null references public.ranking_cohorts (id) on delete restrict,
  attempt_id uuid not null references public.exam_attempts (id) on delete restrict,
  nickname_frozen text not null check (char_length(trim(nickname_frozen)) between 2 and 20),
  display_nickname text not null check (char_length(trim(display_nickname)) between 2 and 20),
  display_redacted boolean not null default false,
  percentage numeric(5, 2) not null check (percentage >= 0 and percentage <= 100),
  objective_score numeric(8, 2) not null check (objective_score >= 0),
  maximum_score numeric(8, 2) not null check (maximum_score > 0),
  hidden_by_withdrawal boolean not null default false,
  excluded_at timestamptz,
  excluded_by uuid references public.profiles (id) on delete restrict,
  exclusion_reason text,
  redacted_at timestamptz,
  redacted_by uuid references public.profiles (id) on delete restrict,
  redaction_reason text,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, exam_paper_id),
  unique (attempt_id),
  check (excluded_at is null or char_length(trim(coalesce(exclusion_reason, ''))) >= 8),
  check (display_redacted = false or char_length(trim(coalesce(redaction_reason, ''))) >= 8)
);

comment on table public.ranking_entries is
  'First eligible completion per student per paper. id is the only identifier returned to other students. nickname_frozen is provenance and is not rewritten by moderation.';
comment on column public.ranking_entries.percentage is
  'Copy of exam_attempts.percentage. Rank compares this value. It is not a further-rounded display percent.';

create index ranking_entries_cohort_score_idx
  on public.ranking_entries (cohort_id, percentage desc, id);
create index ranking_entries_student_recent_idx
  on public.ranking_entries (student_id, recorded_at desc);

alter table public.exam_attempts
  add column if not exists ranking_opt_in boolean,
  add column if not exists ranking_nickname text,
  add column if not exists ranking_conditions_hash text;

alter table public.exam_attempts
  drop constraint if exists exam_attempts_ranking_freeze_check;
alter table public.exam_attempts
  add constraint exam_attempts_ranking_freeze_check
  check (
    ranking_opt_in is distinct from true
    or (
      ranking_nickname is not null
      and char_length(trim(ranking_nickname)) between 2 and 20
      and ranking_conditions_hash is not null
      and char_length(ranking_conditions_hash) = 64
    )
  );

comment on column public.exam_attempts.ranking_opt_in is
  'Frozen at Past Paper start. Null means the attempt predates rankings. False means it started without consent. True cannot be applied later.';

alter table public.ranking_settings enable row level security;
alter table public.student_ranking_participation enable row level security;
alter table public.ranking_cohorts enable row level security;
alter table public.ranking_entries enable row level security;
revoke all on table public.ranking_settings from public, anon, authenticated;
revoke all on table public.student_ranking_participation from public, anon, authenticated;
revoke all on table public.ranking_cohorts from public, anon, authenticated;
revoke all on table public.ranking_entries from public, anon, authenticated;

drop trigger if exists ranking_participation_block_pending_deletion on public.student_ranking_participation;
create trigger ranking_participation_block_pending_deletion
  before insert or update of student_id on public.student_ranking_participation
  for each row execute function public.block_pending_student_write('student_id');

drop trigger if exists ranking_entries_block_pending_deletion on public.ranking_entries;
create trigger ranking_entries_block_pending_deletion
  before insert or update of student_id on public.ranking_entries
  for each row execute function public.block_pending_student_write('student_id');

create or replace function public.ranking_entries_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.student_id is distinct from old.student_id
     or new.exam_paper_id is distinct from old.exam_paper_id
     or new.recorded_at is distinct from old.recorded_at
  then
    raise exception 'RANKING_EVIDENCE_IMMUTABLE' using errcode = 'P0001';
  end if;
  if new.cohort_id is distinct from old.cohort_id
     or new.attempt_id is distinct from old.attempt_id
     or new.nickname_frozen is distinct from old.nickname_frozen
     or new.percentage is distinct from old.percentage
     or new.objective_score is distinct from old.objective_score
     or new.maximum_score is distinct from old.maximum_score
  then
    -- Only an earlier eligible completion may take the slot from a later one.
    if not (
      public.ranking_attempt_is_earlier(new.attempt_id, old.attempt_id)
      and public.ranking_slot_winner(old.student_id, old.exam_paper_id) = new.attempt_id
    ) then
      raise exception 'RANKING_EVIDENCE_IMMUTABLE' using errcode = 'P0001';
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists ranking_entries_protect on public.ranking_entries;
create trigger ranking_entries_protect
  before update on public.ranking_entries
  for each row execute function public.ranking_entries_protect();

revoke all on function public.ranking_entries_protect() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.ranking_set_lock_timeout()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('lock_timeout', '3s', true);
end;
$$;

revoke all on function public.ranking_set_lock_timeout() from public, anon, authenticated;

create or replace function public.ranking_actor()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'RANKING_FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

revoke all on function public.ranking_actor() from public, anon, authenticated;

create or replace function public.ranking_scoring_rule()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'objective_percentage_2dp'::text;
$$;

revoke all on function public.ranking_scoring_rule() from public, anon, authenticated;

create or replace function public.ranking_normalize_nickname(p_nickname text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(trim(coalesce(p_nickname, '')), '\s+', ' ', 'g'), '');
$$;

revoke all on function public.ranking_normalize_nickname(text) from public, anon, authenticated;

create or replace function public.ranking_nickname_problem(p_student_id uuid, p_nickname text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_nick text := public.ranking_normalize_nickname(p_nickname);
  v_name text;
  v_email text;
  v_phone text;
  v_phone_digits text;
  v_nick_digits text;
begin
  if v_nick is null or char_length(v_nick) < 2 or char_length(v_nick) > 20 then
    return 'invalid';
  end if;
  if v_nick ~ '[[:cntrl:]]' or position('@' in v_nick) > 0 or v_nick ~ '[<>/\\]' then
    return 'invalid';
  end if;

  select lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')),
         nullif(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), ''),
         lower(trim(u.email))
    into v_name, v_phone_digits, v_email
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = p_student_id;

  if v_name is not null and lower(v_nick) = v_name then
    return 'name';
  end if;
  if v_email is not null and (lower(v_nick) = v_email or lower(v_nick) = split_part(v_email, '@', 1)) then
    return 'email';
  end if;
  v_nick_digits := regexp_replace(v_nick, '\D', '', 'g');
  if v_phone_digits is not null and char_length(v_phone_digits) >= 7 and position(v_phone_digits in v_nick_digits) > 0 then
    return 'phone';
  end if;
  return null;
end;
$$;

revoke all on function public.ranking_nickname_problem(uuid, text) from public, anon, authenticated;

create or replace function public.ranking_conditions_hash(p_attempt_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_duration integer;
  v_payload jsonb;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found then
    return null;
  end if;
  v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
  if v_duration is null or v_attempt.exam_paper_id is null then
    return null;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'displayOrder', aq.display_order,
      'maximumMarks', aq.maximum_marks,
      'options', coalesce(aq.question_snapshot -> 'options', '[]'::jsonb),
      'questionId', aq.question_id,
      'questionText', aq.question_snapshot ->> 'questionText',
      'sourceNumber', aq.question_snapshot -> 'sourceNumber',
      'version', aq.question_snapshot -> 'version'
    ) order by aq.display_order, aq.id
  ), '[]'::jsonb)
  into v_payload
  from public.attempt_questions aq
  where aq.attempt_id = p_attempt_id;

  return encode(extensions.digest(convert_to((
    jsonb_build_object(
      'durationMinutes', v_duration,
      'paperId', v_attempt.exam_paper_id,
      'paperType', 'objective',
      'questions', v_payload,
      'scoringRule', public.ranking_scoring_rule()
    )
  )::text, 'UTF8'), 'sha256'), 'hex');
exception
  when others then
    return null;
end;
$$;

revoke all on function public.ranking_conditions_hash(uuid) from public, anon, authenticated;

create or replace function public.ranking_lock_student(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ranking_set_lock_timeout();
  perform pg_advisory_xact_lock(hashtext('eps-ranking-student'), hashtext(p_student_id::text));
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.ranking_lock_student(uuid) from public, anon, authenticated;

create or replace function public.ranking_freeze_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_part public.student_ranking_participation%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_problem text;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found or v_attempt.ranking_opt_in is not null then
    return;
  end if;

  if v_attempt.learning_mode is distinct from 'past_paper'
     or coalesce(v_attempt.practice_setup ->> 'questionType', '') is distinct from 'objective'
     or coalesce(v_attempt.paper_snapshot ->> 'paperType', '') is distinct from 'objective'
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  select launch_at into v_launch from public.ranking_settings where singleton;
  if v_launch is null or v_attempt.started_at < v_launch then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  begin
    perform public.ranking_set_lock_timeout();
    select * into v_part
    from public.student_ranking_participation
    where student_id = v_attempt.student_id
    for share;
  exception
    when lock_not_available then
      -- The attempt insert is still uncommitted. Raising rolls it back so the student can retry.
      raise exception 'RANKING_BUSY' using errcode = 'P0001';
  end;

  v_problem := public.ranking_nickname_problem(v_attempt.student_id, v_part.nickname);
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  if not found
     or v_part.participate is not true
     or v_part.withdrawn_at is not null
     or v_problem is not null
     or v_hash is null
  then
    update public.exam_attempts set ranking_opt_in = false where id = p_attempt_id;
    return;
  end if;

  update public.exam_attempts
  set ranking_opt_in = true,
      ranking_nickname = public.ranking_normalize_nickname(v_part.nickname),
      ranking_conditions_hash = v_hash
  where id = p_attempt_id;
end;
$$;

revoke all on function public.ranking_freeze_attempt(uuid) from public, anon, authenticated;

create or replace function public.ranking_public_rows(p_cohort_id uuid)
returns table (
  id uuid,
  student_id uuid,
  percentage numeric,
  display_nickname text,
  display_redacted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.student_id, e.percentage, e.display_nickname, e.display_redacted
  from public.ranking_entries e
  join public.profiles p on p.id = e.student_id
  join public.exam_attempts a on a.id = e.attempt_id
  where e.cohort_id = p_cohort_id
    and e.hidden_by_withdrawal = false
    and e.excluded_at is null
    and p.is_active = true
    and p.role = 'student'
    and a.status in ('submitted', 'auto_submitted')
    and a.learning_mode = 'past_paper'
    and coalesce(a.practice_setup ->> 'questionType', '') = 'objective'
    and not exists (
      select 1 from public.admin_student_deletion_requests d
      where d.student_id = e.student_id and d.status = 'pending'
    );
$$;

revoke all on function public.ranking_public_rows(uuid) from public, anon, authenticated;

create or replace function public.ranking_entry_visibility(p_entry_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entry public.ranking_entries%rowtype;
  v_profile public.profiles%rowtype;
  v_attempt public.exam_attempts%rowtype;
begin
  select * into v_entry from public.ranking_entries where id = p_entry_id;
  if not found then
    return 'missing';
  end if;
  select * into v_profile from public.profiles where id = v_entry.student_id;
  select * into v_attempt from public.exam_attempts where id = v_entry.attempt_id;
  if v_entry.hidden_by_withdrawal then
    return 'withdrawn';
  end if;
  if v_entry.excluded_at is not null then
    return 'excluded';
  end if;
  if v_profile.is_active is distinct from true or v_profile.role is distinct from 'student' then
    return 'inactive';
  end if;
  if exists (
    select 1 from public.admin_student_deletion_requests d
    where d.student_id = v_entry.student_id and d.status = 'pending'
  ) then
    return 'pending_deletion';
  end if;
  if v_attempt.status is distinct from 'submitted' and v_attempt.status is distinct from 'auto_submitted' then
    return 'attempt_closed';
  end if;
  return 'visible';
end;
$$;

revoke all on function public.ranking_entry_visibility(uuid) from public, anon, authenticated;

create or replace function public.ranking_attempt_eligible(p_attempt_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_launch timestamptz;
  v_hash text;
  v_duration integer;
  v_count integer;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id;
  if not found or v_attempt.submitted_at is null then
    return false;
  end if;
  select launch_at into v_launch from public.ranking_settings where singleton;
  v_hash := public.ranking_conditions_hash(p_attempt_id);
  v_duration := nullif(v_attempt.paper_snapshot ->> 'durationMinutes', '')::integer;
  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  return v_attempt.learning_mode = 'past_paper'
    and coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
    and coalesce(v_attempt.paper_snapshot ->> 'paperType', '') = 'objective'
    and v_attempt.status in ('submitted', 'auto_submitted')
    and v_attempt.ranking_opt_in is true
    and v_attempt.ranking_nickname is not null
    and v_attempt.ranking_conditions_hash is not null
    and v_launch is not null
    and v_attempt.started_at >= v_launch
    and v_attempt.percentage is not null
    and v_attempt.objective_score is not null
    and v_attempt.maximum_score is not null
    and v_attempt.maximum_score > 0
    and v_attempt.percentage = round((v_attempt.objective_score / v_attempt.maximum_score) * 100, 2)
    and v_hash is not null
    and v_hash = v_attempt.ranking_conditions_hash
    and v_duration is not null
    and v_count >= 1;
end;
$$;

revoke all on function public.ranking_attempt_eligible(uuid) from public, anon, authenticated;

create or replace function public.ranking_slot_winner(p_student_id uuid, p_paper_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from public.exam_attempts a
  where a.student_id = p_student_id
    and a.exam_paper_id = p_paper_id
    and public.ranking_attempt_eligible(a.id)
  order by a.submitted_at asc, a.id asc
  limit 1;
$$;

revoke all on function public.ranking_slot_winner(uuid, uuid) from public, anon, authenticated;

create or replace function public.ranking_attempt_is_earlier(p_candidate uuid, p_incumbent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.exam_attempts candidate
    join public.exam_attempts incumbent on incumbent.id = p_incumbent
    where candidate.id = p_candidate
      and (
        candidate.submitted_at < incumbent.submitted_at
        or (candidate.submitted_at = incumbent.submitted_at and candidate.id < incumbent.id)
      )
  );
$$;

revoke all on function public.ranking_attempt_is_earlier(uuid, uuid) from public, anon, authenticated;

create or replace function public.ranking_record_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_winner public.exam_attempts%rowtype;
  v_winner_id uuid;
  v_existing uuid;
  v_existing_attempt uuid;
  v_existing_hidden boolean := false;
  v_cohort uuid;
  v_version integer;
  v_duration integer;
  v_count integer;
  v_hidden boolean := false;
  v_status text;
begin
  perform public.ranking_set_lock_timeout();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  perform public.ranking_lock_student(v_attempt.student_id);

  if not public.ranking_attempt_eligible(p_attempt_id) then
    return jsonb_build_object('status', 'ineligible');
  end if;

  perform pg_advisory_xact_lock(
    hashtext('eps-ranking-slot'),
    hashtext(v_attempt.student_id::text || ':' || v_attempt.exam_paper_id::text)
  );

  v_winner_id := public.ranking_slot_winner(v_attempt.student_id, v_attempt.exam_paper_id);
  if v_winner_id is null then
    return jsonb_build_object('status', 'ineligible');
  end if;
  select * into v_winner from public.exam_attempts where id = v_winner_id;
  v_duration := nullif(v_winner.paper_snapshot ->> 'durationMinutes', '')::integer;
  select count(*)::integer into v_count from public.attempt_questions where attempt_id = v_winner.id;

  perform pg_advisory_xact_lock(hashtext('eps-ranking-cohort'), hashtext(v_winner.exam_paper_id::text));

  select id into v_cohort
  from public.ranking_cohorts
  where exam_paper_id = v_winner.exam_paper_id
    and conditions_hash = v_winner.ranking_conditions_hash;

  if v_cohort is null then
    select coalesce(max(version_number), 0) + 1 into v_version
    from public.ranking_cohorts
    where exam_paper_id = v_winner.exam_paper_id;

    insert into public.ranking_cohorts (
      exam_paper_id, conditions_hash, version_number, duration_minutes, question_count, scoring_rule
    ) values (
      v_winner.exam_paper_id, v_winner.ranking_conditions_hash, v_version, v_duration, v_count, public.ranking_scoring_rule()
    )
    on conflict (exam_paper_id, conditions_hash) do nothing
    returning id into v_cohort;

    if v_cohort is null then
      select id into v_cohort
      from public.ranking_cohorts
      where exam_paper_id = v_winner.exam_paper_id
        and conditions_hash = v_winner.ranking_conditions_hash;
    end if;
  end if;

  if v_cohort is null then
    return jsonb_build_object('status', 'ineligible');
  end if;

  select
    withdrawn_at is not null
    or (last_withdrawal_at is not null and v_winner.started_at <= last_withdrawal_at)
  into v_hidden
  from public.student_ranking_participation
  where student_id = v_winner.student_id
  for update;

  select id, attempt_id, hidden_by_withdrawal
    into v_existing, v_existing_attempt, v_existing_hidden
  from public.ranking_entries
  where student_id = v_winner.student_id and exam_paper_id = v_winner.exam_paper_id
  for update;

  if v_existing is not null and v_existing_attempt = v_winner.id then
    if coalesce(v_hidden, false) and v_existing_hidden is not true then
      update public.ranking_entries
      set hidden_by_withdrawal = true
      where id = v_existing;
    end if;
    v_status := case when p_attempt_id = v_winner.id then 'already' else 'practice' end;
    return jsonb_build_object('status', v_status, 'entryId', v_existing);
  end if;

  if v_existing is not null then
    update public.ranking_entries
    set attempt_id = v_winner.id,
        cohort_id = v_cohort,
        nickname_frozen = v_winner.ranking_nickname,
        display_nickname = case when display_redacted then display_nickname else v_winner.ranking_nickname end,
        percentage = v_winner.percentage,
        objective_score = v_winner.objective_score,
        maximum_score = v_winner.maximum_score,
        hidden_by_withdrawal = hidden_by_withdrawal or coalesce(v_hidden, false)
    where id = v_existing;
    v_status := case when p_attempt_id = v_winner.id then 'recorded' else 'practice' end;
    return jsonb_build_object('status', v_status, 'entryId', v_existing);
  end if;

  insert into public.ranking_entries (
    student_id, exam_paper_id, cohort_id, attempt_id,
    nickname_frozen, display_nickname, percentage, objective_score, maximum_score,
    hidden_by_withdrawal
  ) values (
    v_winner.student_id, v_winner.exam_paper_id, v_cohort, v_winner.id,
    v_winner.ranking_nickname, v_winner.ranking_nickname,
    v_winner.percentage, v_winner.objective_score, v_winner.maximum_score,
    coalesce(v_hidden, false)
  )
  on conflict (student_id, exam_paper_id) do nothing
  returning id into v_existing;

  if v_existing is null then
    select id, attempt_id into v_existing, v_existing_attempt
    from public.ranking_entries
    where student_id = v_winner.student_id and exam_paper_id = v_winner.exam_paper_id;
    if v_existing_attempt is distinct from v_winner.id then
      update public.ranking_entries
      set attempt_id = v_winner.id,
          cohort_id = v_cohort,
          nickname_frozen = v_winner.ranking_nickname,
          display_nickname = case when display_redacted then display_nickname else v_winner.ranking_nickname end,
          percentage = v_winner.percentage,
          objective_score = v_winner.objective_score,
          maximum_score = v_winner.maximum_score,
          hidden_by_withdrawal = hidden_by_withdrawal or coalesce(v_hidden, false)
      where id = v_existing;
    end if;
  end if;

  v_status := case when p_attempt_id = v_winner.id then 'recorded' else 'practice' end;
  return jsonb_build_object('status', v_status, 'entryId', v_existing);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
  when unique_violation then
    select id into v_existing
    from public.ranking_entries
    where student_id = v_attempt.student_id and exam_paper_id = v_attempt.exam_paper_id;
    if v_existing is not null then
      return jsonb_build_object('status', 'practice', 'entryId', v_existing);
    end if;
    return jsonb_build_object('status', 'ineligible');
end;
$$;

revoke all on function public.ranking_record_attempt(uuid) from public, anon, authenticated;

create or replace function public.ranking_try_record(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ranking_record_attempt(p_attempt_id);
exception
  when others then
    return;
end;
$$;

revoke all on function public.ranking_try_record(uuid) from public, anon, authenticated;

create or replace function public.ranking_reconcile_owner()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    return;
  end if;
  for v_id in
    select a.id
    from public.exam_attempts a
    left join public.ranking_entries e
      on e.student_id = a.student_id and e.exam_paper_id = a.exam_paper_id
    left join public.exam_attempts incumbent on incumbent.id = e.attempt_id
    where a.student_id = v_uid
      and a.learning_mode = 'past_paper'
      and a.status in ('submitted', 'auto_submitted')
      and a.ranking_opt_in is true
      and (
        e.id is null
        or (
          e.attempt_id is distinct from a.id
          and (
            a.submitted_at < incumbent.submitted_at
            or (a.submitted_at = incumbent.submitted_at and a.id < incumbent.id)
          )
        )
      )
    order by a.submitted_at, a.id
    limit 10
  loop
    perform public.ranking_try_record(v_id);
  end loop;
end;
$$;

revoke all on function public.ranking_reconcile_owner() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Past Paper start and score keep their contracts. Freeze and record are added around them.
-- ---------------------------------------------------------------------------

create or replace function public.student_start_past_paper(p_paper_id uuid, p_client_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_existing uuid;
  v_paper public.exam_papers%rowtype;
  v_reason text;
  v_started timestamptz := clock_timestamp();
  v_attempt uuid;
  v_row record;
  v_order integer := 0;
  v_ids uuid[] := '{}';
  v_ids_now uuid[] := '{}';
  v_type text;
begin
  v_uid := public.student_practice_assert_access();
  if p_client_request_id is null then
    raise exception 'PRACTICE_BAD_REQUEST' using errcode = '22023';
  end if;

  select id into v_existing
  from public.exam_attempts
  where student_id = v_uid and client_request_id = p_client_request_id;
  if v_existing is not null then
    return public.student_learning_payload(v_existing);
  end if;

  select array_agg(epq.question_id order by epq.question_id) into v_ids
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  v_ids := coalesce(v_ids, '{}'::uuid[]);
  perform 1 from public.questions where id = any(v_ids) order by id for update;
  perform 1 from public.theory_question_parts where question_id = any(v_ids) order by id for update;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'LEARNING_PAPER_UNAVAILABLE' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(epq.question_id order by epq.question_id), '{}'::uuid[])
    into v_ids_now
  from public.exam_paper_questions epq
  where epq.paper_id = p_paper_id;
  if v_ids_now is distinct from v_ids then
    raise exception 'LEARNING_PAPER_CHANGED' using errcode = 'P0001';
  end if;

  v_reason := public.student_past_paper_reason(p_paper_id);
  if v_reason is not null then
    raise exception 'LEARNING_PAPER_%', upper(v_reason) using errcode = 'P0002';
  end if;
  v_started := clock_timestamp();
  v_type := case when v_paper.paper_type = 'theory' then 'theory' else 'objective' end;

  insert into public.exam_attempts (
    student_id, subject_id, mode, learning_mode, status, client_request_id,
    started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup
  ) values (
    v_uid, v_paper.subject_id, 'practice', 'past_paper', 'in_progress', p_client_request_id,
    v_started, v_started + make_interval(mins => v_paper.duration_minutes), p_paper_id,
    jsonb_build_object(
      'paperId', v_paper.id,
      'title', v_paper.title,
      'year', v_paper.year,
      'paperType', v_paper.paper_type,
      'durationMinutes', v_paper.duration_minutes,
      'instructions', v_paper.instructions,
      'questionCount', cardinality(v_ids),
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_paper.paper_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end,
      'expectedQuestionCount', v_paper.expected_question_count
    ),
    jsonb_build_object(
      'delivery', 'past_paper',
      'feedbackMode', 'end',
      'questionType', v_type,
      'untimed', false,
      'requestedCount', cardinality(v_ids),
      'actualCount', cardinality(v_ids),
      'availableCount', cardinality(v_ids),
      'durationMinutes', v_paper.duration_minutes,
      'paperId', v_paper.id,
      'questionSelectionRule', v_paper.question_selection_rule,
      'questionSelectionConfig', case
        when v_type = 'theory' then jsonb_strip_nulls(jsonb_build_object(
          'count', nullif(v_paper.question_selection_config ->> 'count', '')::integer,
          'requiredQuestionIds', coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb),
          'additionalCount', nullif(v_paper.question_selection_config ->> 'additionalCount', '')::integer,
          'questionCount', cardinality(v_ids)
        ))
        else null
      end
    )
  )
  returning id into v_attempt;

  for v_row in
    select epq.question_id, epq.source_number, epq.marks
    from public.exam_paper_questions epq
    where epq.paper_id = p_paper_id
    order by epq.display_order
  loop
    if v_type = 'theory' then
      perform public.student_learning_capture_theory(v_attempt, v_row.question_id, v_order, v_row.source_number, v_row.marks);
    else
      perform public.student_learning_capture(v_attempt, v_row.question_id, v_order, v_row.source_number);
    end if;
    v_order := v_order + 1;
  end loop;

  if v_order is distinct from cardinality(v_ids) then
    raise exception 'PRACTICE_CAPTURE_MISMATCH' using errcode = 'P0001';
  end if;

  if v_type = 'theory' and v_paper.question_selection_rule = 'answer_any' then
    update public.attempt_questions
    set selected_for_submission = false
    where attempt_id = v_attempt;
  elsif v_type = 'theory' and v_paper.question_selection_rule = 'required_plus_any' then
    update public.attempt_questions aq
    set selected_for_submission = aq.question_id::text in (
      select value from jsonb_array_elements_text(coalesce(v_paper.question_selection_config -> 'requiredQuestionIds', '[]'::jsonb))
    )
    where aq.attempt_id = v_attempt;
  end if;

  perform public.ranking_freeze_attempt(v_attempt);
  return public.student_learning_payload(v_attempt);
exception
  when unique_violation then
    select id into v_existing
    from public.exam_attempts
    where student_id = v_uid and client_request_id = p_client_request_id;
    if v_existing is not null then
      return public.student_learning_payload(v_existing);
    end if;
    raise;
end;
$$;

revoke all on function public.student_start_past_paper(uuid, uuid) from public, anon;
grant execute on function public.student_start_past_paper(uuid, uuid) to authenticated;

create or replace function public.student_learning_score(
  p_attempt_id uuid,
  p_status public.attempt_status,
  p_reason public.submission_reason
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_row record;
  v_score numeric(8, 2) := 0;
  v_max numeric(8, 2) := 0;
  v_correct integer := 0;
  v_incorrect integer := 0;
  v_unanswered integer := 0;
  v_count integer := 0;
  v_selected text;
  v_key text;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    return;
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;

  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory' then
    perform public.student_learning_close_theory(p_attempt_id, p_status, p_reason);
    return;
  end if;

  select count(*)::integer into v_count from public.attempt_questions where attempt_id = p_attempt_id;
  if v_count < 1
     or (select count(*) from public.attempt_questions aq
         join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
         where aq.attempt_id = p_attempt_id) is distinct from v_count
     or coalesce((v_attempt.practice_setup ->> 'actualCount')::integer, -1) is distinct from v_count
  then
    raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
  end if;

  for v_row in
    select aq.id as attempt_question_id, aq.maximum_marks, aq.question_snapshot,
           aa.id as answer_id, aa.selection_snapshot, ak.answer_key_snapshot
    from public.attempt_questions aq
    left join public.attempt_answers aa on aa.attempt_question_id = aq.id
    join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
    where aq.attempt_id = p_attempt_id
    order by aq.display_order
  loop
    v_key := v_row.answer_key_snapshot ->> 'correctOptionId';
    if coalesce(v_row.maximum_marks, 0) <= 0 or v_key is null
       or not exists (
         select 1 from jsonb_array_elements(v_row.question_snapshot -> 'options') opt
         where opt ->> 'id' = v_key
       )
    then
      raise exception 'PRACTICE_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;

    v_max := v_max + v_row.maximum_marks;
    v_selected := nullif(v_row.selection_snapshot ->> 'optionId', '');
    if v_selected is null then
      v_unanswered := v_unanswered + 1;
      if v_row.answer_id is not null then
        update public.attempt_answers
        set is_correct = null, marks_awarded = 0, updated_at = v_now
        where id = v_row.answer_id;
      end if;
    elsif v_selected = v_key then
      v_correct := v_correct + 1;
      v_score := v_score + v_row.maximum_marks;
      update public.attempt_answers
      set is_correct = true, marks_awarded = v_row.maximum_marks, updated_at = v_now
      where id = v_row.answer_id;
    else
      v_incorrect := v_incorrect + 1;
      update public.attempt_answers
      set is_correct = false, marks_awarded = 0, updated_at = v_now
      where id = v_row.answer_id;
    end if;
  end loop;

  update public.exam_attempts
  set status = p_status,
      submitted_at = v_now,
      submission_reason = p_reason,
      objective_score = v_score,
      maximum_score = v_max,
      percentage = round((v_score / v_max) * 100, 2),
      time_used_seconds = greatest(0, floor(extract(epoch from (v_now - started_at)))::integer),
      practice_setup = coalesce(practice_setup, '{}'::jsonb) || jsonb_build_object(
        'resultCounts', jsonb_build_object('correct', v_correct, 'incorrect', v_incorrect, 'unanswered', v_unanswered)
      ),
      updated_at = v_now
  where id = p_attempt_id;

  -- Ranking is recorded after the score is stored. A failure here must not undo that score.
  if v_attempt.learning_mode = 'past_paper'
     and coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'objective'
  then
    perform public.ranking_try_record(p_attempt_id);
  end if;
end;
$$;

revoke all on function public.student_learning_score(uuid, public.attempt_status, public.submission_reason) from public, anon, authenticated;

create or replace function public.student_learning_submit(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_attempt public.exam_attempts%rowtype;
begin
  v_uid := public.student_practice_assert_access();
  select * into v_attempt from public.exam_attempts where id = p_attempt_id and student_id = v_uid for update;
  if not found then raise exception 'PRACTICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.learning_mode is distinct from 'past_paper' then
    raise exception 'PRACTICE_INCOMPATIBLE_ATTEMPT' using errcode = 'P0001';
  end if;
  if v_attempt.status = 'in_progress'
     and v_attempt.expires_at is not null
     and v_attempt.expires_at <= clock_timestamp()
  then
    perform public.student_learning_score(p_attempt_id, 'auto_submitted', 'time_expired');
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status in ('submitted', 'auto_submitted') then
    perform public.ranking_try_record(p_attempt_id);
    return public.student_learning_payload(p_attempt_id);
  end if;
  if v_attempt.status is distinct from 'in_progress' then
    raise exception 'PRACTICE_READONLY' using errcode = 'P0001';
  end if;
  if coalesce(v_attempt.practice_setup ->> 'questionType', '') = 'theory'
     and not public.student_theory_selection_ready(p_attempt_id) then
    raise exception 'THEORY_SELECTION_INCOMPLETE' using errcode = 'P0001';
  end if;
  perform public.student_learning_score(p_attempt_id, 'submitted', 'student');
  perform public.ranking_try_record(p_attempt_id);
  return public.student_learning_payload(p_attempt_id);
end;
$$;

revoke all on function public.student_learning_submit(uuid) from public, anon;
grant execute on function public.student_learning_submit(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Student participation and board
-- ---------------------------------------------------------------------------

create or replace function public.student_set_ranking_participation(p_participate boolean, p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
  v_nick text := public.ranking_normalize_nickname(p_nickname);
  v_problem text;
  v_hidden integer := 0;
begin
  if p_participate is null then
    raise exception 'RANKING_BAD_REQUEST' using errcode = '22023';
  end if;
  perform public.ranking_lock_student(v_uid);

  if p_participate then
    v_problem := public.ranking_nickname_problem(v_uid, v_nick);
    if v_problem = 'name' then
      raise exception 'RANKING_NICKNAME_IS_NAME' using errcode = 'P0001';
    elsif v_problem = 'email' then
      raise exception 'RANKING_NICKNAME_IS_EMAIL' using errcode = 'P0001';
    elsif v_problem = 'phone' then
      raise exception 'RANKING_NICKNAME_IS_PHONE' using errcode = 'P0001';
    elsif v_problem is not null then
      raise exception 'RANKING_NICKNAME_INVALID' using errcode = 'P0001';
    end if;

    insert into public.student_ranking_participation (student_id, participate, nickname, withdrawn_at)
    values (v_uid, true, v_nick, null)
    on conflict (student_id) do update
    set participate = true, nickname = excluded.nickname, withdrawn_at = null, updated_at = clock_timestamp();
  else
    insert into public.student_ranking_participation (student_id, participate, nickname, withdrawn_at)
    values (v_uid, false, null, null)
    on conflict (student_id) do update
    set participate = false, updated_at = clock_timestamp();
  end if;

  select count(*)::integer into v_hidden
  from public.ranking_entries
  where student_id = v_uid and hidden_by_withdrawal;

  return jsonb_build_object(
    'participate', p_participate,
    'nickname', case when p_participate then v_nick else null end,
    'withdrawn', exists (
      select 1 from public.student_ranking_participation
      where student_id = v_uid and withdrawn_at is not null
    ),
    'previousEntriesStayHidden', v_hidden > 0 or exists (
      select 1 from public.student_ranking_participation
      where student_id = v_uid and last_withdrawal_at is not null
    )
  );
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_set_ranking_participation(boolean, text) from public, anon;
grant execute on function public.student_set_ranking_participation(boolean, text) to authenticated;

create or replace function public.student_withdraw_rankings()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
  v_hidden integer := 0;
begin
  perform public.ranking_lock_student(v_uid);
  insert into public.student_ranking_participation (student_id, participate, withdrawn_at, last_withdrawal_at)
  values (v_uid, false, clock_timestamp(), clock_timestamp())
  on conflict (student_id) do update
  set participate = false,
      withdrawn_at = clock_timestamp(),
      last_withdrawal_at = clock_timestamp(),
      updated_at = clock_timestamp();

  update public.ranking_entries
  set hidden_by_withdrawal = true
  where student_id = v_uid and hidden_by_withdrawal = false;
  get diagnostics v_hidden = row_count;

  return jsonb_build_object('withdrawn', true, 'newlyHidden', v_hidden);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_withdraw_rankings() from public, anon;
grant execute on function public.student_withdraw_rankings() to authenticated;

create or replace function public.student_reconcile_ranking(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.ranking_actor();
  v_owner uuid;
begin
  if p_attempt_id is null then
    raise exception 'RANKING_BAD_REQUEST' using errcode = '22023';
  end if;
  select student_id into v_owner from public.exam_attempts where id = p_attempt_id;
  if v_owner is null or v_owner is distinct from v_uid then
    raise exception 'RANKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  return public.ranking_record_attempt(p_attempt_id);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_reconcile_ranking(uuid) from public, anon;
grant execute on function public.student_reconcile_ranking(uuid) to authenticated;

create or replace function public.ranking_participation_json(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_part public.student_ranking_participation%rowtype;
  v_hidden integer := 0;
begin
  select * into v_part from public.student_ranking_participation where student_id = p_student_id;
  select count(*)::integer into v_hidden
  from public.ranking_entries
  where student_id = p_student_id and hidden_by_withdrawal;
  return jsonb_build_object(
    'participate', coalesce(v_part.participate, false) and v_part.withdrawn_at is null,
    'nickname', case when v_part.participate and v_part.withdrawn_at is null then v_part.nickname else null end,
    'withdrawn', v_part.withdrawn_at is not null,
    'hiddenEntryCount', v_hidden
  );
end;
$$;

revoke all on function public.ranking_participation_json(uuid) from public, anon, authenticated;

create or replace function public.ranking_filters_json()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_subjects jsonb;
  v_papers jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('slug', slug, 'name', name) order by name), '[]'::jsonb)
    into v_subjects
  from (
    select distinct s.slug, s.name
    from public.exam_papers ep
    join public.subjects s on s.id = ep.subject_id
    where (ep.status = 'published' and ep.paper_type = 'objective' and s.is_active)
       or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = ep.id)
  ) subjects;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', paper_id,
      'subjectSlug', subject_slug,
      'subjectName', subject_name,
      'title', title,
      'year', year,
      'cohorts', cohorts
    ) order by subject_name, year desc nulls last, title
  ), '[]'::jsonb)
  into v_papers
  from (
    select ep.id as paper_id, s.slug as subject_slug, s.name as subject_name, ep.title, ep.year,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'version', c.version_number,
          'durationMinutes', c.duration_minutes,
          'questionCount', c.question_count
        ) order by c.version_number)
        from public.ranking_cohorts c
        where c.exam_paper_id = ep.id
      ), '[]'::jsonb) as cohorts
    from public.exam_papers ep
    join public.subjects s on s.id = ep.subject_id
    where (ep.status = 'published' and ep.paper_type = 'objective' and s.is_active)
       or exists (select 1 from public.ranking_cohorts c where c.exam_paper_id = ep.id)
  ) papers;

  return jsonb_build_object('subjects', v_subjects, 'papers', v_papers);
end;
$$;

revoke all on function public.ranking_filters_json() from public, anon, authenticated;

create or replace function public.ranking_recent_json(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entry public.ranking_entries%rowtype;
  v_paper public.exam_papers%rowtype;
  v_subject public.subjects%rowtype;
  v_cohort public.ranking_cohorts%rowtype;
  v_participants integer := 0;
  v_average numeric;
  v_at_least integer := 0;
  v_higher integer := 0;
  v_ready boolean := false;
  v_visibility text;
  v_versions integer := 0;
begin
  select * into v_entry
  from public.ranking_entries
  where student_id = p_student_id
  order by recorded_at desc, id desc
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_paper from public.exam_papers where id = v_entry.exam_paper_id;
  select * into v_subject from public.subjects where id = v_paper.subject_id;
  select * into v_cohort from public.ranking_cohorts where id = v_entry.cohort_id;
  select count(*)::integer into v_versions from public.ranking_cohorts where exam_paper_id = v_entry.exam_paper_id;
  v_visibility := public.ranking_entry_visibility(v_entry.id);

  select count(*)::integer, avg(percentage)
    into v_participants, v_average
  from public.ranking_public_rows(v_entry.cohort_id);
  v_ready := v_participants >= 5 and v_visibility = 'visible';
  if v_ready then
    select count(*)::integer into v_higher
    from public.ranking_public_rows(v_entry.cohort_id)
    where percentage > v_entry.percentage;
    select count(*)::integer into v_at_least
    from public.ranking_public_rows(v_entry.cohort_id)
    where percentage >= v_entry.percentage;
  end if;

  return jsonb_build_object(
    'paperId', v_entry.exam_paper_id,
    'subjectSlug', v_subject.slug,
    'subjectName', v_subject.name,
    'title', v_paper.title,
    'year', v_paper.year,
    'cohortId', v_entry.cohort_id,
    'version', v_cohort.version_number,
    'versionCount', v_versions,
    'durationMinutes', v_cohort.duration_minutes,
    'questionCount', v_cohort.question_count,
    'score', v_entry.percentage,
    'participants', v_participants,
    'average', v_average,
    'ready', v_participants >= 5,
    'rank', case when v_ready then 1 + v_higher else null end,
    'topPercent', case when v_ready then ceil((100.0 * v_at_least) / v_participants)::integer else null end,
    'visibility', v_visibility
  );
end;
$$;

revoke all on function public.ranking_recent_json(uuid) from public, anon, authenticated;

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
    'recent', public.ranking_recent_json(v_uid)
  );
end;
$$;

revoke all on function public.student_ranking_summary() from public, anon;
grant execute on function public.student_ranking_summary() to authenticated;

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
begin
  perform public.ranking_reconcile_owner();
  v_filters := public.ranking_filters_json();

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
    'recent', public.ranking_recent_json(v_uid),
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

revoke all on function public.student_ranking_page(text, uuid, uuid, integer) from public, anon;
grant execute on function public.student_ranking_page(text, uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin moderation. Changes visibility only. Exam scores and answers stay as submitted.
-- ---------------------------------------------------------------------------

create or replace function public.admin_ranking_require()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.admin_has_permission('rankings.moderate') then
    raise exception 'RANKING_FORBIDDEN' using errcode = '42501';
  end if;
  perform public.ranking_set_lock_timeout();
  return v_uid;
end;
$$;

revoke all on function public.admin_ranking_require() from public, anon, authenticated;

create or replace function public.admin_ranking_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) < 8 or char_length(v_reason) > 500 then
    raise exception 'RANKING_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  return v_reason;
end;
$$;

revoke all on function public.admin_ranking_reason(text) from public, anon, authenticated;

create or replace function public.admin_ranking_queue(p_query text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_query text := trim(coalesce(p_query, ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 1000);
  v_like text;
  v_id uuid := null;
  v_items jsonb;
  v_total integer;
begin
  -- v_actor is checked for permission; the queue never returns student identity.
  perform v_actor;
  if v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := v_query::uuid;
  end if;
  v_like := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  select count(*)::integer into v_total
  from public.ranking_entries e
  where v_query = ''
     or (v_id is not null and e.id = v_id)
     or e.display_nickname ilike v_like escape '\'
     or e.nickname_frozen ilike v_like escape '\';

  select coalesce(jsonb_agg(jsonb_build_object(
    'entryId', id,
    'nickname', display_nickname,
    'nicknameFrozen', nickname_frozen,
    'nicknameRedacted', display_redacted,
    'score', percentage,
    'paperTitle', title,
    'subjectName', subject_name,
    'year', year,
    'cohortVersion', version_number,
    'excluded', excluded_at is not null,
    'withdrawn', hidden_by_withdrawal,
    'visibility', visibility,
    'attemptStatus', attempt_status
  ) order by recorded_at desc, id), '[]'::jsonb)
  into v_items
  from (
    select e.id, e.display_nickname, e.nickname_frozen, e.display_redacted, e.percentage,
           ep.title, s.name as subject_name, ep.year, c.version_number,
           e.excluded_at, e.hidden_by_withdrawal, e.recorded_at,
           public.ranking_entry_visibility(e.id) as visibility,
           a.status::text as attempt_status
    from public.ranking_entries e
    join public.ranking_cohorts c on c.id = e.cohort_id
    join public.exam_papers ep on ep.id = e.exam_paper_id
    join public.subjects s on s.id = ep.subject_id
    join public.exam_attempts a on a.id = e.attempt_id
    where v_query = ''
       or (v_id is not null and e.id = v_id)
       or e.display_nickname ilike v_like escape '\'
       or e.nickname_frozen ilike v_like escape '\'
    order by e.recorded_at desc, e.id
    limit v_limit offset v_offset
  ) page;

  return jsonb_build_object('total', v_total, 'items', v_items);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
  when invalid_text_representation then
    return jsonb_build_object('total', 0, 'items', '[]'::jsonb);
end;
$$;

revoke all on function public.admin_ranking_queue(text, integer, integer) from public, anon;
grant execute on function public.admin_ranking_queue(text, integer, integer) to authenticated;

create or replace function public.admin_ranking_exclude(p_entry_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_reason text := public.admin_ranking_reason(p_reason);
  v_entry public.ranking_entries%rowtype;
begin
  select * into v_entry from public.ranking_entries where id = p_entry_id for update;
  if not found then
    raise exception 'RANKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_entry.excluded_at is not null then
    raise exception 'RANKING_UNCHANGED' using errcode = 'P0001';
  end if;
  update public.ranking_entries
  set excluded_at = clock_timestamp(), excluded_by = v_actor, exclusion_reason = v_reason
  where id = p_entry_id;
  perform public.admin_write_audit(v_actor, 'exclude_ranking_entry', 'ranking_entry', p_entry_id,
    jsonb_build_object('reason', v_reason, 'paperId', v_entry.exam_paper_id, 'cohortId', v_entry.cohort_id, 'score', v_entry.percentage));
  return jsonb_build_object('entryId', p_entry_id, 'excluded', true);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.admin_ranking_exclude(uuid, text) from public, anon;
grant execute on function public.admin_ranking_exclude(uuid, text) to authenticated;

create or replace function public.admin_ranking_reinstate(p_entry_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_reason text := public.admin_ranking_reason(p_reason);
  v_entry public.ranking_entries%rowtype;
begin
  select * into v_entry from public.ranking_entries where id = p_entry_id for update;
  if not found then
    raise exception 'RANKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_entry.excluded_at is null then
    raise exception 'RANKING_UNCHANGED' using errcode = 'P0001';
  end if;
  update public.ranking_entries
  set excluded_at = null, excluded_by = null, exclusion_reason = null
  where id = p_entry_id;
  perform public.admin_write_audit(v_actor, 'reinstate_ranking_entry', 'ranking_entry', p_entry_id,
    jsonb_build_object('reason', v_reason, 'paperId', v_entry.exam_paper_id, 'cohortId', v_entry.cohort_id, 'score', v_entry.percentage));
  return jsonb_build_object('entryId', p_entry_id, 'excluded', false);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.admin_ranking_reinstate(uuid, text) from public, anon;
grant execute on function public.admin_ranking_reinstate(uuid, text) to authenticated;

create or replace function public.admin_ranking_redact(p_entry_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_reason text := public.admin_ranking_reason(p_reason);
  v_entry public.ranking_entries%rowtype;
begin
  select * into v_entry from public.ranking_entries where id = p_entry_id for update;
  if not found then
    raise exception 'RANKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_entry.display_redacted then
    raise exception 'RANKING_UNCHANGED' using errcode = 'P0001';
  end if;
  update public.ranking_entries
  set display_redacted = true,
      redacted_at = clock_timestamp(),
      redacted_by = v_actor,
      redaction_reason = v_reason
  where id = p_entry_id;
  perform public.admin_write_audit(v_actor, 'redact_ranking_nickname', 'ranking_entry', p_entry_id,
    jsonb_build_object('reason', v_reason, 'paperId', v_entry.exam_paper_id));
  return jsonb_build_object('entryId', p_entry_id, 'nicknameRedacted', true);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.admin_ranking_redact(uuid, text) from public, anon;
grant execute on function public.admin_ranking_redact(uuid, text) to authenticated;

create or replace function public.admin_ranking_restore_nickname(p_entry_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.admin_ranking_require();
  v_reason text := public.admin_ranking_reason(p_reason);
  v_entry public.ranking_entries%rowtype;
begin
  select * into v_entry from public.ranking_entries where id = p_entry_id for update;
  if not found then
    raise exception 'RANKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not v_entry.display_redacted then
    raise exception 'RANKING_UNCHANGED' using errcode = 'P0001';
  end if;
  update public.ranking_entries
  set display_redacted = false,
      display_nickname = nickname_frozen,
      redacted_at = null,
      redacted_by = null,
      redaction_reason = null
  where id = p_entry_id;
  perform public.admin_write_audit(v_actor, 'restore_ranking_nickname', 'ranking_entry', p_entry_id,
    jsonb_build_object('reason', v_reason, 'paperId', v_entry.exam_paper_id));
  return jsonb_build_object('entryId', p_entry_id, 'nicknameRedacted', false);
exception
  when lock_not_available then
    raise exception 'RANKING_BUSY' using errcode = 'P0001';
end;
$$;

revoke all on function public.admin_ranking_restore_nickname(uuid, text) from public, anon;
grant execute on function public.admin_ranking_restore_nickname(uuid, text) to authenticated;

comment on function public.student_ranking_page(text, uuid, uuid, integer) is
  'Authenticated student board for one paper cohort. Returns nickname, rank, score and cohort statistics only. Ranks require five visible participants. Top percent uses the upper edge of the tied score.';
