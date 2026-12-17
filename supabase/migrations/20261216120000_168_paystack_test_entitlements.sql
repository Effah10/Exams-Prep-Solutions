-- TEST access is tracked per purchase and never references public.subscriptions.
create table public.billing_test_accounts (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  revoked_at timestamptz
);

alter table public.payments add column billing_test_admitted boolean not null default false;

create function public.billing_stamp_test_admission()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.billing_test_admitted := new.environment = 'test' and exists (
    select 1 from public.billing_test_accounts
    where student_id = new.student_id and revoked_at is null
  );
  if new.provider = 'paystack' and new.environment = 'test'
     and new.quote_fingerprint is not null and not new.billing_test_admitted then
    raise exception 'Billing TEST checkout requires an approved tester' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.billing_stamp_test_admission() from public, anon, authenticated;
create trigger billing_stamp_test_admission before insert on public.payments
  for each row execute function public.billing_stamp_test_admission();

create table public.billing_test_entitlements (
  payment_id uuid primary key references public.payments(id) on delete restrict,
  student_id uuid not null references public.billing_test_accounts(student_id) on delete restrict,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > starts_at)
);

create index billing_test_entitlements_current
  on public.billing_test_entitlements (student_id, expires_at desc)
  where revoked_at is null;

alter table public.billing_test_accounts enable row level security;
alter table public.billing_test_entitlements enable row level security;
revoke all on public.billing_test_accounts, public.billing_test_entitlements from public, anon, authenticated, service_role;
grant select, insert, update on public.billing_test_accounts to service_role;
grant select on public.billing_test_entitlements to service_role;

create function public.billing_fulfill_test_payment(
  p_reference text, p_outcome text, p_amount_pesewas integer, p_currency text,
  p_environment text, p_channel text, p_paid_at timestamptz, p_provider_response jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  period interval;
  starts timestamptz;
  expires timestamptz;
begin
  if p_environment is distinct from 'test'
     or p_outcome is null or p_outcome not in ('success','failed','abandoned','refunded','reversed') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_test_outcome');
  end if;

  select * into payment from public.payments
    where reference = p_reference and environment = 'test' for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_test_reference');
  end if;
  if payment.subscription_id is not null or payment.promotion_id is not null then
    return jsonb_build_object('ok', false, 'reason', 'legacy_or_promotional_payment');
  end if;

  -- Lock the approved account so purchases and reversals for it are serialised.
  perform 1 from public.billing_test_accounts where student_id = payment.student_id for update;
  if not found or not payment.billing_test_admitted then
    return jsonb_build_object('ok', false, 'reason', 'test_account_not_approved');
  end if;
  if p_currency is distinct from 'GHS' or payment.currency is distinct from 'GHS'
     or p_amount_pesewas is distinct from payment.total_pesewas then
    return jsonb_build_object('ok', false, 'reason', 'amount_or_currency_mismatch');
  end if;

  if payment.status in ('refunded','reversed')
     or (payment.status = 'success' and p_outcome not in ('refunded','reversed')) then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', payment.status);
  end if;

  if p_outcome in ('refunded','reversed') then
    select greatest(starts_at, now()), greatest(expires_at, now()) into starts, expires
      from public.billing_test_entitlements where payment_id = payment.id and revoked_at is null;
    update public.billing_test_entitlements
      set revoked_at = now() where payment_id = payment.id and revoked_at is null;
    if expires > starts then
      -- Remove only unused time. Stored payment receipt dates remain historical.
      update public.billing_test_entitlements
        set starts_at = starts_at - (expires - starts),
            expires_at = expires_at - (expires - starts)
        where student_id = payment.student_id and revoked_at is null and starts_at >= expires;
    end if;
    update public.payments set status = p_outcome::public.payment_status, access_reverted_at = now(),
      provider_response = coalesce(p_provider_response, provider_response) where id = payment.id;
  elsif p_outcome in ('failed','abandoned') then
    update public.payments set status = p_outcome::public.payment_status,
      provider_response = coalesce(p_provider_response, provider_response) where id = payment.id;
  else
    select case slug when 'weekly' then interval '7 days'
      when 'monthly' then interval '1 month' when 'yearly' then interval '1 year' end
      into period from public.subscription_plans where id = payment.plan_id;
    if period is null then
      return jsonb_build_object('ok', false, 'reason', 'plan_mismatch');
    end if;
    select greatest(now(), max(expires_at)) into starts from public.billing_test_entitlements
      where student_id = payment.student_id and revoked_at is null;
    expires := starts + period;
    insert into public.billing_test_entitlements (payment_id, student_id, plan_id, starts_at, expires_at)
      values (payment.id, payment.student_id, payment.plan_id, starts, expires);
    update public.payments set status = 'success', paid_at = coalesce(p_paid_at, now()),
      payment_channel = coalesce(p_channel, payment_channel),
      provider_response = coalesce(p_provider_response, provider_response),
      access_starts_at = starts, access_expires_at = expires, fulfilled_at = now(),
      failure_reason = null, amount = round(payment.total_pesewas::numeric / 100, 2)
      where id = payment.id;
  end if;
  return jsonb_build_object('ok', true, 'status', p_outcome, 'paymentId', payment.id);
end;
$$;

revoke all on function public.billing_fulfill_test_payment(text,text,integer,text,text,text,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function public.billing_fulfill_test_payment(text,text,integer,text,text,text,timestamptz,jsonb)
  to service_role;

-- Preserve the released LIVE implementation, but make it unreachable for TEST.
alter function public.billing_fulfill_payment(text,text,integer,text,text,text,timestamptz,jsonb)
  rename to billing_fulfill_live_payment_internal;
revoke all on function public.billing_fulfill_live_payment_internal(text,text,integer,text,text,text,timestamptz,jsonb)
  from public, anon, authenticated, service_role;

create function public.billing_fulfill_payment(
  p_reference text, p_outcome text, p_amount_pesewas integer, p_currency text,
  p_environment text, p_channel text, p_paid_at timestamptz, p_provider_response jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if p_environment is null or p_environment not in ('test','live') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_environment');
  end if;
  if p_outcome is null or p_outcome not in ('success','failed','abandoned','refunded','reversed') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_outcome');
  end if;
  if exists (select 1 from public.payments where reference = p_reference
      and environment is distinct from p_environment) then
    return jsonb_build_object('ok', false, 'reason', 'environment_mismatch');
  end if;
  if p_environment = 'test' then
    return public.billing_fulfill_test_payment(p_reference, p_outcome, p_amount_pesewas,
      p_currency, p_environment, p_channel, p_paid_at, p_provider_response);
  else
    return public.billing_fulfill_live_payment_internal(p_reference, p_outcome, p_amount_pesewas,
      p_currency, p_environment, p_channel, p_paid_at, p_provider_response);
  end if;
end;
$$;

revoke all on function public.billing_fulfill_payment(text,text,integer,text,text,text,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function public.billing_fulfill_payment(text,text,integer,text,text,text,timestamptz,jsonb)
  to service_role;

create function public.billing_my_test_access()
returns table (starts_at timestamptz, expires_at timestamptz, plan_name text, plan_slug text)
language sql stable security definer set search_path = ''
as $$
  select e.starts_at, e.expires_at, p.name::text, p.slug::text
  from public.billing_test_entitlements e
  join public.billing_test_accounts a using (student_id)
  join public.subscription_plans p on p.id = e.plan_id
  where e.student_id = auth.uid() and a.revoked_at is null and e.revoked_at is null
    and e.starts_at <= now() and e.expires_at > now()
  order by e.expires_at desc limit 1
$$;
revoke all on function public.billing_my_test_access() from public, anon;
grant execute on function public.billing_my_test_access() to authenticated;
