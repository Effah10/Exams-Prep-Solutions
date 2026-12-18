-- 165: extend the single current subscription when a verified payment renews access.
-- A student may have only one trial/active subscription row.

create or replace function public.billing_fulfill_payment(
  p_reference text,
  p_outcome text,
  p_amount_pesewas integer,
  p_currency text,
  p_environment text,
  p_channel text,
  p_paid_at timestamptz,
  p_provider_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_current public.subscriptions%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_subscription_id uuid;
  v_reservation public.promotion_reservations%rowtype;
  v_late boolean := false;
  v_existing uuid;
  v_period interval;
begin
  select * into v_payment
  from public.payments
  where reference = p_reference
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_reference');
  end if;

  if v_payment.fulfilled_at is not null and v_payment.subscription_id is not null then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'status', v_payment.status,
      'subscriptionId', v_payment.subscription_id,
      'paymentId', v_payment.id
    );
  end if;

  select id into v_existing
  from public.subscriptions
  where payment_id = v_payment.id;

  if v_existing is not null then
    update public.payments
      set subscription_id = v_existing,
          fulfilled_at = coalesce(fulfilled_at, now()),
          status = 'success',
          paid_at = coalesce(paid_at, now())
      where id = v_payment.id;
    return jsonb_build_object('ok', true, 'idempotent', true, 'subscriptionId', v_existing, 'paymentId', v_payment.id);
  end if;

  if p_outcome in ('failed', 'abandoned', 'refunded', 'reversed') then
    if v_payment.status = 'success' and p_outcome in ('failed', 'abandoned') then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_payment.status, 'paymentId', v_payment.id);
    end if;

    update public.payments
      set status = p_outcome::public.payment_status,
          failure_reason = p_outcome,
          payment_channel = coalesce(p_channel, payment_channel),
          provider_response = coalesce(p_provider_response, provider_response),
          paid_at = case when p_outcome in ('refunded', 'reversed') then coalesce(paid_at, p_paid_at, now()) else null end
      where id = v_payment.id;

    if p_outcome in ('failed', 'abandoned') then
      perform public.billing_release_promotion(v_payment.id);
    end if;

    if p_outcome in ('refunded', 'reversed') and v_payment.subscription_id is not null then
      update public.subscriptions
        set status = 'cancelled',
            cancelled_at = now()
        where id = v_payment.subscription_id
          and status in ('trial', 'active');
    end if;

    return jsonb_build_object('ok', true, 'status', p_outcome, 'paymentId', v_payment.id);
  end if;

  if p_outcome <> 'success' then
    return jsonb_build_object('ok', false, 'reason', 'not_success', 'status', v_payment.status, 'paymentId', v_payment.id);
  end if;

  if v_payment.currency <> 'GHS' or upper(coalesce(p_currency, '')) <> 'GHS' then
    return jsonb_build_object('ok', false, 'reason', 'currency_mismatch', 'paymentId', v_payment.id);
  end if;

  if v_payment.environment <> p_environment then
    return jsonb_build_object('ok', false, 'reason', 'environment_mismatch', 'paymentId', v_payment.id);
  end if;

  if v_payment.total_pesewas is null or p_amount_pesewas is distinct from v_payment.total_pesewas then
    update public.payments
      set failure_reason = 'amount_mismatch',
          provider_response = coalesce(p_provider_response, provider_response)
      where id = v_payment.id;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch', 'paymentId', v_payment.id);
  end if;

  if v_payment.status in ('refunded', 'reversed') then
    return jsonb_build_object('ok', false, 'reason', 'closed', 'paymentId', v_payment.id);
  end if;

  select * into v_plan
  from public.subscription_plans
  where id = v_payment.plan_id;

  if not found or v_plan.slug not in ('weekly', 'monthly', 'yearly') then
    return jsonb_build_object('ok', false, 'reason', 'plan_mismatch', 'paymentId', v_payment.id);
  end if;

  v_period := case v_plan.slug
    when 'weekly' then interval '7 days'
    when 'monthly' then interval '1 month'
    else interval '1 year'
  end;

  update public.subscriptions
    set status = 'expired'
    where student_id = v_payment.student_id
      and status in ('trial', 'active')
      and expires_at <= now();

  select * into v_current
  from public.subscriptions
  where student_id = v_payment.student_id
    and status in ('trial', 'active')
  order by created_at desc
  limit 1
  for update;

  -- Unused trial, paid or admin time stays on the account.
  -- The purchased period is added after the current expiry.
  -- The purchased plan's benefits apply from confirmation, because one current
  -- subscription row carries the active plan.
  if v_current.id is not null and v_current.expires_at > now() then
    v_start := v_current.expires_at;
    v_end := v_current.expires_at + v_period;
    update public.subscriptions
      set plan_id = v_payment.plan_id,
          status = 'active',
          source = 'payment',
          expires_at = v_end,
          payment_id = v_payment.id,
          cancelled_at = null
      where id = v_current.id
      returning id into v_subscription_id;
  else
    v_start := now();
    v_end := v_start + v_period;
    insert into public.subscriptions (
      student_id, plan_id, status, source, starts_at, expires_at, payment_id
    ) values (
      v_payment.student_id, v_payment.plan_id, 'active', 'payment', v_start, v_end, v_payment.id
    )
    returning id into v_subscription_id;
  end if;

  if v_payment.promotion_id is not null then
    select * into v_reservation
    from public.promotion_reservations
    where payment_id = v_payment.id
    for update;

    v_late := v_reservation.id is not null and (
      v_reservation.status = 'released'
      or v_reservation.expires_at <= now()
    );

    if v_reservation.id is null then
      insert into public.promotion_reservations (
        promotion_id, student_id, payment_id, status, discount_pesewas, expires_at
      ) values (
        v_payment.promotion_id, v_payment.student_id, v_payment.id, 'honoured_late', v_payment.discount_pesewas, now()
      );
      v_late := true;
    else
      update public.promotion_reservations
        set status = case when v_late then 'honoured_late' else 'redeemed' end
        where payment_id = v_payment.id;
    end if;

    insert into public.promotion_redemptions (
      promotion_id, student_id, payment_id, discount_pesewas, sale_pesewas, status
    ) values (
      v_payment.promotion_id,
      v_payment.student_id,
      v_payment.id,
      v_payment.discount_pesewas,
      v_payment.total_pesewas,
      case when v_late then 'honoured_late' else 'redeemed' end
    )
    on conflict (payment_id) do nothing;
  end if;

  update public.payments
    set status = 'success',
        paid_at = coalesce(p_paid_at, now()),
        payment_channel = coalesce(p_channel, payment_channel),
        provider_response = coalesce(p_provider_response, provider_response),
        subscription_id = v_subscription_id,
        access_starts_at = v_start,
        access_expires_at = v_end,
        fulfilled_at = now(),
        failure_reason = null,
        amount = round((v_payment.total_pesewas::numeric / 100), 2)
    where id = v_payment.id;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'status', 'success',
    'paymentId', v_payment.id,
    'subscriptionId', v_subscription_id,
    'accessStartsAt', v_start,
    'accessExpiresAt', v_end
  );
end;
$$;

revoke all on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) to service_role;

comment on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) is
  'Applies a verified purchase once and extends the single current subscription so unused trial or paid time is kept.';
