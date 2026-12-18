-- Read only. Run against the target database before applying the payment migrations.
-- Do not treat a local disposable database as production evidence.
-- 20261210121000_164_paystack_checkout_fulfilment.sql adds payments.environment as NOT NULL DEFAULT 'test', so every
-- existing payment row would be labelled test.

begin read only;

select name, to_regclass(name) is not null as present
from unnest(array[
  'public.profiles', 'public.payments', 'public.subscriptions', 'public.subscription_plans',
  'public.promotion_campaigns', 'public.promotion_reservations', 'public.promotion_redemptions',
  'public.payment_attributions', 'public.payment_webhook_events',
  'public.billing_test_accounts', 'public.billing_test_entitlements', 'public.billing_email_jobs'
]) as objects(name);

select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name in ('payments','subscriptions','billing_test_accounts','billing_test_entitlements')
order by table_name, ordinal_position;

select e.enumlabel
from pg_enum e where e.enumtypid = to_regtype('public.payment_status')
order by e.enumsortorder;

select p.oid::regprocedure as signature, p.prosecdef as security_definer,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
  md5(pg_get_functiondef(p.oid)) as definition_hash
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and (p.proname like 'billing\_%' escape '\' or p.proname in ('has_active_entitlement', 'student_has_active_entitlement'))
order by 1;

select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('payments','subscriptions','billing_test_entitlements')
order by tablename, indexname;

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

-- Discover manual applications by comparing these signatures and definitions with Git.
select p.oid::regprocedure as signature,
  position('billing_my_test_access' in pg_get_functiondef(p.oid)) > 0 as references_test_entitlement,
  pg_get_functiondef(p.oid) as definition
from pg_proc p
where p.oid in (
  to_regprocedure('public.has_active_entitlement(uuid)'),
  to_regprocedure('public.student_has_active_entitlement()')
);

-- Existing student access baseline, including admin-granted subscriptions.
select source, status, count(*) as subscription_count,
  md5(string_agg(to_jsonb(s)::text, ',' order by id)) as subscription_fingerprint
from public.subscriptions s group by source, status order by source, status;

rollback;
