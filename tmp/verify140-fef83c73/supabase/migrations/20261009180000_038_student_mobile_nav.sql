-- 038: Optional four-slot mobile bottom navigation on the student's own onboarding row.
-- Null means the application default: Home, Exams, Mock, Profile.
-- Does not change tour columns, profiles privileges, or learning data.

alter table public.student_onboarding
  add column if not exists mobile_nav text[];

alter table public.student_onboarding
  drop constraint if exists student_onboarding_mobile_nav_check;

alter table public.student_onboarding
  add constraint student_onboarding_mobile_nav_check
  check (
    mobile_nav is null
    or (
      cardinality(mobile_nav) = 4
      and mobile_nav <@ array['home', 'subjects', 'exams', 'mock', 'help', 'profile']::text[]
      and mobile_nav[1] <> mobile_nav[2]
      and mobile_nav[1] <> mobile_nav[3]
      and mobile_nav[1] <> mobile_nav[4]
      and mobile_nav[2] <> mobile_nav[3]
      and mobile_nav[2] <> mobile_nav[4]
      and mobile_nav[3] <> mobile_nav[4]
    )
  );

comment on column public.student_onboarding.mobile_nav is
  'Exactly four unique bottom-navigation destinations, or null for the default Home, Exams, Mock, Profile.';
