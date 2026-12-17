create table public.billing_email_jobs (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id),
  student_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('receipt','resend','expiry')),
  dedupe_key text not null,
  expires_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  provider_id text,
  last_error text,
  unique (payment_id, kind, dedupe_key)
);
alter table public.billing_email_jobs enable row level security;
revoke all on public.billing_email_jobs from public, anon, authenticated;
grant select, update on public.billing_email_jobs to service_role;

create function public.billing_queue_receipt_resend(p_reference text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  payment public.payments%rowtype;
begin
  perform 1 from public.profiles where id = auth.uid() and is_active for update;
  if not found then return false; end if;
  select * into payment from public.payments where reference = p_reference
    and student_id = auth.uid() and status = 'success' and fulfilled_at is not null for update;
  if not found or (payment.environment = 'test' and not exists (
    select 1 from public.billing_test_accounts where student_id = auth.uid() and revoked_at is null
  )) then return false; end if;
  if exists (select 1 from public.billing_email_jobs where payment_id = payment.id
    and kind = 'resend' and created_at > now() - interval '15 minutes')
    or (select count(*) from public.billing_email_jobs where student_id = auth.uid()
        and kind = 'resend' and created_at > now() - interval '24 hours') >= 3 then
    return false;
  end if;
  insert into public.billing_email_jobs(payment_id, student_id, kind, dedupe_key)
    values(payment.id, payment.student_id, 'resend', gen_random_uuid()::text);
  return true;
end;
$$;
revoke all on function public.billing_queue_receipt_resend(text) from public, anon, authenticated;
grant execute on function public.billing_queue_receipt_resend(text) to authenticated;

create function public.billing_claim_email_jobs()
returns setof public.billing_email_jobs language plpgsql security definer set search_path = ''
as $$
begin
  -- Recover verified receipts from the ledger without adding a failure path to fulfilment.
  insert into public.billing_email_jobs(payment_id, student_id, kind, dedupe_key)
    select id, student_id, 'receipt', 'verified' from public.payments
    where status = 'success' and fulfilled_at >= now() - interval '7 days'
  on conflict do nothing;

  insert into public.billing_email_jobs(payment_id, student_id, kind, dedupe_key, expires_at)
    select p.id, s.student_id, 'expiry', extract(epoch from s.expires_at)::text, s.expires_at
    from public.subscriptions s
    join lateral (
      select p.id from public.payments p where p.subscription_id = s.id
        and p.environment = 'live' and p.status = 'success'
      order by p.fulfilled_at desc, p.id limit 1
    ) p on true
    where s.status = 'active' and s.expires_at between now() and now() + interval '72 hours'
      and not exists (select 1 from public.subscriptions other
        where other.student_id = s.student_id and other.status in ('trial', 'active')
          and other.starts_at <= s.expires_at and other.expires_at > s.expires_at)
  on conflict do nothing;

  return query
    with due as (
      select j.id from public.billing_email_jobs j
      where j.sent_at is null and j.attempts < 6 and j.next_attempt_at <= now()
        and j.created_at > now() - interval '20 hours'
      order by j.next_attempt_at limit 20 for update skip locked
    )
    update public.billing_email_jobs j set attempts = j.attempts + 1,
      next_attempt_at = now() + (5 * (2 ^ j.attempts)) * interval '1 minute'
    from due where j.id = due.id returning j.*;
end;
$$;
revoke all on function public.billing_claim_email_jobs() from public, anon, authenticated;
grant execute on function public.billing_claim_email_jobs() to service_role;
