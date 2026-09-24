-- Fixtures for migration 014 support-ticket verification (isolated only).

insert into auth.users (id, email) values
  ('a1111111-1111-4111-8111-111111111111', 'student-a@example.test'),
  ('b2222222-2222-4222-8222-222222222222', 'student-b@example.test'),
  ('c3333333-3333-4333-8333-333333333333', 'admin-c@example.test'),
  ('d4444444-4444-4444-8444-444444444444', 'student-inactive@example.test')
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name, phone, country_code, candidate_type, school_name, is_active)
values
  (
    'a1111111-1111-4111-8111-111111111111',
    'student',
    'Student A',
    '+233241111111',
    'GH',
    'school',
    'Alpha SHS',
    true
  ),
  (
    'b2222222-2222-4222-8222-222222222222',
    'student',
    'Student B',
    '+233242222222',
    'GH',
    'private',
    null,
    true
  ),
  (
    'c3333333-3333-4333-8333-333333333333',
    'admin',
    'Admin C',
    null,
    'GH',
    null,
    null,
    true
  ),
  (
    'd4444444-4444-4444-8444-444444444444',
    'student',
    'Student Inactive',
    '+233244444444',
    'GH',
    'school',
    'Inactive SHS',
    false
  )
on conflict (id) do update
set
  role = excluded.role,
  full_name = excluded.full_name,
  phone = excluded.phone,
  country_code = excluded.country_code,
  candidate_type = excluded.candidate_type,
  school_name = excluded.school_name,
  is_active = excluded.is_active;

-- Pre-014 short rows (must be padded, not deleted, by migration 014).
insert into public.support_tickets (
  id,
  student_id,
  category,
  subject,
  description,
  status,
  priority
)
values
  (
    'e1111111-1111-4111-8111-111111111101',
    'a1111111-1111-4111-8111-111111111111',
    'technical',
    'Hi',
    'Too short',
    'open',
    'medium'
  ),
  (
    'e1111111-1111-4111-8111-111111111102',
    'a1111111-1111-4111-8111-111111111111',
    'account',
    'Normal subject here',
    'This description is long enough for the foundation check and will stay intact.',
    'waiting',
    'medium'
  );
