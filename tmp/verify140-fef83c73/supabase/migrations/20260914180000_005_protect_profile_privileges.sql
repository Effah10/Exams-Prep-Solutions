-- Prevent authenticated clients from changing role or account status.
-- SQL editor and service-role calls have no auth.uid(), so first-admin promotion still works.

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'Profile role cannot be changed from the client';
  end if;

  if new.is_active is distinct from old.is_active then
    raise exception 'Account status cannot be changed from the client';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_protect_privileges on public.profiles;

create trigger profiles_protect_privileges
  before update on public.profiles
  for each row execute function public.protect_profile_privileges();

revoke all on function public.protect_profile_privileges() from public;

comment on function public.protect_profile_privileges() is
  'Stops authenticated users from updating profiles.role or profiles.is_active.';
