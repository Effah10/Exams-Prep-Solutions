-- Stage C2.1: student tutor conversations and turns.
-- Ownership is enforced in every RPC. Browser-supplied history is never trusted.
-- Prior assistant answers are context for later prompts; citations stay per turn/run.
--
-- Identity: p_student_id is the authenticated student from the application server
-- session (requireStudent → profile.id). RPCs are service_role only. When a JWT
-- subject is present it must match p_student_id; browser student ids are never used.
--
-- Append idempotency: repeating the same turn ids with identical content returns the
-- existing rows (safe after a lost response). Same id with different content raises
-- TUTOR_CONFLICT. Partial overlap of ids also raises TUTOR_CONFLICT.
--
-- Ordering: each turn receives a monotonic seq under a conversation row lock
-- (select … for update + advisory lock). list_turns orders by seq.
--
-- Stale parents: parent_turn_id must belong to the same student and conversation.
-- Null parent is allowed only on an empty conversation (root ask). A non-null parent
-- must be the current tip (highest seq). Older parents raise TUTOR_STALE_PARENT so
-- the client refreshes. Parents may also refer to earlier turns in the same append
-- batch (user → assistant pair). Concurrent tip races: first writer wins; losers
-- receive TUTOR_STALE_PARENT.
--
-- Do not apply automatically from agent work; owner applies when ready.

create table if not exists public.student_tutor_conversations (
  id uuid primary key,
  student_id uuid not null references auth.users (id),
  next_seq integer not null default 1 check (next_seq >= 1),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists student_tutor_conversations_student_updated_idx
  on public.student_tutor_conversations (student_id, updated_at desc);

alter table public.student_tutor_conversations enable row level security;
revoke all on table public.student_tutor_conversations from public, anon, authenticated;
grant select, insert, update on table public.student_tutor_conversations to service_role;

create table if not exists public.student_tutor_turns (
  id uuid primary key,
  conversation_id uuid not null references public.student_tutor_conversations (id) on delete cascade,
  student_id uuid not null references auth.users (id),
  seq integer not null check (seq >= 1),
  role text not null check (role in ('user', 'assistant')),
  question_text text not null check (char_length(question_text) between 1 and 500),
  retrieval_question text not null check (char_length(retrieval_question) between 1 and 500),
  subject_id uuid null references public.subjects (id),
  parent_turn_id uuid null references public.student_tutor_turns (id),
  run_id uuid null references public.student_tutor_ai_runs (id),
  answer_text text null check (answer_text is null or char_length(answer_text) between 1 and 4000),
  citation_ids jsonb not null default '[]'::jsonb
    check (jsonb_typeof(citation_ids) = 'array' and jsonb_array_length(citation_ids) <= 20),
  created_at timestamptz not null default timezone('utc', now()),
  unique (conversation_id, seq),
  check (
    (role = 'user' and answer_text is null and run_id is null and citation_ids = '[]'::jsonb)
    or (role = 'assistant' and answer_text is not null)
  )
);

create index if not exists student_tutor_turns_conversation_seq_idx
  on public.student_tutor_turns (conversation_id, seq asc);

create index if not exists student_tutor_turns_student_idx
  on public.student_tutor_turns (student_id, created_at desc);

alter table public.student_tutor_turns enable row level security;
revoke all on table public.student_tutor_turns from public, anon, authenticated;
grant select, insert, update on table public.student_tutor_turns to service_role;

create or replace function public.student_tutor_conversation_require_student(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_student_id is null then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  -- JWT subject, when present, must match the server-bound student id.
  if auth.uid() is not null and auth.uid() is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
end;
$fn$;

revoke all on function public.student_tutor_conversation_require_student(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.student_tutor_turn_payload(p_turn public.student_tutor_turns)
returns jsonb
language sql
immutable
set search_path = ''
as $fn$
  select jsonb_build_object(
    'id', p_turn.id,
    'conversationId', p_turn.conversation_id,
    'studentId', p_turn.student_id,
    'seq', p_turn.seq,
    'role', p_turn.role,
    'questionText', p_turn.question_text,
    'retrievalQuestion', p_turn.retrieval_question,
    'subjectId', p_turn.subject_id,
    'parentTurnId', p_turn.parent_turn_id,
    'runId', p_turn.run_id,
    'answerText', p_turn.answer_text,
    'citationIds', p_turn.citation_ids,
    'createdAt', p_turn.created_at
  );
$fn$;

revoke all on function public.student_tutor_turn_payload(public.student_tutor_turns)
  from public, anon, authenticated;
grant execute on function public.student_tutor_turn_payload(public.student_tutor_turns)
  to service_role;

create or replace function public.student_tutor_create_conversation(p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id uuid := gen_random_uuid();
  v_now timestamptz := timezone('utc', now());
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  insert into public.student_tutor_conversations (id, student_id, next_seq, created_at, updated_at)
  values (v_id, p_student_id, 1, v_now, v_now);
  return jsonb_build_object(
    'id', v_id,
    'studentId', p_student_id,
    'createdAt', v_now,
    'updatedAt', v_now
  );
end;
$fn$;

revoke all on function public.student_tutor_create_conversation(uuid) from public, anon, authenticated;
grant execute on function public.student_tutor_create_conversation(uuid) to service_role;

create or replace function public.student_tutor_get_conversation(p_student_id uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_row public.student_tutor_conversations%rowtype;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  select * into v_row
  from public.student_tutor_conversations
  where id = p_conversation_id;
  if not found then
    return null;
  end if;
  if v_row.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'studentId', v_row.student_id,
    'createdAt', v_row.created_at,
    'updatedAt', v_row.updated_at
  );
end;
$fn$;

revoke all on function public.student_tutor_get_conversation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.student_tutor_get_conversation(uuid, uuid) to service_role;

create or replace function public.student_tutor_list_turns(
  p_student_id uuid,
  p_conversation_id uuid,
  p_limit integer default 8
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_owner uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 8), 20));
  v_turns jsonb;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  select student_id into v_owner
  from public.student_tutor_conversations
  where id = p_conversation_id;
  if v_owner is null then
    return jsonb_build_object('turns', '[]'::jsonb);
  end if;
  if v_owner is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(public.student_tutor_turn_payload(turn) order by turn.seq asc), '[]'::jsonb)
  into v_turns
  from (
    select *
    from public.student_tutor_turns
    where conversation_id = p_conversation_id
      and student_id = p_student_id
    order by seq desc
    limit v_limit
  ) turn;

  return jsonb_build_object('turns', v_turns);
end;
$fn$;

revoke all on function public.student_tutor_list_turns(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.student_tutor_list_turns(uuid, uuid, integer) to service_role;

create or replace function public.student_tutor_append_turns(
  p_student_id uuid,
  p_conversation_id uuid,
  p_turns jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_conv public.student_tutor_conversations%rowtype;
  v_item jsonb;
  v_role text;
  v_id uuid;
  v_parent uuid;
  v_run uuid;
  v_subject uuid;
  v_question text;
  v_retrieval text;
  v_answer text;
  v_citations jsonb;
  v_now timestamptz := timezone('utc', now());
  v_out jsonb := '[]'::jsonb;
  v_batch_len integer;
  v_ids uuid[] := array[]::uuid[];
  v_existing_count integer;
  v_tip_id uuid;
  v_tip_seq integer;
  v_seq integer;
  v_existing public.student_tutor_turns%rowtype;
  v_run_row public.student_tutor_ai_runs%rowtype;
  v_parent_row public.student_tutor_turns%rowtype;
  v_batch_parent_ok boolean;
  v_citation jsonb;
  v_citation_id uuid;
  i integer;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);

  if p_conversation_id is null or p_turns is null or jsonb_typeof(p_turns) <> 'array' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_batch_len := jsonb_array_length(p_turns);
  if v_batch_len < 1 or v_batch_len > 4 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  -- Serialize appends for one conversation: tip + seq stay deterministic under concurrency.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('student-tutor-conversation:' || p_conversation_id::text, 0)
  );

  select * into v_conv
  from public.student_tutor_conversations
  where id = p_conversation_id
  for update;
  if not found or v_conv.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  for v_item in select value from jsonb_array_elements(p_turns)
  loop
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is null then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if v_id = any (v_ids) then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_ids := array_append(v_ids, v_id);
  end loop;

  select count(*)::integer into v_existing_count
  from public.student_tutor_turns
  where id = any (v_ids);

  if v_existing_count = v_batch_len then
    -- Idempotent replay after a lost response: same ids, same content.
    for i in 1 .. v_batch_len
    loop
      v_item := p_turns -> (i - 1);
      v_id := (v_item ->> 'id')::uuid;
      select * into v_existing from public.student_tutor_turns where id = v_id;
      if not found
         or v_existing.conversation_id is distinct from p_conversation_id
         or v_existing.student_id is distinct from p_student_id then
        raise exception 'TUTOR_CONFLICT' using errcode = 'P0001';
      end if;

      v_role := nullif(btrim(coalesce(v_item ->> 'role', '')), '');
      v_parent := nullif(v_item ->> 'parentTurnId', '')::uuid;
      v_run := nullif(v_item ->> 'runId', '')::uuid;
      v_subject := nullif(v_item ->> 'subjectId', '')::uuid;
      v_question := btrim(coalesce(v_item ->> 'questionText', ''));
      if not (v_item ? 'retrievalQuestion') then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
      v_retrieval := btrim(coalesce(v_item ->> 'retrievalQuestion', ''));
      v_answer := nullif(btrim(coalesce(v_item ->> 'answerText', '')), '');
      v_citations := coalesce(v_item -> 'citationIds', '[]'::jsonb);
      if jsonb_typeof(v_citations) <> 'array' then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;

      if v_existing.role is distinct from v_role
         or v_existing.question_text is distinct from v_question
         or v_existing.retrieval_question is distinct from v_retrieval
         or v_existing.subject_id is distinct from v_subject
         or v_existing.parent_turn_id is distinct from v_parent
         or v_existing.run_id is distinct from v_run
         or v_existing.answer_text is distinct from v_answer
         or v_existing.citation_ids is distinct from v_citations then
        raise exception 'TUTOR_CONFLICT' using errcode = 'P0001';
      end if;

      v_out := v_out || jsonb_build_array(public.student_tutor_turn_payload(v_existing));
    end loop;
    return jsonb_build_object('turns', v_out, 'idempotent', true);
  end if;

  if v_existing_count > 0 then
    raise exception 'TUTOR_CONFLICT' using errcode = 'P0001';
  end if;

  select id, seq into v_tip_id, v_tip_seq
  from public.student_tutor_turns
  where conversation_id = p_conversation_id
  order by seq desc
  limit 1;

  for v_item in select value from jsonb_array_elements(p_turns)
  loop
    v_role := nullif(btrim(coalesce(v_item ->> 'role', '')), '');
    v_id := nullif(v_item ->> 'id', '')::uuid;
    v_parent := nullif(v_item ->> 'parentTurnId', '')::uuid;
    v_run := nullif(v_item ->> 'runId', '')::uuid;
    v_subject := nullif(v_item ->> 'subjectId', '')::uuid;
    v_question := btrim(coalesce(v_item ->> 'questionText', ''));
    if not (v_item ? 'retrievalQuestion') then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    v_retrieval := btrim(coalesce(v_item ->> 'retrievalQuestion', ''));
    v_answer := nullif(btrim(coalesce(v_item ->> 'answerText', '')), '');
    v_citations := coalesce(v_item -> 'citationIds', '[]'::jsonb);

    if v_id is null or v_role not in ('user', 'assistant') then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if char_length(v_question) < 1 or char_length(v_question) > 500 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if char_length(v_retrieval) < 1 or char_length(v_retrieval) > 500 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_citations) <> 'array' or jsonb_array_length(v_citations) > 20 then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
    for v_citation in select value from jsonb_array_elements(v_citations)
    loop
      begin
        v_citation_id := nullif(v_citation #>> '{}', '')::uuid;
      exception when invalid_text_representation then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end;
      if v_citation_id is null or jsonb_typeof(v_citation) <> 'string' then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
    end loop;

    if v_role = 'user' then
      if v_answer is not null or v_run is not null or jsonb_array_length(v_citations) <> 0 then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
    else
      if v_answer is null or char_length(v_answer) > 4000 then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
    end if;

    if v_parent is null then
      if v_tip_id is not null then
        raise exception 'TUTOR_STALE_PARENT' using errcode = 'P0001';
      end if;
    else
      -- Parent may be an earlier turn in this batch (user → assistant) or the DB tip.
      select exists (
        select 1
        from jsonb_array_elements(p_turns) with ordinality as earlier(value, ord)
        where (earlier.value ->> 'id')::uuid = v_parent
          and earlier.ord < (
            select cur.ord
            from jsonb_array_elements(p_turns) with ordinality as cur(value, ord)
            where (cur.value ->> 'id')::uuid = v_id
            limit 1
          )
      ) into v_batch_parent_ok;

      if coalesce(v_batch_parent_ok, false) then
        if exists (
          select 1 from public.student_tutor_turns existing_parent
          where existing_parent.id = v_parent
            and (
              existing_parent.conversation_id is distinct from p_conversation_id
              or existing_parent.student_id is distinct from p_student_id
            )
        ) then
          raise exception 'TUTOR_INVALID' using errcode = 'P0001';
        end if;
      else
        if v_tip_id is distinct from v_parent then
          raise exception 'TUTOR_STALE_PARENT' using errcode = 'P0001';
        end if;
        select * into v_parent_row
        from public.student_tutor_turns
        where id = v_parent;
        if not found
           or v_parent_row.conversation_id is distinct from p_conversation_id
           or v_parent_row.student_id is distinct from p_student_id then
          raise exception 'TUTOR_INVALID' using errcode = 'P0001';
        end if;
      end if;
    end if;

    if v_run is not null then
      if v_role <> 'assistant' then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
      select * into v_run_row
      from public.student_tutor_ai_runs
      where id = v_run;
      if not found or v_run_row.student_id is distinct from p_student_id then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
      -- Assistant turns may attach only a completed successful run for this student.
      if v_run_row.status is distinct from 'succeeded' then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
    end if;

    v_seq := v_conv.next_seq;
    insert into public.student_tutor_turns (
      id, conversation_id, student_id, seq, role, question_text, retrieval_question,
      subject_id, parent_turn_id, run_id, answer_text, citation_ids, created_at
    ) values (
      v_id, p_conversation_id, p_student_id, v_seq, v_role, v_question, v_retrieval,
      v_subject, v_parent, v_run, v_answer, v_citations, v_now
    );
    v_conv.next_seq := v_seq + 1;
    v_tip_id := v_id;
    v_tip_seq := v_seq;
    v_now := v_now + interval '1 millisecond';

    select * into v_existing from public.student_tutor_turns where id = v_id;
    v_out := v_out || jsonb_build_array(public.student_tutor_turn_payload(v_existing));
  end loop;

  update public.student_tutor_conversations
  set updated_at = timezone('utc', now()),
      next_seq = v_conv.next_seq
  where id = p_conversation_id;

  return jsonb_build_object('turns', v_out, 'idempotent', false);
end;
$fn$;

revoke all on function public.student_tutor_append_turns(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.student_tutor_append_turns(uuid, uuid, jsonb) to service_role;
