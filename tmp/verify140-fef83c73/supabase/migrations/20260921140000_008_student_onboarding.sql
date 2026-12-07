-- Per-student dashboard onboarding / guided tour state.
-- Separate from profiles so privilege triggers (role / is_active) stay untouched.
-- Authenticated users may only read and write their own row.

create table public.student_onboarding (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  dashboard_tour_version text not null default 'dashboard-v1'
    check (char_length(trim(dashboard_tour_version)) between 1 and 64),
  invitation_seen_at timestamptz,
  tour_started_at timestamptz,
  tour_completed_at timestamptz,
  tour_dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger student_onboarding_set_updated_at
  before update on public.student_onboarding
  for each row execute function public.set_updated_at();

alter table public.student_onboarding enable row level security;

create policy student_onboarding_select_own
  on public.student_onboarding
  for select
  to authenticated
  using (user_id = auth.uid());

create policy student_onboarding_insert_own
  on public.student_onboarding
  for insert
  to authenticated
  with check (user_id = auth.uid());

create policy student_onboarding_update_own
  on public.student_onboarding
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on table public.student_onboarding to authenticated;

comment on table public.student_onboarding is
  'Account-scoped student onboarding and dashboard tour progress.';

comment on column public.student_onboarding.dashboard_tour_version is
  'Tour definition version last recorded for this student. Version bumps do not force a replay.';
