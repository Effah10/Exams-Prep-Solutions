-- 164: Paystack checkout quotes, promotions and exactly-once fulfilment.
-- Reuses subscription_plans, subscriptions, payments and payment_webhook_events.
-- Does not edit migrations 157-162.

alter table public.payments
  drop constraint if exists payments_amount_check;

alter table public.payments
  add constraint payments_amount_check check (amount >= 0);

alter table public.payments
  add column if not exists environment text not null default 'test'
    check (environment in ('test', 'live')),
  add column if not exists plan_price_pesewas integer check (plan_price_pesewas is null or plan_price_pesewas >= 0),
  add column if not exists discount_pesewas integer not null default 0 check (discount_pesewas >= 0),
  add column if not exists fee_pesewas integer not null default 0 check (fee_pesewas >= 0),
  add column if not exists total_pesewas integer check (total_pesewas is null or total_pesewas >= 0),
  add column if not exists fee_policy text check (fee_policy is null or fee_policy in ('absorb', 'student')),
  add column if not exists promo_code text,
  add column if not exists promotion_id uuid,
  add column if not exists quote_expires_at timestamptz,
  add column if not exists quote_fingerprint text,
  add column if not exists access_starts_at timestamptz,
  add column if not exists access_expires_at timestamptz,
  add column if not exists fulfilled_at timestamptz,
  add column if not exists authorization_url text,
  add column if not exists preferred_method text,
  add column if not exists failure_reason text,
  add column if not exists initialized_at timestamptz,
  add column if not exists quote_breakdown jsonb not null default '{}'::jsonb;

alter table public.subscriptions
  add column if not exists payment_id uuid unique references public.payments (id) on delete restrict;

create table if not exists public.promotion_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 1),
  code text not null check (char_length(trim(code)) >= 2),
  discount_type text not null check (discount_type in ('percent', 'fixed')),
  percent_off numeric(5, 2) check (percent_off is null or (percent_off > 0 and percent_off <= 100)),
  amount_off_pesewas integer check (amount_off_pesewas is null or amount_off_pesewas > 0),
  eligible_plans text[] not null default array['weekly', 'monthly', 'yearly']::text[],
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  usage_limit integer check (usage_limit is null or usage_limit > 0),
  per_student_limit integer check (per_student_limit is null or per_student_limit > 0),
  status text not null default 'active' check (status in ('active', 'paused', 'expired')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (discount_type = 'percent' and percent_off is not null and amount_off_pesewas is null)
    or (discount_type = 'fixed' and amount_off_pesewas is not null and percent_off is null)
  ),
  check (ends_at is null or ends_at > starts_at)
);

create unique index if not exists promotion_campaigns_code_lower_idx
  on public.promotion_campaigns (lower(code));

create table if not exists public.promotion_reservations (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references public.promotion_campaigns (id) on delete restrict,
  student_id uuid not null references public.profiles (id) on delete restrict,
  payment_id uuid not null unique references public.payments (id) on delete cascade,
  status text not null default 'reserved' check (status in ('reserved', 'redeemed', 'released', 'honoured_late')),
  discount_pesewas integer not null check (discount_pesewas >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists promotion_reservations_promo_idx
  on public.promotion_reservations (promotion_id, status, expires_at);

create table if not exists public.promotion_redemptions (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references public.promotion_campaigns (id) on delete restrict,
  student_id uuid not null references public.profiles (id) on delete restrict,
  payment_id uuid not null unique references public.payments (id) on delete restrict,
  discount_pesewas integer not null check (discount_pesewas >= 0),
  sale_pesewas integer not null check (sale_pesewas >= 0),
  status text not null default 'redeemed' check (status in ('redeemed', 'honoured_late')),
  created_at timestamptz not null default now()
);

-- Campaign attribution is stored separately from discount calculation so a future
-- referral programme can reward verified purchases without changing price math.
create table if not exists public.payment_attributions (
  payment_id uuid primary key references public.payments (id) on delete cascade,
  campaign_code text,
  source text,
  created_at timestamptz not null default now()
);

alter table public.payments
  drop constraint if exists payments_promotion_id_fkey;

alter table public.payments
  add constraint payments_promotion_id_fkey
  foreign key (promotion_id) references public.promotion_campaigns (id) on delete set null;

alter table public.promotion_campaigns enable row level security;
alter table public.promotion_reservations enable row level security;
alter table public.promotion_redemptions enable row level security;
alter table public.payment_attributions enable row level security;

revoke all on table public.promotion_campaigns from anon, authenticated;
revoke all on table public.promotion_reservations from anon, authenticated;
revoke all on table public.promotion_redemptions from anon, authenticated;
revoke all on table public.payment_attributions from anon, authenticated;

grant select on table public.promotion_campaigns to authenticated;
grant select on table public.promotion_reservations to authenticated;
grant select on table public.promotion_redemptions to authenticated;
grant select on table public.payment_attributions to authenticated;

drop policy if exists promotion_campaigns_admin_read on public.promotion_campaigns;
create policy promotion_campaigns_admin_read
  on public.promotion_campaigns
  for select to authenticated
  using ((select public.admin_has_permission('payments.view')));

drop policy if exists promotion_reservations_admin_read on public.promotion_reservations;
create policy promotion_reservations_admin_read
  on public.promotion_reservations
  for select to authenticated
  using ((select public.admin_has_permission('payments.view')));

drop policy if exists promotion_redemptions_admin_read on public.promotion_redemptions;
create policy promotion_redemptions_admin_read
  on public.promotion_redemptions
  for select to authenticated
  using ((select public.admin_has_permission('payments.view')));

drop policy if exists payment_attributions_admin_read on public.payment_attributions;
create policy payment_attributions_admin_read
  on public.payment_attributions
  for select to authenticated
  using ((select public.admin_has_permission('payments.view')));

drop trigger if exists promotion_campaigns_set_updated_at on public.promotion_campaigns;
create trigger promotion_campaigns_set_updated_at
  before update on public.promotion_campaigns
  for each row execute function public.set_updated_at();

create or replace function public.billing_reserve_promotion(
  p_payment_id uuid,
  p_student_id uuid,
  p_code text,
  p_plan_slug text,
  p_discount_pesewas integer,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_promo public.promotion_campaigns%rowtype;
  v_existing public.promotion_reservations%rowtype;
  v_used integer;
  v_student_used integer;
  v_code text := lower(trim(coalesce(p_code, '')));
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  select * into v_existing
  from public.promotion_reservations
  where payment_id = p_payment_id;

  if found and v_existing.status in ('reserved', 'redeemed', 'honoured_late') then
    return jsonb_build_object('ok', true, 'promotionId', v_existing.promotion_id, 'reused', true);
  end if;

  select * into v_promo
  from public.promotion_campaigns
  where lower(code) = v_code
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_promo.status = 'paused' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_promo.status = 'expired' or (v_promo.ends_at is not null and v_promo.ends_at <= now()) or v_promo.starts_at > now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if not (p_plan_slug = any (v_promo.eligible_plans)) then
    return jsonb_build_object('ok', false, 'reason', 'ineligible');
  end if;

  select count(*) into v_used
  from public.promotion_reservations r
  where r.promotion_id = v_promo.id
    and (
      r.status in ('redeemed', 'honoured_late')
      or (r.status = 'reserved' and r.expires_at > now())
    );

  if v_promo.usage_limit is not null and v_used >= v_promo.usage_limit then
    return jsonb_build_object('ok', false, 'reason', 'exhausted');
  end if;

  select count(*) into v_student_used
  from public.promotion_reservations r
  where r.promotion_id = v_promo.id
    and r.student_id = p_student_id
    and (
      r.status in ('redeemed', 'honoured_late')
      or (r.status = 'reserved' and r.expires_at > now())
    );

  if v_promo.per_student_limit is not null and v_student_used >= v_promo.per_student_limit then
    return jsonb_build_object('ok', false, 'reason', 'exhausted');
  end if;

  insert into public.promotion_reservations (
    promotion_id, student_id, payment_id, status, discount_pesewas, expires_at
  ) values (
    v_promo.id, p_student_id, p_payment_id, 'reserved', greatest(p_discount_pesewas, 0), p_expires_at
  )
  on conflict (payment_id) do update
    set promotion_id = excluded.promotion_id,
        status = 'reserved',
        discount_pesewas = excluded.discount_pesewas,
        expires_at = excluded.expires_at
    where public.promotion_reservations.status = 'released';

  update public.payments
    set promotion_id = v_promo.id,
        promo_code = v_promo.code
    where id = p_payment_id
      and student_id = p_student_id;

  return jsonb_build_object('ok', true, 'promotionId', v_promo.id, 'code', v_promo.code);
end;
$$;

create or replace function public.billing_release_promotion(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.promotion_reservations
    set status = 'released'
    where payment_id = p_payment_id
      and status = 'reserved';
end;
$$;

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
  v_start timestamptz;
  v_end timestamptz;
  v_subscription_id uuid;
  v_reservation public.promotion_reservations%rowtype;
  v_late boolean := false;
  v_existing uuid;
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

  -- Preserve unused trial, paid or admin time by starting the new period after the
  -- latest unexpired window. A plan change keeps the previous benefits until that
  -- window ends; the purchased plan's benefits apply from the new start.
  select max(expires_at) into v_start
  from public.subscriptions
  where student_id = v_payment.student_id
    and status in ('trial', 'active')
    and expires_at > now();

  if v_start is null or v_start < now() then
    v_start := now();
  end if;

  v_end := case v_plan.slug
    when 'weekly' then v_start + interval '7 days'
    when 'monthly' then v_start + interval '1 month'
    else v_start + interval '1 year'
  end;

  insert into public.subscriptions (
    student_id, plan_id, status, source, starts_at, expires_at, payment_id
  ) values (
    v_payment.student_id, v_payment.plan_id, 'active', 'payment', v_start, v_end, v_payment.id
  )
  returning id into v_subscription_id;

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

revoke all on function public.billing_reserve_promotion(uuid, uuid, text, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.billing_release_promotion(uuid) from public, anon, authenticated;
revoke all on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) from public, anon, authenticated;

grant execute on function public.billing_reserve_promotion(uuid, uuid, text, text, integer, timestamptz) to service_role;
grant execute on function public.billing_release_promotion(uuid) to service_role;
grant execute on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) to service_role;

comment on function public.billing_fulfill_payment(text, text, integer, text, text, text, timestamptz, jsonb) is
  'Applies a verified Paystack or zero-value purchase once. Late success after a promo reservation expires still grants access and records the quoted discount as honoured_late.';

do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    where t.relname = 'payments'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%paid_at%'
  loop
    execute format('alter table public.payments drop constraint %I', v_name);
  end loop;
end;
$$;

alter table public.payments
  add constraint payments_paid_at_status_check check (
    (status = 'success' and paid_at is not null)
    or (status in ('refunded', 'reversed') and paid_at is not null)
    or (status not in ('success', 'refunded', 'reversed') and paid_at is null)
  );
