-- Stage C2.2: saved chat workspace on top of migration 078.
-- Titles, conversation listing, older-turn paging, answer versions, allowance status.
-- Apply locally only until the owner authorises hosted. Do not invent plan pricing.

-- ---------------------------------------------------------------------------
-- Conversations: title from the first question (no provider call).
-- ---------------------------------------------------------------------------
alter table public.student_tutor_conversations
  add column if not exists title text
    check (title is null or char_length(btrim(title)) between 1 and 120);

comment on column public.student_tutor_conversations.title is
  'Display title derived from the first user question. Never model-generated.';

-- ---------------------------------------------------------------------------
-- Answer versions: regenerations of one assistant turn. Citations stay per version.
-- ---------------------------------------------------------------------------
create table if not exists public.student_tutor_answer_versions (
  id uuid primary key,
  turn_id uuid not null references public.student_tutor_turns (id) on delete cascade,
  conversation_id uuid not null references public.student_tutor_conversations (id) on delete cascade,
  student_id uuid not null references auth.users (id),
  version_number integer not null check (version_number >= 1),
  run_id uuid null references public.student_tutor_ai_runs (id),
  answer_text text not null check (char_length(answer_text) between 1 and 4000),
  citation_ids jsonb not null default '[]'::jsonb
    check (jsonb_typeof(citation_ids) = 'array' and jsonb_array_length(citation_ids) <= 20),
  created_at timestamptz not null default timezone('utc', now()),
  unique (turn_id, version_number)
);

create index if not exists student_tutor_answer_versions_turn_idx
  on public.student_tutor_answer_versions (turn_id, version_number asc);

alter table public.student_tutor_answer_versions enable row level security;
revoke all on table public.student_tutor_answer_versions from public, anon, authenticated;
grant select, insert, update on table public.student_tutor_answer_versions to service_role;

alter table public.student_tutor_turns
  add column if not exists active_version integer null check (active_version is null or active_version >= 1);

-- ---------------------------------------------------------------------------
-- List conversations for the Recent chats panel (owned only).
-- ---------------------------------------------------------------------------
create or replace function public.student_tutor_list_conversations(
  p_student_id uuid,
  p_limit integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 30), 50));
  v_rows jsonb;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);

  select coalesce(jsonb_agg(payload order by sort_updated desc), '[]'::jsonb)
  into v_rows
  from (
    select
      c.updated_at as sort_updated,
      jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'createdAt', c.created_at,
        'updatedAt', c.updated_at
      ) as payload
    from public.student_tutor_conversations c
    where c.student_id = p_student_id
    order by c.updated_at desc
    limit v_limit
  ) listed;

  return jsonb_build_object('conversations', v_rows);
end;
$fn$;

revoke all on function public.student_tutor_list_conversations(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.student_tutor_list_conversations(uuid, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Replace list_turns to support loading older history (before_seq cursor).
-- Model context stays bounded in the app; the UI can page further back.
-- ---------------------------------------------------------------------------
create or replace function public.student_tutor_list_turns(
  p_student_id uuid,
  p_conversation_id uuid,
  p_limit integer default 8,
  p_before_seq integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_owner uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 8), 40));
  v_turns jsonb;
  v_has_more boolean := false;
  v_min_seq integer;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  select student_id into v_owner
  from public.student_tutor_conversations
  where id = p_conversation_id;
  if v_owner is null then
    return jsonb_build_object('turns', '[]'::jsonb, 'hasMore', false);
  end if;
  if v_owner is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(public.student_tutor_turn_payload(turn) order by turn.seq asc), '[]'::jsonb),
         min(turn.seq)
  into v_turns, v_min_seq
  from (
    select *
    from public.student_tutor_turns
    where conversation_id = p_conversation_id
      and student_id = p_student_id
      and (p_before_seq is null or seq < p_before_seq)
    order by seq desc
    limit v_limit
  ) turn;

  if v_min_seq is not null then
    select exists (
      select 1 from public.student_tutor_turns
      where conversation_id = p_conversation_id
        and student_id = p_student_id
        and seq < v_min_seq
    ) into v_has_more;
  end if;

  return jsonb_build_object('turns', v_turns, 'hasMore', coalesce(v_has_more, false));
end;
$fn$;

revoke all on function public.student_tutor_list_turns(uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.student_tutor_list_turns(uuid, uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.student_tutor_list_turns(uuid, uuid, integer, integer)
  to service_role;
-- Keep the 3-arg form for older callers by wrapping.
create or replace function public.student_tutor_list_turns(
  p_student_id uuid,
  p_conversation_id uuid,
  p_limit integer default 8
)
returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select public.student_tutor_list_turns(p_student_id, p_conversation_id, p_limit, null);
$fn$;
revoke all on function public.student_tutor_list_turns(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.student_tutor_list_turns(uuid, uuid, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Patch append_turns: set title from the first user question when empty.
-- Also seed version 1 when an assistant turn is first inserted.
-- ---------------------------------------------------------------------------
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
  v_title_seed text;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);

  if p_conversation_id is null or p_turns is null or jsonb_typeof(p_turns) <> 'array' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  v_batch_len := jsonb_array_length(p_turns);
  if v_batch_len < 1 or v_batch_len > 4 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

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
      if v_run_row.status is distinct from 'succeeded' then
        raise exception 'TUTOR_INVALID' using errcode = 'P0001';
      end if;
    end if;

    v_seq := v_conv.next_seq;
    insert into public.student_tutor_turns (
      id, conversation_id, student_id, seq, role, question_text, retrieval_question,
      subject_id, parent_turn_id, run_id, answer_text, citation_ids, created_at, active_version
    ) values (
      v_id, p_conversation_id, p_student_id, v_seq, v_role, v_question, v_retrieval,
      v_subject, v_parent, v_run, v_answer, v_citations, v_now,
      case when v_role = 'assistant' then 1 else null end
    );

    if v_role = 'assistant' and v_answer is not null then
      insert into public.student_tutor_answer_versions (
        id, turn_id, conversation_id, student_id, version_number, run_id, answer_text, citation_ids, created_at
      ) values (
        gen_random_uuid(), v_id, p_conversation_id, p_student_id, 1, v_run, v_answer, v_citations, v_now
      );
    end if;

    if v_role = 'user' and v_conv.title is null then
      v_title_seed := left(v_question, 120);
      update public.student_tutor_conversations
      set title = v_title_seed
      where id = p_conversation_id and title is null;
      v_conv.title := v_title_seed;
    end if;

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

  return jsonb_build_object('turns', v_out, 'idempotent', false, 'title', v_conv.title);
end;
$fn$;

revoke all on function public.student_tutor_append_turns(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.student_tutor_append_turns(uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Append a regenerated answer version for an existing assistant turn.
-- ---------------------------------------------------------------------------
create or replace function public.student_tutor_append_answer_version(
  p_student_id uuid,
  p_conversation_id uuid,
  p_assistant_turn_id uuid,
  p_version_id uuid,
  p_run_id uuid,
  p_answer_text text,
  p_citation_ids jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_turn public.student_tutor_turns%rowtype;
  v_run public.student_tutor_ai_runs%rowtype;
  v_next integer;
  v_citations jsonb := coalesce(p_citation_ids, '[]'::jsonb);
  v_answer text := btrim(coalesce(p_answer_text, ''));
  v_now timestamptz := timezone('utc', now());
  v_existing public.student_tutor_answer_versions%rowtype;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  if p_version_id is null or p_assistant_turn_id is null or p_conversation_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if char_length(v_answer) < 1 or char_length(v_answer) > 4000 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_citations) <> 'array' or jsonb_array_length(v_citations) > 20 then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('student-tutor-conversation:' || p_conversation_id::text, 0)
  );

  select * into v_turn
  from public.student_tutor_turns
  where id = p_assistant_turn_id
  for update;
  if not found
     or v_turn.conversation_id is distinct from p_conversation_id
     or v_turn.student_id is distinct from p_student_id
     or v_turn.role is distinct from 'assistant' then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  select * into v_existing from public.student_tutor_answer_versions where id = p_version_id;
  if found then
    if v_existing.turn_id is distinct from p_assistant_turn_id
       or v_existing.student_id is distinct from p_student_id
       or v_existing.answer_text is distinct from v_answer
       or v_existing.citation_ids is distinct from v_citations
       or v_existing.run_id is distinct from p_run_id then
      raise exception 'TUTOR_CONFLICT' using errcode = 'P0001';
    end if;
    return jsonb_build_object(
      'id', v_existing.id,
      'turnId', v_existing.turn_id,
      'versionNumber', v_existing.version_number,
      'runId', v_existing.run_id,
      'answerText', v_existing.answer_text,
      'citationIds', v_existing.citation_ids,
      'createdAt', v_existing.created_at,
      'idempotent', true
    );
  end if;

  if p_run_id is not null then
    select * into v_run from public.student_tutor_ai_runs where id = p_run_id;
    if not found or v_run.student_id is distinct from p_student_id or v_run.status is distinct from 'succeeded' then
      raise exception 'TUTOR_INVALID' using errcode = 'P0001';
    end if;
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next
  from public.student_tutor_answer_versions
  where turn_id = p_assistant_turn_id;

  insert into public.student_tutor_answer_versions (
    id, turn_id, conversation_id, student_id, version_number, run_id, answer_text, citation_ids, created_at
  ) values (
    p_version_id, p_assistant_turn_id, p_conversation_id, p_student_id, v_next, p_run_id, v_answer, v_citations, v_now
  )
  returning * into v_existing;

  update public.student_tutor_turns
  set answer_text = v_answer,
      citation_ids = v_citations,
      run_id = p_run_id,
      active_version = v_next
  where id = p_assistant_turn_id;

  update public.student_tutor_conversations
  set updated_at = v_now
  where id = p_conversation_id;

  return jsonb_build_object(
    'id', v_existing.id,
    'turnId', v_existing.turn_id,
    'versionNumber', v_existing.version_number,
    'runId', v_existing.run_id,
    'answerText', v_existing.answer_text,
    'citationIds', v_existing.citation_ids,
    'createdAt', v_existing.created_at,
    'idempotent', false
  );
end;
$fn$;

revoke all on function public.student_tutor_append_answer_version(uuid, uuid, uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.student_tutor_append_answer_version(uuid, uuid, uuid, uuid, uuid, text, jsonb)
  to service_role;

create or replace function public.student_tutor_list_answer_versions(
  p_student_id uuid,
  p_assistant_turn_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_turn public.student_tutor_turns%rowtype;
  v_rows jsonb;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  select * into v_turn from public.student_tutor_turns where id = p_assistant_turn_id;
  if not found or v_turn.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id,
    'turnId', v.turn_id,
    'versionNumber', v.version_number,
    'runId', v.run_id,
    'answerText', v.answer_text,
    'citationIds', v.citation_ids,
    'createdAt', v.created_at
  ) order by v.version_number asc), '[]'::jsonb)
  into v_rows
  from public.student_tutor_answer_versions v
  where v.turn_id = p_assistant_turn_id
    and v.student_id = p_student_id;

  return jsonb_build_object(
    'versions', v_rows,
    'activeVersion', v_turn.active_version
  );
end;
$fn$;

revoke all on function public.student_tutor_list_answer_versions(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.student_tutor_list_answer_versions(uuid, uuid)
  to service_role;

create or replace function public.student_tutor_set_active_answer_version(
  p_student_id uuid,
  p_assistant_turn_id uuid,
  p_version_number integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_turn public.student_tutor_turns%rowtype;
  v_ver public.student_tutor_answer_versions%rowtype;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  select * into v_turn from public.student_tutor_turns where id = p_assistant_turn_id for update;
  if not found or v_turn.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_ver
  from public.student_tutor_answer_versions
  where turn_id = p_assistant_turn_id
    and version_number = p_version_number
    and student_id = p_student_id;
  if not found then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  update public.student_tutor_turns
  set answer_text = v_ver.answer_text,
      citation_ids = v_ver.citation_ids,
      run_id = v_ver.run_id,
      active_version = v_ver.version_number
  where id = p_assistant_turn_id;

  return jsonb_build_object(
    'turnId', p_assistant_turn_id,
    'activeVersion', v_ver.version_number,
    'answerText', v_ver.answer_text,
    'citationIds', v_ver.citation_ids,
    'runId', v_ver.run_id
  );
end;
$fn$;

revoke all on function public.student_tutor_set_active_answer_version(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.student_tutor_set_active_answer_version(uuid, uuid, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Branch: copy earlier turns into a new conversation for Edit question.
-- ---------------------------------------------------------------------------
create or replace function public.student_tutor_branch_conversation(
  p_student_id uuid,
  p_source_conversation_id uuid,
  p_before_user_turn_id uuid,
  p_new_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_source public.student_tutor_conversations%rowtype;
  v_cut public.student_tutor_turns%rowtype;
  v_now timestamptz := timezone('utc', now());
  v_map jsonb := '{}'::jsonb;
  v_row public.student_tutor_turns%rowtype;
  v_new_id uuid;
  v_new_parent uuid;
  v_seq integer := 0;
  v_title text;
begin
  perform public.student_tutor_conversation_require_student(p_student_id);
  if p_new_conversation_id is null or p_source_conversation_id is null or p_before_user_turn_id is null then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_source from public.student_tutor_conversations where id = p_source_conversation_id;
  if not found or v_source.student_id is distinct from p_student_id then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  select * into v_cut from public.student_tutor_turns where id = p_before_user_turn_id;
  if not found
     or v_cut.conversation_id is distinct from p_source_conversation_id
     or v_cut.student_id is distinct from p_student_id
     or v_cut.role is distinct from 'user' then
    raise exception 'TUTOR_INVALID' using errcode = 'P0001';
  end if;

  insert into public.student_tutor_conversations (id, student_id, next_seq, title, created_at, updated_at)
  values (p_new_conversation_id, p_student_id, 1, null, v_now, v_now);

  for v_row in
    select * from public.student_tutor_turns
    where conversation_id = p_source_conversation_id
      and student_id = p_student_id
      and seq < v_cut.seq
    order by seq asc
  loop
    v_seq := v_seq + 1;
    v_new_id := gen_random_uuid();
    v_map := v_map || jsonb_build_object(v_row.id::text, v_new_id::text);
    v_new_parent := case
      when v_row.parent_turn_id is null then null
      else nullif(v_map ->> v_row.parent_turn_id::text, '')::uuid
    end;
    insert into public.student_tutor_turns (
      id, conversation_id, student_id, seq, role, question_text, retrieval_question,
      subject_id, parent_turn_id, run_id, answer_text, citation_ids, created_at, active_version
    ) values (
      v_new_id, p_new_conversation_id, p_student_id, v_seq, v_row.role, v_row.question_text, v_row.retrieval_question,
      v_row.subject_id, v_new_parent, v_row.run_id, v_row.answer_text, v_row.citation_ids, v_now, v_row.active_version
    );
    if v_row.role = 'assistant' and v_row.answer_text is not null then
      insert into public.student_tutor_answer_versions (
        id, turn_id, conversation_id, student_id, version_number, run_id, answer_text, citation_ids, created_at
      )
      select gen_random_uuid(), v_new_id, p_new_conversation_id, p_student_id,
             coalesce(v.version_number, 1), coalesce(v.run_id, v_row.run_id),
             coalesce(v.answer_text, v_row.answer_text), coalesce(v.citation_ids, v_row.citation_ids), v_now
      from (select 1) seed
      left join public.student_tutor_answer_versions v
        on v.turn_id = v_row.id and v.student_id = p_student_id
      where not exists (
        select 1 from public.student_tutor_answer_versions x where x.turn_id = v_new_id
      );
      -- If source had versions, copy all of them.
      insert into public.student_tutor_answer_versions (
        id, turn_id, conversation_id, student_id, version_number, run_id, answer_text, citation_ids, created_at
      )
      select gen_random_uuid(), v_new_id, p_new_conversation_id, p_student_id,
             v.version_number, v.run_id, v.answer_text, v.citation_ids, v_now
      from public.student_tutor_answer_versions v
      where v.turn_id = v_row.id
        and v.student_id = p_student_id
        and not exists (
          select 1 from public.student_tutor_answer_versions x
          where x.turn_id = v_new_id and x.version_number = v.version_number
        );
    end if;
    if v_row.role = 'user' and v_title is null then
      v_title := left(v_row.question_text, 120);
    end if;
  end loop;

  update public.student_tutor_conversations
  set next_seq = v_seq + 1,
      title = v_title,
      updated_at = v_now
  where id = p_new_conversation_id;

  return jsonb_build_object(
    'id', p_new_conversation_id,
    'studentId', p_student_id,
    'title', v_title,
    'copiedTurns', v_seq,
    'createdAt', v_now,
    'updatedAt', v_now
  );
end;
$fn$;

revoke all on function public.student_tutor_branch_conversation(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.student_tutor_branch_conversation(uuid, uuid, uuid, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- Honest allowance status from plan.ai_daily_limit + today's usage.
-- Reset is the next UTC day boundary matching student_tutor_begin accounting.
-- ---------------------------------------------------------------------------
create or replace function public.student_tutor_allowance_status(p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_limit integer;
  v_used integer;
  v_now timestamptz := timezone('utc', now());
  v_day_start timestamptz := pg_catalog.date_trunc('day', v_now);
  v_resets_at timestamptz := v_day_start + interval '1 day';
begin
  perform public.student_tutor_conversation_require_student(p_student_id);

  if not exists (
    select 1 from public.profiles
    where id = p_student_id and role = 'student' and is_active = true
  ) then
    raise exception 'TUTOR_FORBIDDEN' using errcode = 'P0001';
  end if;

  if not public.has_active_entitlement(p_student_id) then
    return jsonb_build_object(
      'available', false,
      'reason', 'not_entitled',
      'limit', null,
      'used', null,
      'remaining', null,
      'resetsAt', null
    );
  end if;

  select coalesce(max(plan.ai_daily_limit), 0) into v_limit
  from public.subscriptions sub
  join public.subscription_plans plan on plan.id = sub.plan_id
  where sub.student_id = p_student_id
    and sub.status in ('trial', 'active')
    and sub.starts_at <= pg_catalog.clock_timestamp()
    and sub.expires_at > pg_catalog.clock_timestamp();

  if v_limit is null or v_limit <= 0 then
    return jsonb_build_object(
      'available', false,
      'reason', 'limit',
      'limit', 0,
      'used', 0,
      'remaining', 0,
      'resetsAt', v_resets_at
    );
  end if;

  select coalesce(sum(request_units), 0)::integer into v_used
  from public.ai_usage_logs
  where student_id = p_student_id
    and counts_allowance
    and created_at >= v_day_start;

  return jsonb_build_object(
    'available', true,
    'reason', null,
    'limit', v_limit,
    'used', v_used,
    'remaining', greatest(v_limit - v_used, 0),
    'resetsAt', v_resets_at
  );
end;
$fn$;

revoke all on function public.student_tutor_allowance_status(uuid)
  from public, anon, authenticated;
grant execute on function public.student_tutor_allowance_status(uuid)
  to service_role;

-- Return title from get_conversation / create_conversation.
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
  insert into public.student_tutor_conversations (id, student_id, next_seq, title, created_at, updated_at)
  values (v_id, p_student_id, 1, null, v_now, v_now);
  return jsonb_build_object(
    'id', v_id,
    'studentId', p_student_id,
    'title', null,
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
    'title', v_row.title,
    'createdAt', v_row.created_at,
    'updatedAt', v_row.updated_at
  );
end;
$fn$;

revoke all on function public.student_tutor_get_conversation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.student_tutor_get_conversation(uuid, uuid) to service_role;

-- Extend turn payload with activeVersion for clients.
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
    'activeVersion', p_turn.active_version,
    'createdAt', p_turn.created_at
  );
$fn$;

revoke all on function public.student_tutor_turn_payload(public.student_tutor_turns)
  from public, anon, authenticated;
grant execute on function public.student_tutor_turn_payload(public.student_tutor_turns)
  to service_role;
