-- 163: record refunded and reversed Paystack outcomes distinctly.
-- New enum values must commit before later migrations use them.

alter type public.payment_status add value if not exists 'refunded';
alter type public.payment_status add value if not exists 'reversed';
