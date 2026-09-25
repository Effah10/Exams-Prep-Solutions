-- Admin support inbox: authoritative staff write RPCs + inbox indexes.
-- Local review only — do not apply remotely until explicitly requested.
-- Does not modify migration 014.
--
-- Student paths remain unchanged:
--   student_create_support_ticket / student_reply_to_support_ticket
--
-- Staff writes go through:
--   admin_update_support_ticket  — status/priority with optimistic concurrency
--   admin_reply_to_support_ticket — public reply or internal note
--
-- Direct authenticated UPDATE on tickets and INSERT on replies are revoked so
-- clients cannot bypass the closed-reopen / internal-note rules.
--
-- Authorization uses public.is_admin() (role = admin AND is_active = true).
-- Audit rows are written inside these security-definer RPCs (same transaction)
-- so direct RPC callers cannot bypass logging. Message bodies are never logged.

-- ---------------------------------------------------------------------------
-- Inbox indexes
-- ---------------------------------------------------------------------------

create index if not exists support_tickets_updated_at_idx
  on public.support_tickets (updated_at desc);

create index if not exists support_tickets_status_updated_idx
  on public.support_tickets (status, updated_at desc);

create index if not exists support_tickets_category_updated_idx
  on public.support_tickets (category, updated_at desc);

create index if not exists support_tickets_priority_updated_idx
  on public.support_tickets (priority, updated_at desc);

-- ---------------------------------------------------------------------------
-- Admin update ticket (status / priority)
-- ---------------------------------------------------------------------------

create or replace function public.admin_update_support_ticket(
  p_ticket_id uuid,
  p_status public.ticket_status,
  p_priority public.ticket_priority,
  p_expected_updated_at timestamptz
)
returns public.support_tickets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_prev_status public.ticket_status;
  v_prev_priority public.ticket_priority;
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_ticket_id is null
     or p_expected_updated_at is null
     or p_status is null
     or p_priority is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select *
    into v_ticket
    from public.support_tickets
    where id = p_ticket_id
    for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_ticket.updated_at is distinct from p_expected_updated_at then
    raise exception 'concurrent_modification' using errcode = 'P0001';
  end if;

  v_prev_status := v_ticket.status;
  v_prev_priority := v_ticket.priority;

  update public.support_tickets
    set status = p_status,
        priority = p_priority,
        updated_at = now()
    where id = v_ticket.id
    returning * into v_ticket;

  insert into public.admin_audit_logs (
    admin_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    v_uid,
    'update_support_ticket',
    'support_tickets',
    v_ticket.id,
    jsonb_build_object(
      'status', v_ticket.status,
      'priority', v_ticket.priority,
      'previous_status', v_prev_status,
      'previous_priority', v_prev_priority
    )
  );

  return v_ticket;
end;
$$;

revoke all on function public.admin_update_support_ticket(
  uuid, public.ticket_status, public.ticket_priority, timestamptz
) from public, anon, authenticated;
grant execute on function public.admin_update_support_ticket(
  uuid, public.ticket_status, public.ticket_priority, timestamptz
) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin reply / internal note
-- ---------------------------------------------------------------------------

create or replace function public.admin_reply_to_support_ticket(
  p_ticket_id uuid,
  p_message text,
  p_is_internal boolean,
  p_client_submission_id uuid,
  p_expected_updated_at timestamptz,
  p_reopen_if_closed boolean default false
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
  v_internal boolean := coalesce(p_is_internal, false);
  v_reopen boolean := coalesce(p_reopen_if_closed, false);
  v_did_reopen boolean := false;
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_ticket_id is null or p_client_submission_id is null or p_expected_updated_at is null then
    raise exception 'invalid_input' using errcode = '22023';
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
      and is_admin_reply = true
      and is_internal is not distinct from v_internal
      and message = v_message;

  if found then
    return v_reply;
  end if;

  -- Same submission id already used with different ticket/author/visibility/message.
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

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Recheck after the ticket lock (and BEFORE concurrency token check) so
  -- concurrent identical retries return the original reply instead of racing
  -- into concurrent_modification or unique_violation.
  select *
    into v_reply
    from public.support_ticket_replies
    where client_submission_id = p_client_submission_id
      and ticket_id = p_ticket_id
      and author_id = v_uid
      and is_admin_reply = true
      and is_internal is not distinct from v_internal
      and message = v_message;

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

  if v_ticket.updated_at is distinct from p_expected_updated_at then
    raise exception 'concurrent_modification' using errcode = 'P0001';
  end if;

  -- Public replies to closed tickets require an explicit reopen.
  -- Internal notes never change student-visible status.
  if not v_internal and v_ticket.status = 'closed' then
    if not v_reopen then
      raise exception 'ticket_closed' using errcode = 'P0001';
    end if;

    update public.support_tickets
      set status = 'open',
          updated_at = now()
      where id = v_ticket.id
      returning * into v_ticket;

    v_did_reopen := true;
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
      true,
      v_internal,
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
          and is_admin_reply = true
          and is_internal is not distinct from v_internal
          and message = v_message;
      if found then
        return v_reply;
      end if;
      raise exception 'submission_reuse' using errcode = '22023';
  end;

  -- Touch updated_at for internal notes too so concurrency tokens advance.
  -- (Non-internal replies already touch via trigger; keep path consistent.)
  if v_internal then
    update public.support_tickets
      set updated_at = now()
      where id = v_ticket.id;
  end if;

  insert into public.admin_audit_logs (
    admin_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    v_uid,
    case when v_internal then 'create_support_internal_note' else 'create_support_reply' end,
    'support_ticket_replies',
    v_reply.id,
    jsonb_build_object(
      'ticket_id', v_reply.ticket_id,
      'is_internal', v_reply.is_internal,
      'message_length', char_length(v_message),
      'reopened', v_did_reopen
    )
  );

  return v_reply;
end;
$$;

revoke all on function public.admin_reply_to_support_ticket(
  uuid, text, boolean, uuid, timestamptz, boolean
) from public, anon, authenticated;
grant execute on function public.admin_reply_to_support_ticket(
  uuid, text, boolean, uuid, timestamptz, boolean
) to authenticated;

-- ---------------------------------------------------------------------------
-- Close direct write bypasses for authenticated clients
-- (security-definer RPCs still write as the function owner)
-- ---------------------------------------------------------------------------

revoke update on table public.support_tickets from authenticated;
revoke insert on table public.support_ticket_replies from authenticated;

-- Drop policies that only mattered for direct authenticated writes.
drop policy if exists support_tickets_admin_update on public.support_tickets;
drop policy if exists support_ticket_replies_insert_admin on public.support_ticket_replies;

-- SELECT policies from 014 remain:
--   support_tickets_select_own_or_admin
--   support_ticket_replies_select_own_or_admin (hides is_internal from students)

comment on function public.admin_update_support_ticket(uuid, public.ticket_status, public.ticket_priority, timestamptz) is
  'Authoritative admin status/priority update. Requires is_admin() (active admin). Rejects null status/priority. Optimistic lock via expected updated_at. Writes admin_audit_logs in the same transaction (no message bodies).';

comment on function public.admin_reply_to_support_ticket(uuid, text, boolean, uuid, timestamptz, boolean) is
  'Authoritative admin public reply or internal note. Requires is_admin(). Exact idempotency on (client_submission_id, ticket, author, visibility, message) with post-lock recheck before concurrency token; unique_violation safe. Internal notes do not change status. Closed public replies require explicit reopen. Audits new inserts only (ids + metadata, never message body).';
