-- Include approved TEST access in the existing student entitlement gate.
create or replace function public.has_active_entitlement(p_student_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.student_id = p_student_id and s.status in ('trial', 'active')
      and s.starts_at <= now() and s.expires_at > now()
  ) or (
    p_student_id = auth.uid() and exists (select 1 from public.billing_my_test_access())
  ) is true;
$$;
