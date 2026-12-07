-- Development-only placeholder topics.
-- These are not syllabus content and must not be treated as WAEC questions.

insert into public.topics (
  id,
  subject_id,
  name,
  slug,
  description,
  syllabus_reference,
  is_active,
  display_order
)
values
  (
    'aaaa1111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    '[DEV] English placeholder topic',
    'dev-placeholder',
    'Development placeholder only. Replace with approved syllabus topics.',
    'DEV',
    true,
    1
  ),
  (
    'aaaa2222-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    '[DEV] Mathematics placeholder topic',
    'dev-placeholder',
    'Development placeholder only. Replace with approved syllabus topics.',
    'DEV',
    true,
    1
  ),
  (
    'aaaa3333-3333-4333-8333-333333333333',
    '33333333-3333-4333-8333-333333333333',
    '[DEV] Integrated Science placeholder topic',
    'dev-placeholder',
    'Development placeholder only. Replace with approved syllabus topics.',
    'DEV',
    true,
    1
  ),
  (
    'aaaa4444-4444-4444-8444-444444444444',
    '44444444-4444-4444-8444-444444444444',
    '[DEV] Social Studies placeholder topic',
    'dev-placeholder',
    'Development placeholder only. Replace with approved syllabus topics.',
    'DEV',
    true,
    1
  )
on conflict (subject_id, slug) do nothing;
