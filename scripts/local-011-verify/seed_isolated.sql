-- Isolated identities + entitlement + objective questions for 011 verification.
-- Fixed UUIDs. No emails sent. Local DB only.

-- Students (auth.users → profiles via trigger)
insert into auth.users (id, email, raw_user_meta_data)
values
  (
    'a1111111-1111-4111-8111-111111111111',
    'student-a-local@example.test',
    '{"full_name":"Local Student A"}'::jsonb
  ),
  (
    'b2222222-2222-4222-8222-222222222222',
    'student-b-local@example.test',
    '{"full_name":"Local Student B"}'::jsonb
  )
on conflict (id) do nothing;

update public.profiles
set role = 'student', is_active = true, country_code = 'GH'
where id in (
  'a1111111-1111-4111-8111-111111111111',
  'b2222222-2222-4222-8222-222222222222'
);

-- Entitlement for student A only (trial window)
insert into public.subscriptions (
  id,
  student_id,
  plan_id,
  status,
  source,
  starts_at,
  expires_at
)
values (
  'c3333333-3333-4333-8333-333333333333',
  'a1111111-1111-4111-8111-111111111111',
  '55555555-5555-4555-8555-555555555555',
  'trial',
  'trial',
  now() - interval '1 day',
  now() + interval '14 days'
)
on conflict (id) do nothing;

-- Topic already seeded by supabase/seed.sql (English placeholder).
-- Three published objective questions with exactly one correct option each.

insert into public.questions (
  id,
  subject_id,
  topic_id,
  question_type,
  difficulty,
  question_text,
  explanation,
  status,
  version
)
values
  (
    'd4444444-4444-4444-8444-444444444441',
    '11111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'objective',
    'easy',
    'LOCAL VERIFY: Which word is a noun?',
    'Happiness names a thing.',
    'published',
    1
  ),
  (
    'd4444444-4444-4444-8444-444444444442',
    '11111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'objective',
    'easy',
    'LOCAL VERIFY: Synonym of begin?',
    'Start means begin.',
    'published',
    1
  ),
  (
    'd4444444-4444-4444-8444-444444444443',
    '11111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'objective',
    'medium',
    'LOCAL VERIFY: Correct sentence?',
    'Third person singular takes goes.',
    'published',
    1
  )
on conflict (id) do nothing;

insert into public.question_options (
  id, question_id, option_label, option_text, is_correct, display_order
)
values
  ('e5555555-5555-4555-8555-5555555555a1', 'd4444444-4444-4444-8444-444444444441', 'A', 'Quickly', false, 0),
  ('e5555555-5555-4555-8555-5555555555b1', 'd4444444-4444-4444-8444-444444444441', 'B', 'Happiness', true, 1),
  ('e5555555-5555-4555-8555-5555555555c1', 'd4444444-4444-4444-8444-444444444441', 'C', 'Run', false, 2),
  ('e5555555-5555-4555-8555-5555555555d1', 'd4444444-4444-4444-8444-444444444441', 'D', 'Blue', false, 3),

  ('e5555555-5555-4555-8555-5555555555a2', 'd4444444-4444-4444-8444-444444444442', 'A', 'Start', true, 0),
  ('e5555555-5555-4555-8555-5555555555b2', 'd4444444-4444-4444-8444-444444444442', 'B', 'Finish', false, 1),
  ('e5555555-5555-4555-8555-5555555555c2', 'd4444444-4444-4444-8444-444444444442', 'C', 'Delay', false, 2),
  ('e5555555-5555-4555-8555-5555555555d2', 'd4444444-4444-4444-8444-444444444442', 'D', 'Ignore', false, 3),

  ('e5555555-5555-4555-8555-5555555555a3', 'd4444444-4444-4444-8444-444444444443', 'A', 'She go to school.', false, 0),
  ('e5555555-5555-4555-8555-5555555555b3', 'd4444444-4444-4444-8444-444444444443', 'B', 'She goes to school.', true, 1),
  ('e5555555-5555-4555-8555-5555555555c3', 'd4444444-4444-4444-8444-444444444443', 'C', 'She going to school.', false, 2),
  ('e5555555-5555-4555-8555-5555555555d3', 'd4444444-4444-4444-8444-444444444443', 'D', 'She gone to school.', false, 3)
on conflict (id) do nothing;
