-- Stage 2 foundation: Phase One subjects, plans and non-secret settings.
-- No WAEC or other copyrighted questions are seeded.

insert into public.subjects (id, name, slug, description, is_core, is_active, display_order)
values
  (
    '11111111-1111-4111-8111-111111111111',
    'English Language',
    'english-language',
    'Core WASSCE English Language.',
    true,
    true,
    1
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'Mathematics',
    'mathematics',
    'Core WASSCE Mathematics.',
    true,
    true,
    2
  ),
  (
    '33333333-3333-4333-8333-333333333333',
    'Integrated Science',
    'integrated-science',
    'Core WASSCE Integrated Science.',
    true,
    true,
    3
  ),
  (
    '44444444-4444-4444-8444-444444444444',
    'Social Studies',
    'social-studies',
    'Core WASSCE Social Studies.',
    true,
    true,
    4
  )
on conflict (id) do nothing;

insert into public.subscription_plans (
  id,
  name,
  slug,
  billing_interval,
  price,
  currency,
  trial_days,
  ai_daily_limit,
  retake_limit,
  is_active,
  display_order
)
values
  (
    '55555555-5555-4555-8555-555555555555',
    'Trial',
    'trial',
    'trial',
    0.00,
    'GHS',
    7,
    5,
    1,
    true,
    0
  ),
  (
    '66666666-6666-4666-8666-666666666666',
    'Weekly',
    'weekly',
    'weekly',
    30.00,
    'GHS',
    0,
    10,
    2,
    true,
    1
  ),
  (
    '77777777-7777-4777-8777-777777777777',
    'Monthly',
    'monthly',
    'monthly',
    100.00,
    'GHS',
    0,
    20,
    5,
    true,
    2
  ),
  (
    '88888888-8888-4888-8888-888888888888',
    'Yearly',
    'yearly',
    'yearly',
    1150.00,
    'GHS',
    0,
    40,
    12,
    true,
    3
  )
on conflict (id) do nothing;

insert into public.platform_settings (key, value, is_public, updated_by)
values
  ('trial_days', '7'::jsonb, true, null),
  ('default_currency', '"GHS"'::jsonb, true, null),
  (
    'entitlement_rule',
    '{"current_statuses":["trial","active"],"source_of_truth":"subscriptions"}'::jsonb,
    false,
    null
  )
on conflict (key) do nothing;
