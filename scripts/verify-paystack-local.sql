-- Local disposable verification for Paystack fulfilment.
-- Run only against 127.0.0.1:55431.

begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  '00000000-0000-0000-0000-000000000000',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'authenticated',
  'authenticated',
  'paystack-verify@example.local',
  'x',
  now(),
  '{}'::jsonb,
  '{"full_name":"Paystack Verify"}'::jsonb,
  now(),
  now()
) on conflict (id) do nothing;

update public.profiles
set full_name = 'Paystack Verify', role = 'student', is_active = true
where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

insert into public.promotion_campaigns (
  id, name, code, discount_type, percent_off, eligible_plans, usage_limit, per_student_limit, status
) values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'Verify last seat',
  'LastSeat',
  'percent',
  10,
  array['weekly','monthly','yearly'],
  1,
  1,
  'active'
) on conflict do nothing;

insert into public.payments (
  id, student_id, plan_id, reference, amount, currency, status, environment,
  plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, fee_policy,
  quote_breakdown
) values
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-MOMO',
  30.00, 'GHS', 'pending', 'test',
  3000, 0, 0, 3000, 'absorb',
  '{"plan":"weekly","planPricePesewas":3000,"discountPesewas":0,"feePesewas":0,"totalPesewas":3000}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '77777777-7777-4777-8777-777777777777',
  'EPS-VERIFY-CARD',
  100.00, 'GHS', 'pending', 'test',
  10000, 0, 0, 10000, 'absorb',
  '{"plan":"monthly","planPricePesewas":10000,"discountPesewas":0,"feePesewas":0,"totalPesewas":10000}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-TAMPER',
  30.00, 'GHS', 'pending', 'test',
  3000, 0, 0, 3000, 'absorb',
  '{"totalPesewas":3000}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-ZERO',
  0, 'GHS', 'pending', 'test',
  3000, 3000, 0, 0, 'absorb',
  '{"plan":"weekly","totalPesewas":0,"discountPesewas":3000}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-PROMO-A',
  27.00, 'GHS', 'pending', 'test',
  3000, 300, 0, 2700, 'absorb',
  '{"totalPesewas":2700}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc6',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-PROMO-B',
  27.00, 'GHS', 'pending', 'test',
  3000, 300, 0, 2700, 'absorb',
  '{"totalPesewas":2700}'::jsonb
),
(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc7',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '66666666-6666-4666-8666-666666666666',
  'EPS-VERIFY-ABANDON',
  27.00, 'GHS', 'pending', 'test',
  3000, 300, 0, 2700, 'absorb',
  '{"totalPesewas":2700}'::jsonb
);

-- Tampered total must not grant access.
select public.billing_fulfill_payment('EPS-VERIFY-TAMPER', 'success', 1, 'GHS', 'test', 'card', now(), '{}'::jsonb) as tamper;

-- Successful MoMo, then duplicate notification.
select public.billing_fulfill_payment('EPS-VERIFY-MOMO', 'success', 3000, 'GHS', 'test', 'mobile_money', now(), '{"mock":true}'::jsonb) as momo;
select public.billing_fulfill_payment('EPS-VERIFY-MOMO', 'success', 3000, 'GHS', 'test', 'mobile_money', now(), '{"mock":true}'::jsonb) as momo_again;

-- Successful card and early renewal that preserves unused time.
select public.billing_fulfill_payment('EPS-VERIFY-CARD', 'success', 10000, 'GHS', 'test', 'card', now(), '{"mock":true}'::jsonb) as card;

-- Full discount zero-value redemption.
update public.payments set promotion_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', promo_code = 'LastSeat'
where reference = 'EPS-VERIFY-ZERO';

select public.billing_reserve_promotion(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'lastseat',
  'weekly',
  300,
  now() + interval '15 minutes'
) as reserve_a;

select public.billing_reserve_promotion(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc6',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'LASTSEAT',
  'weekly',
  300,
  now() + interval '15 minutes'
) as reserve_b;

select public.billing_fulfill_payment('EPS-VERIFY-ZERO', 'success', 0, 'GHS', 'test', 'zero_value', now(), '{"zero_value":true}'::jsonb) as zero_value;
select public.billing_fulfill_payment('EPS-VERIFY-ZERO', 'success', 0, 'GHS', 'test', 'zero_value', now(), '{"zero_value":true}'::jsonb) as zero_again;

select public.billing_fulfill_payment('EPS-VERIFY-PROMO-A', 'success', 2700, 'GHS', 'test', 'mobile_money', now(), '{}'::jsonb) as promo_paid;

-- Abandoned payment releases its reservation and does not consume the code permanently.
insert into public.promotion_campaigns (
  id, name, code, discount_type, amount_off_pesewas, eligible_plans, usage_limit, status
) values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  'Abandon release',
  'ReleaseMe',
  'fixed',
  100,
  array['weekly'],
  1,
  'active'
);

select public.billing_reserve_promotion(
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc7',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'releaseme',
  'weekly',
  100,
  now() + interval '15 minutes'
) as reserve_abandon;

select public.billing_fulfill_payment('EPS-VERIFY-ABANDON', 'abandoned', 2700, 'GHS', 'test', 'mobile_money', null, '{}'::jsonb) as abandoned;

select reference, status, total_pesewas, discount_pesewas, fee_pesewas, access_starts_at, access_expires_at, subscription_id is not null as has_subscription
from public.payments
where reference like 'EPS-VERIFY-%'
order by reference;

select count(*) as entitlements
from public.subscriptions
where payment_id in (select id from public.payments where reference like 'EPS-VERIFY-%');

select count(*) as redemptions
from public.promotion_redemptions
where payment_id in (select id from public.payments where reference like 'EPS-VERIFY-%');

select status, count(*) from public.promotion_reservations
where payment_id in (select id from public.payments where reference like 'EPS-VERIFY-%')
group by status;

rollback;
