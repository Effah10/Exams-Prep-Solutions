-- Serialize real checkout creation across tabs and concurrent requests.
-- Scope this to quoted Paystack checkouts so other payment paths are unaffected.
create unique index payments_paystack_open_checkout_unique
  on public.payments (student_id, environment)
  where provider = 'paystack' and status = 'pending' and quote_fingerprint is not null;
