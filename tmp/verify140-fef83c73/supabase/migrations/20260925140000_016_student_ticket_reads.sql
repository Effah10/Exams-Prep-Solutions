-- Student support ticket read tracking + unread aggregates.
-- Local review only — do not apply remotely until explicitly requested.
-- Does not modify migrations 014 or 015.
--
-- Unread definition (single source of truth everywhere):
--   A ticket is unread for its student when at least one PUBLIC staff reply
--   exists (is_admin_reply = true AND is_internal = false) that has NOT been
--   recorded in support_ticket_reply_reads for that student.
-- Internal notes, student replies, and ticket metadata updates never create
-- student unread activity.
--
-- Read boundary is the set of reply IDs the student actually viewed in an
-- active conversation. Timestamp / sequence watermarks are intentionally
-- avoided: identical created_at, future clocks, and delayed commits are unsafe.

-- ---------------------------------------------------------------------------
-- Per-reply read receipts (displayed public staff replies only)
-- ---------------------------------------------------------------------------

create table if not exists public.support_ticket_reply_reads (
  student_id uuid not null references public.profiles (id) on delete cascade,
  reply_id uuid not null references public.support_ticket_replies (id) on delete cascade,
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (student_id, reply_id)
);

create index if not exists support_ticket_reply_reads_student_ticket_idx
  on public.support_ticket_reply_reads (student_id, ticket_id);

create index if not exists support_ticket_reply_reads_ticket_idx
  on public.support_ticket_reply_reads (ticket_id);

-- Speeds unread existence checks: public staff replies per ticket.
create index if not exists support_ticket_replies_public_staff_ticket_idx
  on public.support_ticket_replies (ticket_id, created_at)
  where is_admin_reply = true and is_internal = false;

comment on table public.support_ticket_reply_reads is
  'Public staff reply IDs a student has actively viewed. Not tied to support_tickets.updated_at or reply created_at watermarks.';

comment on column public.support_ticket_reply_reads.reply_id is
  'Must be a public staff reply on ticket_id; enforced by mark-read RPC validation.';

alter table public.support_ticket_reply_reads enable row level security;

revoke all on table public.support_ticket_reply_reads from anon, authenticated;
grant select on table public.support_ticket_reply_reads to authenticated;
-- Writes only via security-definer RPC (no direct INSERT/UPDATE for authenticated).

drop policy if exists support_ticket_reply_reads_select_own on public.support_ticket_reply_reads;
create policy support_ticket_reply_reads_select_own
  on public.support_ticket_reply_reads
  for select
  to authenticated
  using (
    student_id = auth.uid()
    and public.is_active_student()
  );

-- ---------------------------------------------------------------------------
-- Unread ticket count (lightweight aggregate)
-- ---------------------------------------------------------------------------

create or replace function public.student_unread_support_ticket_count()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select count(*)::integer
    into v_count
    from public.support_tickets t
   where t.student_id = v_uid
     and exists (
       select 1
         from public.support_ticket_replies r
        where r.ticket_id = t.id
          and r.is_admin_reply = true
          and r.is_internal = false
          and not exists (
            select 1
              from public.support_ticket_reply_reads rd
             where rd.student_id = v_uid
               and rd.reply_id = r.id
          )
     );

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.student_unread_support_ticket_count() from public, anon, authenticated;
grant execute on function public.student_unread_support_ticket_count() to authenticated;

comment on function public.student_unread_support_ticket_count() is
  'Count of own tickets that have at least one unread public staff reply ID. Internal notes excluded. Requires active student.';

-- ---------------------------------------------------------------------------
-- Activity enrichment for a set of owned tickets (preview + unread)
-- ---------------------------------------------------------------------------

create or replace function public.student_support_ticket_activity(
  p_ticket_ids uuid[]
)
returns table (
  ticket_id uuid,
  has_unread boolean,
  preview text,
  preview_at timestamptz,
  first_unread_at timestamptz,
  first_unread_reply_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_ticket_ids is null or cardinality(p_ticket_ids) = 0 then
    return;
  end if;

  -- Cap batch size to keep the enrichment path light.
  if cardinality(p_ticket_ids) > 50 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- Deduplicate while preserving order is unnecessary; distinct is enough.
  select array_agg(distinct x)
    into v_ids
    from unnest(p_ticket_ids) as x;

  return query
  select
    t.id as ticket_id,
    exists (
      select 1
        from public.support_ticket_replies r
       where r.ticket_id = t.id
         and r.is_admin_reply = true
         and r.is_internal = false
         and not exists (
           select 1
             from public.support_ticket_reply_reads rd
            where rd.student_id = v_uid
              and rd.reply_id = r.id
         )
    ) as has_unread,
    left(coalesce(lp.message, t.description), 180) as preview,
    coalesce(lp.created_at, t.created_at) as preview_at,
    fu.created_at as first_unread_at,
    fu.id as first_unread_reply_id
  from public.support_tickets t
  left join lateral (
    select r.message, r.created_at
      from public.support_ticket_replies r
     where r.ticket_id = t.id
       and r.is_internal = false
     order by r.created_at desc, r.id desc
     limit 1
  ) lp on true
  left join lateral (
    select r.id, r.created_at
      from public.support_ticket_replies r
     where r.ticket_id = t.id
       and r.is_admin_reply = true
       and r.is_internal = false
       and not exists (
         select 1
           from public.support_ticket_reply_reads rd
          where rd.student_id = v_uid
            and rd.reply_id = r.id
       )
     order by r.created_at asc, r.id asc
     limit 1
  ) fu on true
  where t.student_id = v_uid
    and t.id = any (v_ids);
end;
$$;

revoke all on function public.student_support_ticket_activity(uuid[]) from public, anon, authenticated;
grant execute on function public.student_support_ticket_activity(uuid[]) to authenticated;

comment on function public.student_support_ticket_activity(uuid[]) is
  'Owned-ticket unread flags (by unread reply ID), latest public preview (never internal), and first unread public staff reply. Max 50 ticket IDs.';

-- ---------------------------------------------------------------------------
-- Mark specifically displayed public reply IDs as read (idempotent)
-- ---------------------------------------------------------------------------

create or replace function public.student_mark_support_ticket_read(
  p_ticket_id uuid,
  p_reply_ids uuid[]
)
returns table (
  ticket_id uuid,
  marked_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_ids uuid[];
  v_marked integer := 0;
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_ticket_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_reply_ids is null then
    p_reply_ids := array[]::uuid[];
  end if;

  if cardinality(p_reply_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select *
    into v_ticket
    from public.support_tickets
   where id = p_ticket_id;

  if not found or v_ticket.student_id <> v_uid then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Only own-ticket public staff replies from the submitted ID list are accepted.
  -- Cross-account IDs, other tickets, student replies, and internal notes are ignored.
  select coalesce(array_agg(distinct r.id), array[]::uuid[])
    into v_ids
    from public.support_ticket_replies r
   where r.ticket_id = v_ticket.id
     and r.is_admin_reply = true
     and r.is_internal = false
     and r.id = any (p_reply_ids);

  if cardinality(v_ids) = 0 then
    ticket_id := v_ticket.id;
    marked_count := 0;
    return next;
    return;
  end if;

  with inserted as (
    insert into public.support_ticket_reply_reads as rd (
      student_id,
      reply_id,
      ticket_id,
      read_at
    )
    select
      v_uid,
      x.id,
      v_ticket.id,
      now()
    from unnest(v_ids) as x(id)
    on conflict (student_id, reply_id) do nothing
    returning 1
  )
  select count(*)::integer into v_marked from inserted;

  ticket_id := v_ticket.id;
  marked_count := coalesce(v_marked, 0);
  return next;
end;
$$;

revoke all on function public.student_mark_support_ticket_read(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.student_mark_support_ticket_read(uuid, uuid[]) to authenticated;

comment on function public.student_mark_support_ticket_read(uuid, uuid[]) is
  'Record specific displayed public staff reply IDs as read for the owning student. Idempotent. Ignores invalid/internal/foreign IDs. Does not touch support_tickets.updated_at.';
