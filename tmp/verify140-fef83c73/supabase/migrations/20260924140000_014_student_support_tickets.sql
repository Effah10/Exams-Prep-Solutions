-- Student support tickets hardening for the Help & Support centre.
-- Local review only — do not apply remotely until explicitly requested.
--
-- Status lifecycle (existing ticket_status enum; admin UI is a later stage):
--   open         — student just created the ticket, or a student reply reopened it
--   in_progress  — staff is working (admin update only)
--   waiting      — staff awaiting a student reply (admin update only)
--   resolved     — staff marked resolved (admin update only); a student reply reopens to open
--   closed       — terminal; students cannot reply
--
-- Authoritative write paths:
--   • Students create tickets only via student_create_support_ticket (security definer).
--   • Students reply only via student_reply_to_support_ticket (security definer).
--   • Direct authenticated INSERT into support_tickets is revoked.
--   • Direct authenticated INSERT into support_ticket_replies is admin-only (policy).
--   • Rate limits use auth.uid() + server-fixed allowances inside those RPCs.
--   • Students never set priority, status, assignment, is_admin_reply, or is_internal.
--   • New subject/description/message length rules are enforced in the write RPCs only.
--     Historical ticket text is not padded or rewritten; foundation CHECK (>= 1) stays so
--     status updates on short legacy rows do not fail.

-- ---------------------------------------------------------------------------
-- Extensions: install pgcrypto into extensions (Supabase convention) and call
-- digest / gen_random_bytes with a schema-qualified name. search_path = public
-- alone does not resolve those functions.
-- ---------------------------------------------------------------------------

create schema if not exists extensions;

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.support_tickets
  add column if not exists reference text,
  add column if not exists client_submission_id uuid;

alter table public.support_ticket_replies
  add column if not exists is_internal boolean not null default false,
  add column if not exists client_submission_id uuid;

-- Backfill references uniquely (no deletes, no subject/description rewrites).
-- Prefer id-derived codes; on collision widen the hex slice from the same id.
do $$
declare
  r record;
  candidate text;
  slice_len int;
  hex_id text;
begin
  for r in
    select id
    from public.support_tickets
    where reference is null
    order by created_at, id
  loop
    hex_id := upper(replace(r.id::text, '-', ''));
    slice_len := 8;
    loop
      candidate := 'EPS-T-' || substr(hex_id, 1, slice_len);
      exit when not exists (
        select 1
        from public.support_tickets t
        where t.reference = candidate
          and t.id <> r.id
      );
      slice_len := slice_len + 1;
      if slice_len > 12 then
        -- Extremely unlikely: fall back to md5-derived 12-char token (pg_catalog.md5).
        candidate := 'EPS-T-' || upper(substr(md5(r.id::text), 1, 12));
        exit;
      end if;
    end loop;

    update public.support_tickets
      set reference = candidate
      where id = r.id;
  end loop;
end;
$$;

update public.support_tickets
set client_submission_id = gen_random_uuid()
where client_submission_id is null;

alter table public.support_tickets
  alter column reference set not null,
  alter column client_submission_id set not null;

alter table public.support_tickets
  drop constraint if exists support_tickets_reference_format;

alter table public.support_tickets
  add constraint support_tickets_reference_format
  check (reference ~ '^EPS-T-[A-Z0-9]{6,12}$');

-- Intentionally do NOT tighten subject/description/message length CHECKs here.
-- Foundation keeps char_length(trim(...)) >= 1. New minima/maxima are enforced
-- only inside student_create_support_ticket / student_reply_to_support_ticket so
-- legacy short rows survive migration and later status-only updates.

create unique index if not exists support_tickets_reference_uidx
  on public.support_tickets (reference);

create unique index if not exists support_tickets_client_submission_uidx
  on public.support_tickets (client_submission_id);

create unique index if not exists support_ticket_replies_client_submission_uidx
  on public.support_ticket_replies (client_submission_id)
  where client_submission_id is not null;

create index if not exists support_tickets_student_updated_idx
  on public.support_tickets (student_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Rate limits (server-owned keys only; not callable with client-chosen allowance)
-- ---------------------------------------------------------------------------

create table if not exists public.support_ticket_rate_limits (
  key_hash text primary key check (char_length(key_hash) = 64),
  window_started_at timestamptz not null,
  hit_count integer not null check (hit_count >= 0),
  updated_at timestamptz not null default now()
);

alter table public.support_ticket_rate_limits enable row level security;

revoke all on table public.support_ticket_rate_limits from public, anon, authenticated;
grant all on table public.support_ticket_rate_limits to service_role;

-- Internal helper: fixed allowances, key derived only from uid + kind.
create or replace function public.support_ticket_rate_limit_consume_for_uid(
  p_uid uuid,
  p_kind text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_window_seconds integer := 3600;
  v_key_hash text;
  started_at timestamptz;
  hits integer;
begin
  if p_uid is null then
    return false;
  end if;

  if p_kind = 'create' then
    v_limit := 5;
  elsif p_kind = 'reply' then
    v_limit := 20;
  else
    return false;
  end if;

  v_key_hash := encode(extensions.digest(p_kind || ':' || p_uid::text, 'sha256'), 'hex');

  perform pg_advisory_xact_lock(hashtext(v_key_hash));

  select window_started_at, hit_count
    into started_at, hits
    from public.support_ticket_rate_limits
    where key_hash = v_key_hash
    for update;

  if not found then
    insert into public.support_ticket_rate_limits (key_hash, window_started_at, hit_count)
    values (v_key_hash, now(), 1);
    return true;
  end if;

  if started_at <= now() - make_interval(secs => v_window_seconds) then
    update public.support_ticket_rate_limits
      set window_started_at = now(),
          hit_count = 1,
          updated_at = now()
      where key_hash = v_key_hash;
    return true;
  end if;

  if hits >= v_limit then
    return false;
  end if;

  update public.support_ticket_rate_limits
    set hit_count = hit_count + 1,
        updated_at = now()
    where key_hash = v_key_hash;

  return true;
end;
$$;

revoke all on function public.support_ticket_rate_limit_consume_for_uid(uuid, text)
  from public, anon, authenticated, service_role;

-- Legacy signature kept for ops tooling only (service_role). Prefer the uid helper
-- from student RPCs so clients cannot choose the key or allowance.
create or replace function public.consume_support_ticket_rate_limit(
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
    from public.support_ticket_rate_limits
    where key_hash = p_key_hash
    for update;

  if not found then
    insert into public.support_ticket_rate_limits (key_hash, window_started_at, hit_count)
    values (p_key_hash, now(), 1);
    return true;
  end if;

  if started_at <= now() - make_interval(secs => p_window_seconds) then
    update public.support_ticket_rate_limits
      set window_started_at = now(),
          hit_count = 1,
          updated_at = now()
      where key_hash = p_key_hash;
    return true;
  end if;

  if hits >= p_limit then
    return false;
  end if;

  update public.support_ticket_rate_limits
    set hit_count = hit_count + 1,
        updated_at = now()
    where key_hash = p_key_hash;

  return true;
end;
$$;

revoke all on function public.consume_support_ticket_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_support_ticket_rate_limit(text, integer, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Touch ticket.updated_at when a non-internal reply is added
-- ---------------------------------------------------------------------------

create or replace function public.support_ticket_replies_touch_ticket()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_internal then
    return new;
  end if;

  update public.support_tickets
    set updated_at = now()
    where id = new.ticket_id;

  return new;
end;
$$;

drop trigger if exists support_ticket_replies_touch_ticket on public.support_ticket_replies;
create trigger support_ticket_replies_touch_ticket
  after insert on public.support_ticket_replies
  for each row
  execute function public.support_ticket_replies_touch_ticket();

-- ---------------------------------------------------------------------------
-- Student create RPC (authoritative path)
-- ---------------------------------------------------------------------------

create or replace function public.student_create_support_ticket(
  p_category public.ticket_category,
  p_subject text,
  p_description text,
  p_client_submission_id uuid
)
returns public.support_tickets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_subject text := trim(p_subject);
  v_description text := trim(p_description);
  v_ticket public.support_tickets%rowtype;
  v_reference text;
  v_hex text;
  v_attempt int;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_client_submission_id is null then
    raise exception 'invalid_submission' using errcode = '22023';
  end if;

  if v_subject is null or char_length(v_subject) < 5 or char_length(v_subject) > 120 then
    raise exception 'invalid_subject' using errcode = '22023';
  end if;

  if v_description is null or char_length(v_description) < 10 or char_length(v_description) > 4000 then
    raise exception 'invalid_description' using errcode = '22023';
  end if;

  select *
    into v_ticket
    from public.support_tickets
    where client_submission_id = p_client_submission_id;

  if found then
    if v_ticket.student_id = v_uid then
      return v_ticket;
    end if;
    raise exception 'submission_reuse' using errcode = '22023';
  end if;

  if not public.support_ticket_rate_limit_consume_for_uid(v_uid, 'create') then
    raise exception 'rate_limited' using errcode = 'P0003';
  end if;

  for v_attempt in 1..5 loop
    v_hex := upper(encode(extensions.gen_random_bytes(4), 'hex'));
    v_reference := 'EPS-T-' || v_hex;

    begin
      insert into public.support_tickets (
        student_id,
        category,
        subject,
        description,
        status,
        priority,
        reference,
        client_submission_id
      )
      values (
        v_uid,
        p_category,
        v_subject,
        v_description,
        'open',
        'medium',
        v_reference,
        p_client_submission_id
      )
      returning * into v_ticket;

      return v_ticket;
    exception
      when unique_violation then
        -- Idempotent replay if the same submission raced in.
        select *
          into v_ticket
          from public.support_tickets
          where client_submission_id = p_client_submission_id;
        if found then
          if v_ticket.student_id = v_uid then
            return v_ticket;
          end if;
          raise exception 'submission_reuse' using errcode = '22023';
        end if;
        -- Otherwise reference collision — retry with a new code.
        continue;
    end;
  end loop;

  raise exception 'ticket_create_failed' using errcode = 'P0001';
end;
$$;

revoke all on function public.student_create_support_ticket(
  public.ticket_category, text, text, uuid
) from public, anon, authenticated;
grant execute on function public.student_create_support_ticket(
  public.ticket_category, text, text, uuid
) to authenticated;

-- ---------------------------------------------------------------------------
-- Student reply RPC (authoritative path): ownership, closed, rate limit,
-- reopen waiting/resolved → open, idempotent client_submission_id
-- ---------------------------------------------------------------------------

-- Drop prior signatures if present from an earlier 014 draft.
drop function if exists public.student_reply_to_support_ticket(uuid, text);
drop function if exists public.student_reply_to_support_ticket(uuid, text, uuid);

create or replace function public.student_reply_to_support_ticket(
  p_ticket_id uuid,
  p_message text,
  p_client_submission_id uuid
)
returns public.support_ticket_replies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_reply public.support_ticket_replies%rowtype;
  v_message text := trim(p_message);
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_client_submission_id is null then
    raise exception 'invalid_submission' using errcode = '22023';
  end if;

  if v_message is null or char_length(v_message) < 1 or char_length(v_message) > 4000 then
    raise exception 'invalid_message' using errcode = '22023';
  end if;

  -- Fast path: exact idempotent match before locking.
  select *
    into v_reply
    from public.support_ticket_replies
    where client_submission_id = p_client_submission_id
      and ticket_id = p_ticket_id
      and author_id = v_uid
      and is_admin_reply = false
      and is_internal = false;

  if found then
    return v_reply;
  end if;

  -- Same submission id already used on a different ticket (or non-matching row).
  if exists (
    select 1
    from public.support_ticket_replies
    where client_submission_id = p_client_submission_id
  ) then
    raise exception 'submission_reuse' using errcode = '22023';
  end if;

  select *
    into v_ticket
    from public.support_tickets
    where id = p_ticket_id
    for update;

  if not found or v_ticket.student_id <> v_uid then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_ticket.status = 'closed' then
    raise exception 'ticket_closed' using errcode = 'P0001';
  end if;

  -- Recheck after the ticket lock so concurrent identical retries return the
  -- same reply instead of racing into a unique_violation on client_submission_id.
  select *
    into v_reply
    from public.support_ticket_replies
    where client_submission_id = p_client_submission_id
      and ticket_id = p_ticket_id
      and author_id = v_uid
      and is_admin_reply = false
      and is_internal = false;

  if found then
    return v_reply;
  end if;

  if exists (
    select 1
    from public.support_ticket_replies
    where client_submission_id = p_client_submission_id
  ) then
    raise exception 'submission_reuse' using errcode = '22023';
  end if;

  if not public.support_ticket_rate_limit_consume_for_uid(v_uid, 'reply') then
    raise exception 'rate_limited' using errcode = 'P0003';
  end if;

  begin
    insert into public.support_ticket_replies (
      ticket_id,
      author_id,
      message,
      is_admin_reply,
      is_internal,
      client_submission_id
    )
    values (
      v_ticket.id,
      v_uid,
      v_message,
      false,
      false,
      p_client_submission_id
    )
    returning * into v_reply;
  exception
    when unique_violation then
      select *
        into v_reply
        from public.support_ticket_replies
        where client_submission_id = p_client_submission_id
          and ticket_id = p_ticket_id
          and author_id = v_uid
          and is_admin_reply = false
          and is_internal = false;
      if found then
        return v_reply;
      end if;
      raise exception 'submission_reuse' using errcode = '22023';
  end;

  if v_ticket.status in ('waiting', 'resolved') then
    update public.support_tickets
      set status = 'open',
          updated_at = now()
      where id = v_ticket.id;
  end if;

  return v_reply;
end;
$$;

revoke all on function public.student_reply_to_support_ticket(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.student_reply_to_support_ticket(uuid, text, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Grants: students cannot INSERT tickets directly (RPC only).
-- Replies keep INSERT grant for admin policy only (student insert policy removed).
-- ---------------------------------------------------------------------------

revoke insert on table public.support_tickets from authenticated;
-- select + admin update remain from foundation grants

-- ---------------------------------------------------------------------------
-- RLS: drop every known policy on these tables, then recreate tightly.
-- ---------------------------------------------------------------------------

do $$
declare
  pol record;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('support_tickets', 'support_ticket_replies')
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      pol.policyname,
      pol.schemaname,
      pol.tablename
    );
  end loop;
end;
$$;

create policy support_tickets_select_own_or_admin
  on public.support_tickets
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

-- No INSERT policy for authenticated — student creates go through RPC.
create policy support_tickets_admin_update
  on public.support_tickets
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy support_ticket_replies_select_own_or_admin
  on public.support_ticket_replies
  for select
  to authenticated
  using (
    public.is_admin()
    or (
      is_internal = false
      and exists (
        select 1
        from public.support_tickets t
        where t.id = support_ticket_replies.ticket_id
          and t.student_id = auth.uid()
      )
    )
  );

-- Students have no INSERT policy. Admins may insert staff replies / internal notes.
create policy support_ticket_replies_insert_admin
  on public.support_ticket_replies
  for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and is_admin_reply = true
    and public.is_admin()
  );

comment on column public.support_tickets.reference is
  'Public ticket reference shown to students (EPS-T-…). Generated server-side.';

comment on column public.support_tickets.client_submission_id is
  'Idempotency key for student ticket creation.';

comment on column public.support_ticket_replies.is_internal is
  'Staff-only note. Hidden from students by RLS when true.';

comment on column public.support_ticket_replies.client_submission_id is
  'Idempotency key for student replies. Null allowed for admin inserts.';

comment on function public.student_create_support_ticket(public.ticket_category, text, text, uuid) is
  'Authoritative student ticket create. Forces open/medium, owns student_id, rate-limits by auth.uid(), idempotent on client_submission_id. Length rules enforced here only.';

comment on function public.student_reply_to_support_ticket(uuid, text, uuid) is
  'Authoritative student reply. Ownership + closed guard + uid rate limit + reopen waiting/resolved. Idempotent on (client_submission_id, ticket_id, author, non-admin, non-internal); rejects submission reuse across tickets. Rechecks after ticket lock.';

comment on function public.support_ticket_rate_limit_consume_for_uid(uuid, text) is
  'Internal rate limit keyed by auth uid and kind (create|reply). Not granted to clients. Uses extensions.digest.';

comment on function public.consume_support_ticket_rate_limit(text, integer, integer) is
  'Service-role ops helper only. Student paths must use support_ticket_rate_limit_consume_for_uid.';
