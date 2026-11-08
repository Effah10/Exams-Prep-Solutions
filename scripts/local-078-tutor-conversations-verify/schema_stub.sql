-- Minimal dependency stubs for migration 078 local proofs.
-- Not for production. Does not touch the live project.

create table if not exists public.subjects (
  id uuid primary key,
  name text not null,
  slug text not null
);

-- Enough of student_tutor_ai_runs for run ownership / status checks in append_turns.
create table if not exists public.student_tutor_ai_runs (
  id uuid primary key,
  student_id uuid not null references auth.users (id),
  status text not null check (status in ('reserved', 'dispatched', 'succeeded', 'failed', 'unknown')),
  answer_text text null,
  citation_ids jsonb not null default '[]'::jsonb
);

revoke all on table public.subjects from public, anon, authenticated;
grant select on table public.subjects to service_role;
revoke all on table public.student_tutor_ai_runs from public, anon, authenticated;
grant select on table public.student_tutor_ai_runs to service_role;
