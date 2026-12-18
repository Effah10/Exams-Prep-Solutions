-- Disposable local regression for payment state transitions.
-- Run only against 127.0.0.1:55431. The transaction rolls back.

begin;

do $$
declare
  v_student uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  v_trial_end timestamptz := now() + interval '5 days';
  v_trial_plan uuid := '55555555-5555-4555-8555-555555555555';
  v_weekly uuid := '66666666-6666-4666-8666-666666666666';
  v_monthly uuid := '77777777-7777-4777-8777-777777777777';
  v_sub uuid;
  v_expiry timestamptz;
  v_expiry_after timestamptz;
  v_status text;
  v_plan uuid;
  v_result jsonb;
  v_paid_status text;
  v_before_test jsonb;
  v_guard_subscription jsonb;
  v_guard_payment jsonb;
  v_payment uuid;
  v_entitlement uuid;
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    '00000000-0000-0000-0000-000000000000',
    v_student,
    'authenticated',
    'authenticated',
    'paystack-refund@example.local',
    'x',
    now(),
    '{}'::jsonb,
    '{"full_name":"Paystack Refund"}'::jsonb,
    now(),
    now()
  ) on conflict (id) do nothing;

  update public.profiles
  set full_name = 'Paystack Refund', role = 'student', is_active = true
  where id = v_student;

  insert into public.subscriptions (
    student_id, plan_id, status, source, starts_at, expires_at
  ) values (
    v_student, v_trial_plan, 'trial', 'trial', now() - interval '1 day', v_trial_end
  )
  returning id into v_sub;

  insert into public.payments (
    id, student_id, plan_id, reference, amount, currency, status, environment,
    plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, fee_policy, quote_breakdown
  ) values
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', v_student, v_weekly, 'EPS-REFUND-WEEKLY',
    30.00, 'GHS', 'pending', 'live', 3000, 0, 0, 3000, 'absorb', '{}'::jsonb
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', v_student, v_monthly, 'EPS-REFUND-MONTHLY',
    100.00, 'GHS', 'pending', 'live', 10000, 0, 0, 10000, 'absorb', '{}'::jsonb
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd3', v_student, v_weekly, 'EPS-REFUND-LATE',
    30.00, 'GHS', 'pending', 'live', 3000, 0, 0, 3000, 'absorb', '{}'::jsonb
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd4', v_student, v_weekly, 'EPS-REFUND-GUARD',
    30.00, 'GHS', 'pending', 'test', 3000, 0, 0, 3000, 'absorb', '{}'::jsonb
  );

  select to_jsonb(s) into v_guard_subscription from public.subscriptions s where id = v_sub;
  select to_jsonb(p) into v_guard_payment from public.payments p where reference = 'EPS-REFUND-GUARD';
  v_result := public.billing_fulfill_payment('EPS-REFUND-GUARD', 'success', 3000, 'GHS', null, 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'invalid_environment' then
    raise exception 'missing environment was not rejected: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-GUARD', 'success', 3000, 'GHS', 'invalid', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'invalid_environment' then
    raise exception 'invalid environment was not rejected: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-GUARD', 'success', 3000, 'GHS', 'live', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'environment_mismatch' then
    raise exception 'mismatched environment was not rejected: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-WEEKLY', 'success', 3000, 'GHS', 'test', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'environment_mismatch' then
    raise exception 'TEST verification of LIVE payment was not rejected: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-GUARD', null, 3000, 'GHS', 'test', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'invalid_outcome' then
    raise exception 'missing outcome was not rejected: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-GUARD', 'chargeback', 3000, 'GHS', 'test', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'invalid_outcome' then
    raise exception 'mismatched outcome was not rejected: %', v_result;
  end if;
  select status::text into v_paid_status from public.payments where reference = 'EPS-REFUND-GUARD';
  if v_paid_status is distinct from 'pending' then
    raise exception 'rejected environment or outcome changed the payment';
  end if;

  -- success → refund keeps the unused trial and restores the trial plan.
  v_result := public.billing_fulfill_payment('EPS-REFUND-WEEKLY', 'success', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if coalesce((v_result->>'ok')::boolean, false) is not true then
    raise exception 'weekly success failed: %', v_result;
  end if;
  select expires_at into v_expiry from public.subscriptions where id = v_sub;
  if v_expiry is distinct from (v_trial_end + interval '7 days') then
    raise exception 'weekly success did not keep trial time, expiry %', v_expiry;
  end if;

  v_result := public.billing_fulfill_payment('EPS-REFUND-WEEKLY', 'success', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if coalesce((v_result->>'idempotent')::boolean, false) is not true then
    raise exception 'duplicate success was not ignored: %', v_result;
  end if;
  select expires_at into v_expiry_after from public.subscriptions where id = v_sub;
  if v_expiry_after is distinct from v_expiry then
    raise exception 'duplicate success changed access';
  end if;

  v_result := public.billing_fulfill_payment('EPS-REFUND-WEEKLY', 'refunded', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if v_result->>'status' is distinct from 'refunded' then
    raise exception 'refund after success was not recorded: %', v_result;
  end if;
  select status::text into v_paid_status from public.payments where reference = 'EPS-REFUND-WEEKLY';
  select expires_at, plan_id, status::text into v_expiry, v_plan, v_status from public.subscriptions where id = v_sub;
  if v_paid_status is distinct from 'refunded' then
    raise exception 'payment status after refund is %', v_paid_status;
  end if;
  if v_expiry is distinct from v_trial_end then
    raise exception 'refund did not preserve trial expiry, got % expected %', v_expiry, v_trial_end;
  end if;
  if v_status is distinct from 'trial' or v_plan is distinct from v_trial_plan then
    raise exception 'refund did not restore trial access, status % plan %', v_status, v_plan;
  end if;
  if v_status = 'cancelled' then
    raise exception 'refund cancelled the shared subscription';
  end if;

  -- duplicate refund does nothing further.
  v_result := public.billing_fulfill_payment('EPS-REFUND-WEEKLY', 'refunded', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if coalesce((v_result->>'idempotent')::boolean, false) is not true then
    raise exception 'duplicate refund was not ignored: %', v_result;
  end if;
  select expires_at, status::text into v_expiry_after, v_status from public.subscriptions where id = v_sub;
  if v_expiry_after is distinct from v_trial_end or v_status is distinct from 'trial' then
    raise exception 'duplicate refund changed preserved trial access';
  end if;

  -- late success after reversal must not grant access.
  v_result := public.billing_fulfill_payment('EPS-REFUND-LATE', 'reversed', 3000, 'GHS', 'live', 'card', now(), '{}'::jsonb);
  if v_result->>'status' is distinct from 'reversed' then
    raise exception 'reversal was not recorded: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-REFUND-LATE', 'success', 3000, 'GHS', 'live', 'card', now(), '{}'::jsonb);
  if v_result->>'reason' is distinct from 'closed' then
    raise exception 'late success after reversal was not rejected: %', v_result;
  end if;
  select status::text into v_paid_status from public.payments where reference = 'EPS-REFUND-LATE';
  if v_paid_status is distinct from 'reversed' then
    raise exception 'late success changed a reversed payment';
  end if;
  select expires_at into v_expiry from public.subscriptions where id = v_sub;
  if v_expiry is distinct from v_trial_end then
    raise exception 'late success after reversal granted access';
  end if;

  -- two renewals, refund only the weekly purchase.
  insert into public.payments (
    id, student_id, plan_id, reference, amount, currency, status, environment,
    plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, fee_policy, quote_breakdown
  ) values
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd5', v_student, v_weekly, 'EPS-RENEW-WEEKLY',
    30.00, 'GHS', 'pending', 'live', 3000, 0, 0, 3000, 'absorb', '{}'::jsonb
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd6', v_student, v_monthly, 'EPS-RENEW-MONTHLY',
    100.00, 'GHS', 'pending', 'live', 10000, 0, 0, 10000, 'absorb', '{}'::jsonb
  );

  v_result := public.billing_fulfill_payment('EPS-RENEW-WEEKLY', 'success', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if coalesce((v_result->>'ok')::boolean, false) is not true then
    raise exception 'first renewal failed: %', v_result;
  end if;
  v_result := public.billing_fulfill_payment('EPS-RENEW-MONTHLY', 'success', 10000, 'GHS', 'live', 'card', now(), '{}'::jsonb);
  if coalesce((v_result->>'ok')::boolean, false) is not true then
    raise exception 'second renewal failed: %', v_result;
  end if;
  select expires_at into v_expiry from public.subscriptions where id = v_sub;
  if v_expiry is distinct from (v_trial_end + interval '7 days' + interval '1 month') then
    raise exception 'renewals did not stack on trial time, expiry %', v_expiry;
  end if;

  v_result := public.billing_fulfill_payment('EPS-RENEW-WEEKLY', 'refunded', 3000, 'GHS', 'live', 'mobile_money', now(), '{}'::jsonb);
  if v_result->>'status' is distinct from 'refunded' then
    raise exception 'refund of one renewal failed: %', v_result;
  end if;
  select expires_at, plan_id, status::text into v_expiry, v_plan, v_status from public.subscriptions where id = v_sub;
  if v_status not in ('trial', 'active') then
    raise exception 'refunding one renewal removed remaining access, status %', v_status;
  end if;
  if v_expiry is distinct from (v_trial_end + interval '1 month') then
    raise exception 'refunding one renewal did not keep trial and the other purchase, expiry %', v_expiry;
  end if;
  if v_plan is distinct from v_monthly then
    raise exception 'remaining monthly purchase lost its plan';
  end if;
  select status::text into v_paid_status from public.payments where reference = 'EPS-RENEW-MONTHLY';
  if v_paid_status is distinct from 'success' then
    raise exception 'unrefunded renewal was changed';
  end if;

  -- TEST purchases and refunds never change the genuine subscription row.
  select to_jsonb(s) into v_before_test from public.subscriptions s where id = v_sub;
  insert into public.billing_test_accounts(student_id) values(v_student);
  insert into public.payments(student_id, plan_id, reference, amount, currency, status, environment,
    plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, fee_policy, quote_breakdown)
  values(v_student, v_weekly, 'EPS-ISOLATED-TEST', 30, 'GHS', 'pending', 'test',
    3000, 0, 0, 3000, 'absorb', '{}'::jsonb) returning id into v_payment;
  v_result := public.billing_fulfill_payment('EPS-ISOLATED-TEST', 'success', 3000, 'GHS', 'test', 'card', now(), '{}');
  if v_result->>'status' is distinct from 'success' then
    raise exception 'TEST purchase failed: %', v_result;
  end if;
  select payment_id into v_entitlement from public.billing_test_entitlements where payment_id = v_payment and revoked_at is null;
  if v_entitlement is null then raise exception 'isolated TEST entitlement missing'; end if;
  perform set_config('request.jwt.claim.sub', v_student::text, true);
  if not exists (select 1 from public.billing_my_test_access()) then
    raise exception 'approved owner could not read TEST access';
  end if;
  if not public.billing_queue_receipt_resend('EPS-ISOLATED-TEST') or
      public.billing_queue_receipt_resend('EPS-ISOLATED-TEST') then
    raise exception 'receipt resend ownership or rate limit failed';
  end if;
  perform 1 from public.billing_claim_email_jobs();
  if (select count(*) from public.billing_email_jobs where payment_id = v_payment and attempts = 1) <> 2 then
    raise exception 'receipt and resend were not claimed';
  end if;
  perform 1 from public.billing_claim_email_jobs();
  if (select count(*) from public.billing_email_jobs where payment_id = v_payment) <> 2 or
     exists (select 1 from public.billing_email_jobs where payment_id = v_payment and attempts > 1) then
    raise exception 'replaying scheduler duplicated a job or bypassed retry delay';
  end if;
  update public.billing_test_accounts set revoked_at = now() where student_id = v_student;
  if exists (select 1 from public.billing_my_test_access()) then
    raise exception 'revoked tester kept TEST access';
  end if;
  v_result := public.billing_fulfill_payment('EPS-ISOLATED-TEST', 'refunded', 3000, 'GHS', 'test', 'card', now(), '{}');
  if v_result->>'status' is distinct from 'refunded' or exists (
    select 1 from public.billing_test_entitlements where payment_id = v_payment and revoked_at is null
  ) then raise exception 'TEST refund failed after revocation: %', v_result; end if;
  if (select to_jsonb(s) from public.subscriptions s where id = v_sub) is distinct from v_before_test then
    raise exception 'TEST operations modified a genuine subscription';
  end if;
  update public.subscriptions set expires_at = now() + interval '48 hours' where id = v_sub;
  perform 1 from public.billing_claim_email_jobs();
  perform 1 from public.billing_claim_email_jobs();
  if (select count(*) from public.billing_email_jobs
      where student_id = v_student and kind = 'expiry' and attempts = 1) <> 1 then
    raise exception 'expiry was not scheduled exactly once';
  end if;
  raise notice 'payment transition, isolation and email job regressions passed';
end;
$$;

rollback;
