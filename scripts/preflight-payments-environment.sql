-- Read only. Run this yourself against the target database before migration 164.
-- Do not treat a local disposable database as production evidence.
-- Migration 164 adds payments.environment as NOT NULL DEFAULT 'test', so every
-- existing payment row would be labelled test.

select
  count(*) as payment_count,
  count(*) filter (where status = 'success') as success_count,
  count(*) filter (where status = 'pending') as pending_count,
  count(*) filter (where status = 'failed') as failed_count,
  count(*) filter (where status = 'abandoned') as abandoned_count,
  min(created_at) as oldest_payment,
  max(created_at) as newest_payment
from public.payments;

select status, count(*) as records
from public.payments
group by status
order by status;
