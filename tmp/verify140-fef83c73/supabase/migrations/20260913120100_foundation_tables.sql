-- Stage 2 foundation: tables, constraints, indexes and trusted triggers.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'student',
  full_name text not null check (char_length(trim(full_name)) >= 1),
  phone text,
  country_code text not null default 'GH' check (country_code ~ '^[A-Z]{2}$'),
  candidate_type public.candidate_type,
  school_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles (id) on delete restrict,
  action text not null check (char_length(trim(action)) >= 1),
  entity_type text not null check (char_length(trim(entity_type)) >= 1),
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  created_at timestamptz not null default now()
);

create table public.security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  event_type text not null check (char_length(trim(event_type)) >= 1),
  severity public.security_event_severity not null,
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  created_at timestamptz not null default now()
);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  description text,
  is_core boolean not null default true,
  is_active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.topics (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete restrict,
  name text not null,
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  description text,
  syllabus_reference text,
  is_active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subject_id, slug),
  unique (subject_id, name)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete restrict,
  topic_id uuid not null references public.topics (id) on delete restrict,
  question_type public.question_type not null,
  question_text text not null check (char_length(trim(question_text)) >= 1),
  year integer check (year is null or (year >= 1990 and year <= 2100)),
  source text,
  difficulty public.difficulty_level not null default 'medium',
  explanation text,
  model_answer text,
  status public.question_status not null default 'draft',
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.question_options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  option_label text not null check (option_label ~ '^[A-Z]$'),
  option_text text not null check (char_length(trim(option_text)) >= 1),
  is_correct boolean not null default false,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (question_id, option_label)
);

create table public.theory_marking_points (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  point_text text not null check (char_length(trim(point_text)) >= 1),
  marks numeric(6, 2) not null check (marks > 0),
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.exams (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete restrict,
  title text not null check (char_length(trim(title)) >= 1),
  mode public.exam_mode not null,
  duration_minutes integer check (duration_minutes is null or duration_minutes > 0),
  maximum_attempts integer not null default 1 check (maximum_attempts > 0),
  randomise_questions boolean not null default true,
  is_published boolean not null default false,
  available_from timestamptz,
  available_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    available_until is null
    or available_from is null
    or available_until > available_from
  )
);

create table public.exam_questions (
  exam_id uuid not null references public.exams (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  marks numeric(6, 2) not null check (marks > 0),
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (exam_id, question_id)
);

create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  exam_id uuid references public.exams (id) on delete set null,
  subject_id uuid not null references public.subjects (id) on delete restrict,
  mode public.exam_mode not null,
  status public.attempt_status not null default 'in_progress',
  started_at timestamptz not null default now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  time_used_seconds integer check (time_used_seconds is null or time_used_seconds >= 0),
  objective_score numeric(8, 2) check (objective_score is null or objective_score >= 0),
  maximum_score numeric(8, 2) check (maximum_score is null or maximum_score > 0),
  percentage numeric(5, 2) check (
    percentage is null
    or (percentage >= 0 and percentage <= 100)
  ),
  submission_reason public.submission_reason,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at is null or expires_at > started_at),
  check (
    (
      status = 'in_progress'
      and submitted_at is null
      and objective_score is null
      and percentage is null
    )
    or (
      status in ('submitted', 'auto_submitted')
      and submitted_at is not null
    )
    or status = 'abandoned'
  )
);

create table public.attempt_questions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  display_order integer not null check (display_order >= 0),
  question_snapshot jsonb not null,
  maximum_marks numeric(6, 2) not null check (maximum_marks > 0),
  created_at timestamptz not null default now(),
  unique (attempt_id, question_id),
  unique (attempt_id, display_order)
);

create table public.attempt_answer_keys (
  attempt_question_id uuid primary key references public.attempt_questions (id) on delete cascade,
  answer_key_snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create table public.attempt_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_question_id uuid not null unique references public.attempt_questions (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete restrict,
  selected_option_id uuid references public.question_options (id) on delete set null,
  theory_answer text,
  is_correct boolean,
  marks_awarded numeric(6, 2) check (marks_awarded is null or marks_awarded >= 0),
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.topic_performance (
  student_id uuid not null references public.profiles (id) on delete cascade,
  topic_id uuid not null references public.topics (id) on delete cascade,
  questions_attempted integer not null default 0 check (questions_attempted >= 0),
  questions_correct integer not null default 0 check (questions_correct >= 0),
  average_score numeric(5, 2) check (
    average_score is null
    or (average_score >= 0 and average_score <= 100)
  ),
  last_attempted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (student_id, topic_id),
  check (questions_correct <= questions_attempted)
);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  billing_interval public.billing_interval not null,
  price numeric(10, 2) not null check (price >= 0),
  currency char(3) not null default 'GHS' check (currency ~ '^[A-Z]{3}$'),
  trial_days integer not null default 0 check (trial_days >= 0),
  ai_daily_limit integer not null default 0 check (ai_daily_limit >= 0),
  retake_limit integer check (retake_limit is null or retake_limit >= 0),
  is_active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (
      billing_interval = 'trial'
      and price = 0
      and trial_days > 0
    )
    or (
      billing_interval <> 'trial'
      and price > 0
      and trial_days = 0
    )
  )
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  plan_id uuid not null references public.subscription_plans (id) on delete restrict,
  status public.subscription_status not null,
  source public.subscription_source not null,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > starts_at),
  check (cancelled_at is null or cancelled_at >= starts_at)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  plan_id uuid not null references public.subscription_plans (id) on delete restrict,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  provider public.payment_provider not null default 'paystack',
  reference text not null unique,
  amount numeric(10, 2) not null check (amount > 0),
  currency char(3) not null default 'GHS' check (currency ~ '^[A-Z]{3}$'),
  status public.payment_status not null default 'pending',
  payment_channel text,
  paid_at timestamptz,
  provider_response jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'success' and paid_at is not null)
    or (status <> 'success' and paid_at is null)
  )
);

create table public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider public.payment_provider not null,
  event_id text not null,
  event_type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  processing_status public.webhook_processing_status not null default 'received',
  created_at timestamptz not null default now(),
  unique (provider, event_id)
);

create table public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  feature public.ai_feature not null,
  request_units integer not null default 1 check (request_units > 0),
  response_status public.ai_response_status not null,
  created_at timestamptz not null default now()
);

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete restrict,
  category public.ticket_category not null,
  subject text not null check (char_length(trim(subject)) >= 1),
  description text not null check (char_length(trim(description)) >= 1),
  status public.ticket_status not null default 'open',
  priority public.ticket_priority not null default 'medium',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.support_ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete restrict,
  message text not null check (char_length(trim(message)) >= 1),
  is_admin_reply boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.faqs (
  id uuid primary key default gen_random_uuid(),
  question text not null check (char_length(trim(question)) >= 1),
  answer text not null check (char_length(trim(answer)) >= 1),
  category text,
  display_order integer not null default 0,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) >= 1),
  content text not null check (char_length(trim(content)) >= 1),
  audience public.announcement_audience not null default 'all',
  starts_at timestamptz,
  ends_at timestamptz,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table public.platform_settings (
  key text primary key check (char_length(trim(key)) >= 1),
  value jsonb not null,
  is_public boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (
    key !~* '(secret|api[_-]?key|private[_-]?key|service[_-]?role|password|token|webhook[_-]?secret)'
  )
);

create index profiles_role_idx on public.profiles (role);
create index profiles_is_active_idx on public.profiles (is_active);
create index admin_audit_logs_admin_id_created_at_idx
  on public.admin_audit_logs (admin_id, created_at desc);
create index admin_audit_logs_entity_idx
  on public.admin_audit_logs (entity_type, entity_id);
create index security_events_user_id_created_at_idx
  on public.security_events (user_id, created_at desc);
create index security_events_severity_created_at_idx
  on public.security_events (severity, created_at desc);
create index topics_subject_id_idx on public.topics (subject_id);
create index questions_subject_id_idx on public.questions (subject_id);
create index questions_topic_id_idx on public.questions (topic_id);
create index questions_status_idx on public.questions (status);
create index question_options_question_id_idx on public.question_options (question_id);
create index theory_marking_points_question_id_idx on public.theory_marking_points (question_id);
create index exams_subject_id_idx on public.exams (subject_id);
create index exams_published_idx on public.exams (is_published);
create index exam_questions_question_id_idx on public.exam_questions (question_id);
create index exam_attempts_student_id_status_idx
  on public.exam_attempts (student_id, status);
create index exam_attempts_exam_id_idx on public.exam_attempts (exam_id);
create index exam_attempts_subject_id_idx on public.exam_attempts (subject_id);
create index attempt_questions_attempt_id_idx on public.attempt_questions (attempt_id);
create index attempt_answers_student_id_idx on public.attempt_answers (student_id);
create index topic_performance_topic_id_idx on public.topic_performance (topic_id);
create index subscriptions_student_id_status_idx
  on public.subscriptions (student_id, status);
create index subscriptions_expires_at_idx on public.subscriptions (expires_at);
create index payments_student_id_idx on public.payments (student_id);
create index payments_status_idx on public.payments (status);
create index payment_webhook_events_status_idx
  on public.payment_webhook_events (processing_status);
create index ai_usage_logs_student_id_created_at_idx
  on public.ai_usage_logs (student_id, created_at desc);
create index support_tickets_student_id_status_idx
  on public.support_tickets (student_id, status);
create index support_ticket_replies_ticket_id_idx
  on public.support_ticket_replies (ticket_id);
create index faqs_published_display_order_idx
  on public.faqs (is_published, display_order);
create index announcements_published_window_idx
  on public.announcements (is_published, starts_at, ends_at);

create unique index subscriptions_one_current_per_student_idx
  on public.subscriptions (student_id)
  where status in ('trial', 'active');

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and is_active = true
  );
$$;

create or replace function public.is_active_student()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'student'
      and is_active = true
  );
$$;

create or replace function public.has_active_entitlement(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.subscriptions
    where student_id = p_student_id
      and status in ('trial', 'active')
      and starts_at <= now()
      and expires_at > now()
  );
$$;

create or replace function public.enforce_question_topic_subject()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.topics
    where id = new.topic_id
      and subject_id = new.subject_id
  ) then
    raise exception 'Question topic must belong to the same subject';
  end if;

  return new;
end;
$$;

create or replace function public.enforce_attempt_subject()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.exam_id is not null and not exists (
    select 1
    from public.exams
    where id = new.exam_id
      and subject_id = new.subject_id
      and mode = new.mode
  ) then
    raise exception 'Attempt subject and mode must match the selected exam';
  end if;

  return new;
end;
$$;

create or replace function public.enforce_attempt_answer_owner()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.attempt_questions aq
    join public.exam_attempts ea on ea.id = aq.attempt_id
    where aq.id = new.attempt_question_id
      and ea.student_id = new.student_id
  ) then
    raise exception 'Attempt answer must belong to the attempt student';
  end if;

  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, role, full_name)
  values (
    new.id,
    'student',
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Student'
    )
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger questions_enforce_topic_subject
  before insert or update of subject_id, topic_id on public.questions
  for each row execute function public.enforce_question_topic_subject();

create trigger exam_attempts_enforce_subject
  before insert or update of exam_id, subject_id, mode on public.exam_attempts
  for each row execute function public.enforce_attempt_subject();

create trigger attempt_answers_enforce_owner
  before insert or update of attempt_question_id, student_id on public.attempt_answers
  for each row execute function public.enforce_attempt_answer_owner();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger subjects_set_updated_at
  before update on public.subjects
  for each row execute function public.set_updated_at();

create trigger topics_set_updated_at
  before update on public.topics
  for each row execute function public.set_updated_at();

create trigger questions_set_updated_at
  before update on public.questions
  for each row execute function public.set_updated_at();

create trigger question_options_set_updated_at
  before update on public.question_options
  for each row execute function public.set_updated_at();

create trigger theory_marking_points_set_updated_at
  before update on public.theory_marking_points
  for each row execute function public.set_updated_at();

create trigger exams_set_updated_at
  before update on public.exams
  for each row execute function public.set_updated_at();

create trigger exam_attempts_set_updated_at
  before update on public.exam_attempts
  for each row execute function public.set_updated_at();

create trigger attempt_answers_set_updated_at
  before update on public.attempt_answers
  for each row execute function public.set_updated_at();

create trigger topic_performance_set_updated_at
  before update on public.topic_performance
  for each row execute function public.set_updated_at();

create trigger subscription_plans_set_updated_at
  before update on public.subscription_plans
  for each row execute function public.set_updated_at();

create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

create trigger support_tickets_set_updated_at
  before update on public.support_tickets
  for each row execute function public.set_updated_at();

create trigger faqs_set_updated_at
  before update on public.faqs
  for each row execute function public.set_updated_at();

create trigger announcements_set_updated_at
  before update on public.announcements
  for each row execute function public.set_updated_at();

create trigger platform_settings_set_updated_at
  before update on public.platform_settings
  for each row execute function public.set_updated_at();

comment on table public.profiles is
  'Authenticated users only. Role is assigned by trusted server or SQL, never by registration metadata.';
comment on table public.admin_audit_logs is
  'Append-only admin action history. Writable only by trusted server code.';
comment on table public.security_events is
  'Suspicious or security-related events. Writable only by trusted server code.';
comment on table public.questions is
  'Protected learning content. Students must not select this table directly.';
comment on table public.attempt_questions is
  'Stores the exact student-safe question payload used in an attempt.';
comment on table public.attempt_answer_keys is
  'Protected answer key snapshot. Visible to students only after submission.';
comment on table public.exam_attempts is
  'Scores are written only by trusted server scoring logic.';
comment on table public.subscriptions is
  'Historical subscription records. At most one trial or active row per student.';
comment on table public.platform_settings is
  'Non-secret platform configuration. API keys and webhook secrets must not be stored here.';
comment on function public.is_admin() is
  'SECURITY DEFINER helper that reads profiles without triggering recursive RLS.';
comment on function public.has_active_entitlement(uuid) is
  'Server-side entitlement check. Execute privilege is not granted to browser roles.';
comment on function public.handle_new_user() is
  'Creates a student profile for every new auth user. Admin cannot be assigned from user metadata.';
