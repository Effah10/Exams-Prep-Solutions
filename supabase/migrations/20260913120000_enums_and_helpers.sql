-- Stage 2 foundation: enums and shared trigger helpers.
-- Public is unauthenticated access and is not a stored role.
-- gen_random_uuid() is provided by PostgreSQL 13+ / Supabase.

create type public.user_role as enum ('student', 'admin');
create type public.candidate_type as enum ('school', 'private');
create type public.question_type as enum ('objective', 'theory');
create type public.question_status as enum ('draft', 'published', 'archived');
create type public.difficulty_level as enum ('easy', 'medium', 'hard');
create type public.exam_mode as enum ('practice', 'mock');
create type public.attempt_status as enum (
  'in_progress',
  'submitted',
  'auto_submitted',
  'abandoned'
);
create type public.submission_reason as enum (
  'student',
  'time_expired',
  'auto_submitted',
  'abandoned',
  'system'
);
create type public.billing_interval as enum ('trial', 'weekly', 'monthly', 'yearly');
create type public.subscription_status as enum (
  'trial',
  'active',
  'expired',
  'cancelled',
  'past_due'
);
create type public.subscription_source as enum ('trial', 'payment', 'admin');
create type public.payment_provider as enum ('paystack');
create type public.payment_status as enum (
  'pending',
  'success',
  'failed',
  'abandoned'
);
create type public.webhook_processing_status as enum (
  'received',
  'processed',
  'ignored',
  'failed'
);
create type public.ai_feature as enum (
  'tutor',
  'mock-feedback',
  'similar-question',
  'study-recommendation'
);
create type public.ai_response_status as enum ('success', 'error', 'rate_limited');
create type public.ticket_category as enum (
  'account',
  'billing',
  'content',
  'exam',
  'technical',
  'other'
);
create type public.ticket_status as enum (
  'open',
  'in_progress',
  'waiting',
  'resolved',
  'closed'
);
create type public.ticket_priority as enum ('low', 'medium', 'high');
create type public.announcement_audience as enum ('all', 'students', 'admins');
create type public.security_event_severity as enum ('low', 'medium', 'high');

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.set_updated_at() is
  'Maintains updated_at on row changes. Apply only to mutable tables.';
