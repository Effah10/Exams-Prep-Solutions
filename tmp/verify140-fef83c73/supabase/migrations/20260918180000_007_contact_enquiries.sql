-- Public contact enquiries. Inserts are performed by the server with the
-- service role. Browser roles cannot insert, update, delete or list rows.
-- Administrators may read rows through RLS so a later support UI can reuse them.

create table public.contact_enquiries (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique
    check (reference ~ '^EPS-[A-Z0-9]{6,12}$'),
  client_submission_id uuid not null unique,
  full_name text not null
    check (char_length(trim(full_name)) between 2 and 80),
  email text not null
    check (char_length(trim(email)) between 5 and 254),
  topic text not null
    check (topic in ('general', 'account', 'subjects', 'plans', 'technical', 'correction')),
  message text not null
    check (char_length(trim(message)) between 10 and 2000),
  transaction_reference text
    check (transaction_reference is null or char_length(trim(transaction_reference)) between 1 and 80),
  page_or_question_ref text
    check (page_or_question_ref is null or char_length(trim(page_or_question_ref)) between 1 and 200),
  locale text not null
    check (locale in ('en', 'fr', 'it')),
  user_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index contact_enquiries_created_at_idx
  on public.contact_enquiries (created_at desc);

create index contact_enquiries_topic_created_at_idx
  on public.contact_enquiries (topic, created_at desc);

create table public.contact_enquiry_rate_limits (
  key_hash text primary key check (char_length(key_hash) = 64),
  window_started_at timestamptz not null,
  hit_count integer not null check (hit_count >= 0),
  updated_at timestamptz not null default now()
);

create or replace function public.consume_contact_enquiry_rate_limit(
  p_key_hash text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  started_at timestamptz;
  hits integer;
begin
  if p_key_hash is null or char_length(p_key_hash) <> 64 or p_limit < 1 or p_window_seconds < 1 then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_key_hash));

  select window_started_at, hit_count
    into started_at, hits
    from public.contact_enquiry_rate_limits
    where key_hash = p_key_hash
    for update;

  if not found then
    insert into public.contact_enquiry_rate_limits (key_hash, window_started_at, hit_count)
    values (p_key_hash, now(), 1);
    return true;
  end if;

  if started_at <= now() - make_interval(secs => p_window_seconds) then
    update public.contact_enquiry_rate_limits
      set window_started_at = now(),
          hit_count = 1,
          updated_at = now()
      where key_hash = p_key_hash;
    return true;
  end if;

  if hits >= p_limit then
    return false;
  end if;

  update public.contact_enquiry_rate_limits
    set hit_count = hit_count + 1,
        updated_at = now()
    where key_hash = p_key_hash;

  return true;
end;
$$;

alter table public.contact_enquiries enable row level security;
alter table public.contact_enquiry_rate_limits enable row level security;

revoke all on table public.contact_enquiries from public, anon, authenticated;
revoke all on table public.contact_enquiry_rate_limits from public, anon, authenticated;
revoke all on function public.consume_contact_enquiry_rate_limit(text, integer, integer) from public, anon, authenticated;

grant select on table public.contact_enquiries to authenticated;
grant all on table public.contact_enquiries to service_role;
grant all on table public.contact_enquiry_rate_limits to service_role;
grant execute on function public.consume_contact_enquiry_rate_limit(text, integer, integer) to service_role;

create policy contact_enquiries_admin_select
  on public.contact_enquiries
  for select
  to authenticated
  using (public.is_admin());

comment on table public.contact_enquiries is
  'Public contact form enquiries. Written by the server with the service role. Visitors have no direct access. Until an admin support UI exists, the owner can select rows in the Supabase SQL editor, ordered by created_at desc.';

comment on function public.consume_contact_enquiry_rate_limit(text, integer, integer) is
  'Durable per-key rate limit for public contact submissions. Service role only.';
    