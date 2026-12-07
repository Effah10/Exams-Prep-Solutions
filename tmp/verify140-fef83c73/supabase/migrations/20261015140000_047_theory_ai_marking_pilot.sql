-- AI-assisted theory marking pilot. Earlier migrations are unchanged.
--
-- An AI provider may suggest marks for one submitted theory answer. A suggestion is
-- never a result: a marker with assessments.mark can accept it into the existing
-- manual draft (admin_save_theory_assessment_question), edit it, or ignore it, and
-- the existing admin_finalise_theory_assessment action is still required.
--
-- Grading authority is the approved marking guide only: theory_marking_points whose
-- server-recorded approval (approved_by, approved_at, approved_revision) still matches
-- the point's marking content. Approval can no longer be written through the table; see
-- "Marking-guide approval integrity" below. Unapproved points and imported suggested
-- solutions never enter the grading input. The authority used by every run is stored
-- with its hash, so later guide edits are detectable and never applied silently.
--
-- theory_ai_marking_runs is append-only provenance and usage. A run moves once from
-- pending to succeeded or failed; the only later change is one marker action.
-- Markers start runs with their own session. Results are written only through the
-- service role, so a marker cannot forge provider output.
--
-- ai_usage_logs is not reused: it is a student-owned quota log that students can read,
-- that blocks student deletion, and that has no model, token, cost or latency fields.

create table public.theory_ai_marking_runs (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts (id) on delete cascade,
  attempt_question_id uuid not null references public.attempt_questions (id) on delete cascade,
  requested_by uuid references public.profiles (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  provider text not null check (provider ~ '^[a-z0-9_-]{1,40}$'),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,80}$'),
  provider_called boolean not null default false,
  question_version integer,
  assessment_revision bigint not null check (assessment_revision >= 0),
  marks_at_request jsonb not null default '{}'::jsonb check (jsonb_typeof(marks_at_request) = 'object'),
  authority jsonb not null check (jsonb_typeof(authority) = 'object'),
  authority_hash text not null check (authority_hash ~ '^[a-f0-9]{64}$'),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  authority_after_submission boolean not null default false,
  decision text check (decision in ('suggested', 'needs_manual_review')),
  suggested_marks jsonb check (suggested_marks is null or jsonb_typeof(suggested_marks) = 'object'),
  suggested_total numeric(8, 2),
  maximum_total numeric(8, 2) check (maximum_total is null or maximum_total > 0),
  confidence numeric(4, 3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  result jsonb check (result is null or jsonb_typeof(result) = 'object'),
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  cached_input_tokens integer check (cached_input_tokens is null or cached_input_tokens >= 0),
  estimated_cost_usd numeric(12, 6) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  marker_action text check (marker_action in ('accepted', 'dismissed')),
  marker_action_by uuid references public.profiles (id) on delete set null,
  marker_action_at timestamptz,
  check (
    (status = 'pending' and decision is null and completed_at is null and error_code is null and marker_action is null)
    or (status = 'succeeded' and decision is not null and completed_at is not null and error_code is null)
    or (status = 'failed' and decision is null and completed_at is not null and error_code is not null and marker_action is null)
  ),
  check (decision is distinct from 'suggested' or (suggested_marks is not null and suggested_total is not null and maximum_total is not null and confidence is not null)),
  check (suggested_marks is null or (suggested_total is not null and maximum_total is not null)),
  check (suggested_total is null or (suggested_total >= 0 and suggested_total <= maximum_total)),
  check ((marker_action is null) = (marker_action_at is null)),
  check (marker_action is distinct from 'accepted' or decision = 'suggested')
);

comment on table public.theory_ai_marking_runs is
  'Append-only AI marking suggestions with provenance and usage. Never a result: markers accept into the manual draft and still finalise manually.';
comment on column public.theory_ai_marking_runs.authority is
  'Frozen scheme targets and approved marking points used for this run. Contains no suggested solutions or unapproved points.';
comment on column public.theory_ai_marking_runs.marks_at_request is
  'The question''s draft marks when the run started. Acceptance is refused if they changed.';

create unique index theory_ai_marking_runs_one_pending
  on public.theory_ai_marking_runs (attempt_question_id)
  where status = 'pending';
create index theory_ai_marking_runs_question_idx
  on public.theory_ai_marking_runs (attempt_question_id, created_at desc);
create index theory_ai_marking_runs_attempt_idx
  on public.theory_ai_marking_runs (attempt_id);

alter table public.theory_ai_marking_runs enable row level security;
revoke all on table public.theory_ai_marking_runs from public, anon, authenticated;

-- Finished runs are evidence. Only the single marker action and profile cleanup
-- (on delete set null) may change them. Deletes stay possible so attempt cascades work.
create or replace function public.theory_ai_marking_runs_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.attempt_id is distinct from old.attempt_id
     or new.attempt_question_id is distinct from old.attempt_question_id
     or (new.requested_by is distinct from old.requested_by and new.requested_by is not null) then
    raise exception 'AI_RUN_IMMUTABLE' using errcode = '42501';
  end if;

  if old.status = 'pending' then
    return new;
  end if;

  if (to_jsonb(new) - '{marker_action,marker_action_by,marker_action_at,requested_by}'::text[])
     = (to_jsonb(old) - '{marker_action,marker_action_by,marker_action_at,requested_by}'::text[]) then
    if new.marker_action is not distinct from old.marker_action
       and new.marker_action_at is not distinct from old.marker_action_at
       and (new.marker_action_by is not distinct from old.marker_action_by or new.marker_action_by is null) then
      return new;
    end if;
    if old.marker_action is null and new.marker_action is not null and new.marker_action_at is not null then
      return new;
    end if;
  end if;

  raise exception 'AI_RUN_IMMUTABLE' using errcode = '42501';
end;
$$;

revoke all on function public.theory_ai_marking_runs_protect() from public, anon, authenticated;

create trigger theory_ai_marking_runs_protect
  before update on public.theory_ai_marking_runs
  for each row execute function public.theory_ai_marking_runs_protect();

-- ---------------------------------------------------------------------------
-- Marking-guide approval integrity
-- ---------------------------------------------------------------------------
--
-- Until now any admin with content.edit could write approved_by/approved_at directly
-- (018 table policy), and an approved point kept its approval after its text or marks
-- changed. Approval is grading authority for AI suggestions, so from here:
--
--   * Clients have no INSERT/UPDATE privilege on the approval columns at all.
--   * A trigger refuses any approval set outside a server function owned by the table
--     owner (this covers service_role too) and stamps approved_revision, a server hash
--     of the point's marking content. Changing that content clears the approval.
--   * At commit, a deferred check requires evidence for every new approval: the only
--     approval operation is the theory import. admin_set_theory_import_rubric (content.edit,
--     batch owner) records approver, time and the reviewed rubric revision on the import
--     item and audits it; admin_save_theory_import_item copies them onto the points. Both
--     records are writable by server functions only.
--   * Approvals, withdrawals and invalidations are written to admin_audit_logs.
--   * AI authority uses only points whose approved_revision matches their content.

alter table public.theory_marking_points
  add column approved_revision text
  check (approved_revision is null or approved_revision ~ '^[a-f0-9]{64}$');

comment on column public.theory_marking_points.approved_revision is
  'Server hash of the marking content approved (question, part, text, marks, order). Set only by the approval guard; a content change clears the approval.';

create or replace function public.theory_marking_point_revision(
  p_question_id uuid,
  p_part_id uuid,
  p_point_text text,
  p_marks numeric,
  p_display_order integer
)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(jsonb_build_object(
    'questionId', p_question_id,
    'partId', p_part_id,
    'text', btrim(p_point_text),
    'marks', p_marks,
    'order', p_display_order
  )::text, 'UTF8')), 'hex');
$$;

revoke all on function public.theory_marking_point_revision(uuid, uuid, text, numeric, integer) from public, anon;
grant execute on function public.theory_marking_point_revision(uuid, uuid, text, numeric, integer) to authenticated, service_role;

-- Evidence that an approval came from the import approval operation: a theory import item
-- saved to this question whose current rubric approval (approver, time, reviewed revision)
-- matches the point, whose rubric lists this exact point at this position, and whose
-- approval was audited by that approver at that time.
create or replace function public.theory_marking_point_approval_evidence(p_point public.theory_marking_points)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.import_batch_items item
    cross join lateral (
      select item.working -> 'rubricApproval' as approval, coalesce(item.working -> 'rubric', '[]'::jsonb) as rubric
    ) staged
    where item.item_kind = 'theory'
      and item.saved_question_id = p_point.question_id
      and jsonb_typeof(staged.approval) = 'object'
      and staged.approval ->> 'by' = p_point.approved_by::text
      and (staged.approval ->> 'at')::timestamptz = p_point.approved_at
      and staged.approval ->> 'revision' = public.theory_import_rubric_revision(item.working, staged.rubric)
      and exists (
        select 1
        from jsonb_array_elements(staged.rubric) with ordinality as entry(point, ordinal)
        where entry.ordinal = p_point.display_order
          and btrim(entry.point ->> 'pointText') = p_point.point_text
          and (entry.point ->> 'marks')::numeric = p_point.marks
          and coalesce(nullif(btrim(entry.point ->> 'partKey'), ''), '') = coalesce((
            select part.stable_key from public.theory_question_parts part where part.id = p_point.part_id
          ), '')
      )
      and exists (
        select 1
        from public.admin_audit_logs audit
        where audit.action = 'theory_import_set_rubric'
          and audit.entity_id = item.id
          and audit.admin_id = p_point.approved_by
          and audit.created_at = p_point.approved_at
      )
  );
$$;

revoke all on function public.theory_marking_point_approval_evidence(public.theory_marking_points) from public, anon, authenticated;

create or replace function public.theory_marking_point_audit(
  p_action text,
  p_point public.theory_marking_points,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (
    coalesce(v_actor, p_point.approved_by),
    p_action,
    'theory_marking_points',
    p_point.id,
    jsonb_build_object(
      'questionId', p_point.question_id,
      'partId', p_point.part_id,
      'approvedBy', p_point.approved_by,
      'approvedAt', p_point.approved_at,
      'approvedRevision', p_point.approved_revision,
      'reason', p_reason,
      'actor', v_actor
    )
  );
end;
$$;

revoke all on function public.theory_marking_point_audit(text, public.theory_marking_points, text) from public, anon, authenticated;

-- Existing approvals predate the guard. Keep only those the import records still prove;
-- withdraw and audit the rest. AI marking has not used approvals before this migration.
insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
select
  point.approved_by,
  'invalidate_marking_point_approval',
  'theory_marking_points',
  point.id,
  jsonb_build_object(
    'questionId', point.question_id,
    'partId', point.part_id,
    'approvedBy', point.approved_by,
    'approvedAt', point.approved_at,
    'approvedRevision', null,
    'reason', 'unverified_at_migration',
    'actor', null
  )
from public.theory_marking_points point
where point.approved_by is not null
  and not public.theory_marking_point_approval_evidence(point);

update public.theory_marking_points point
set approved_revision = public.theory_marking_point_revision(
  point.question_id, point.part_id, point.point_text, point.marks, point.display_order
)
where point.approved_by is not null
  and public.theory_marking_point_approval_evidence(point);

update public.theory_marking_points
set approved_by = null, approved_at = null
where approved_by is not null and approved_revision is null;

alter table public.theory_marking_points
  add constraint theory_marking_points_approval_revision
  check ((approved_by is null) = (approved_revision is null));

create or replace function public.theory_marking_points_approval_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- SECURITY INVOKER on purpose: inside a server function current_user is its owner;
  -- a direct table write runs as the client role.
  v_server boolean := current_user not in ('anon', 'authenticated', 'service_role')
    and pg_catalog.pg_has_role(current_user, (
      select c.relowner from pg_catalog.pg_class c where c.oid = 'public.theory_marking_points'::regclass
    ), 'MEMBER');
  v_revision text := public.theory_marking_point_revision(
    new.question_id, new.part_id, new.point_text, new.marks, new.display_order
  );
begin
  if tg_op = 'INSERT' then
    if new.approved_by is null and new.approved_at is null and new.approved_revision is null then
      return new;
    end if;
    if not v_server or new.approved_by is null or new.approved_at is null then
      raise exception 'MARKING_APPROVAL_FORBIDDEN' using errcode = '42501';
    end if;
    new.approved_revision := v_revision;
    return new;
  end if;

  if new.approved_by is not distinct from old.approved_by
     and new.approved_at is not distinct from old.approved_at
     and new.approved_revision is not distinct from old.approved_revision then
    if old.approved_by is not null and v_revision is distinct from old.approved_revision then
      new.approved_by := null;
      new.approved_at := null;
      new.approved_revision := null;
    end if;
    return new;
  end if;

  if new.approved_by is null and new.approved_at is null then
    new.approved_revision := null;
    return new;
  end if;

  if not v_server or new.approved_by is null or new.approved_at is null then
    raise exception 'MARKING_APPROVAL_FORBIDDEN' using errcode = '42501';
  end if;
  new.approved_revision := v_revision;
  return new;
end;
$$;

revoke all on function public.theory_marking_points_approval_guard() from public, anon, authenticated;

create trigger theory_marking_points_approval_guard
  before insert or update on public.theory_marking_points
  for each row execute function public.theory_marking_points_approval_guard();

-- Audit runs after the guard, as the owner, so clients cannot write audit rows themselves.
create or replace function public.theory_marking_points_approval_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.theory_marking_point_audit('invalidate_marking_point_approval', old, 'deleted');
    return null;
  end if;
  if tg_op = 'UPDATE' and old.approved_by is not null
     and old.approved_revision is distinct from new.approved_revision then
    perform public.theory_marking_point_audit(
      'invalidate_marking_point_approval',
      old,
      case when new.approved_by is null
             and old.approved_revision is distinct from public.theory_marking_point_revision(
               new.question_id, new.part_id, new.point_text, new.marks, new.display_order
             )
           then 'content_changed'
           when new.approved_by is null then 'withdrawn'
           else 'superseded' end
    );
  end if;
  if new.approved_by is not null and (
       tg_op = 'INSERT'
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at
       or new.approved_revision is distinct from old.approved_revision
     ) then
    perform public.theory_marking_point_audit('approve_marking_point', new, 'approved');
  end if;
  return null;
end;
$$;

revoke all on function public.theory_marking_points_approval_audit() from public, anon, authenticated;

create trigger theory_marking_points_approval_audit_write
  after insert or update on public.theory_marking_points
  for each row when (new.approved_by is not null)
  execute function public.theory_marking_points_approval_audit();

create trigger theory_marking_points_approval_audit_clear
  after update on public.theory_marking_points
  for each row when (old.approved_by is not null and new.approved_by is null)
  execute function public.theory_marking_points_approval_audit();

create trigger theory_marking_points_approval_audit_delete
  after delete on public.theory_marking_points
  for each row when (old.approved_by is not null)
  execute function public.theory_marking_points_approval_audit();

-- Deferred so the import save can link the import item to a new question before the check.
create or replace function public.theory_marking_points_approval_verify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_point public.theory_marking_points%rowtype;
begin
  select * into v_point from public.theory_marking_points where id = new.id;
  if not found or v_point.approved_by is null then
    return null;
  end if;
  if v_point.approved_revision is distinct from public.theory_marking_point_revision(
       v_point.question_id, v_point.part_id, v_point.point_text, v_point.marks, v_point.display_order
     )
     or not public.theory_marking_point_approval_evidence(v_point) then
    raise exception 'MARKING_APPROVAL_UNVERIFIED' using errcode = '42501';
  end if;
  return null;
end;
$$;

revoke all on function public.theory_marking_points_approval_verify() from public, anon, authenticated;

create constraint trigger theory_marking_points_approval_verify_insert
  after insert on public.theory_marking_points
  deferrable initially deferred
  for each row when (new.approved_by is not null)
  execute function public.theory_marking_points_approval_verify();

create constraint trigger theory_marking_points_approval_verify_update
  after update on public.theory_marking_points
  deferrable initially deferred
  for each row when (
    new.approved_by is not null
    and (
      new.approved_by is distinct from old.approved_by
      or new.approved_at is distinct from old.approved_at
      or new.approved_revision is distinct from old.approved_revision
    )
  )
  execute function public.theory_marking_points_approval_verify();

-- Clients keep editing marking content directly (018 policy) but never approval columns.
revoke insert, update on table public.theory_marking_points from authenticated;
grant insert (question_id, part_id, point_text, marks, display_order) on public.theory_marking_points to authenticated;
grant update (question_id, part_id, point_text, marks, display_order) on public.theory_marking_points to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.theory_ai_hash(p_value jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(p_value::text, 'UTF8')), 'hex');
$$;

revoke all on function public.theory_ai_hash(jsonb) from public, anon, authenticated;

-- Frozen scheme plus the approved marking points. Unapproved points are excluded.
create or replace function public.theory_ai_authority(p_question_id uuid, p_snapshot jsonb, p_maximum numeric)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'scheme', public.theory_assessment_scheme(p_snapshot, p_maximum),
    'points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', mp.id,
        'text', mp.point_text,
        'marks', mp.marks,
        'partKey', part.stable_key,
        'approvedAt', mp.approved_at
      ) order by mp.display_order, mp.id)
      from public.theory_marking_points mp
      left join public.theory_question_parts part on part.id = mp.part_id
      where mp.question_id = p_question_id
        and mp.approved_by is not null
        and mp.approved_at is not null
        and mp.approved_revision = public.theory_marking_point_revision(
          mp.question_id, mp.part_id, mp.point_text, mp.marks, mp.display_order
        )
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.theory_ai_authority(uuid, jsonb, numeric) from public, anon, authenticated;

-- Current authority hash, draft marks and guide timing for one attempt question.
create or replace function public.theory_ai_question_state(p_attempt_question_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_question public.attempt_questions%rowtype;
  v_submitted timestamptz;
  v_authority jsonb;
begin
  select * into v_question from public.attempt_questions where id = p_attempt_question_id;
  if not found then
    return null;
  end if;
  select ea.submitted_at into v_submitted from public.exam_attempts ea where ea.id = v_question.attempt_id;
  v_authority := public.theory_ai_authority(v_question.question_id, v_question.question_snapshot, v_question.maximum_marks);
  return jsonb_build_object(
    'authority', v_authority,
    'authorityHash', public.theory_ai_hash(v_authority),
    'marks', coalesce((
      select jsonb_object_agg(m.node_key, m.marks_awarded)
      from public.theory_assessment_marks m where m.attempt_question_id = p_attempt_question_id
    ), '{}'::jsonb),
    'comment', (select c.comment from public.theory_assessment_questions c where c.attempt_question_id = p_attempt_question_id),
    'contentChanged', (
      select q.id is null or q.version is distinct from nullif(v_question.question_snapshot ->> 'version', '')::integer
      from (select 1) one
      left join public.questions q on q.id = v_question.question_id
    ),
    'authorityAfterSubmission', exists (
      select 1 from public.theory_marking_points mp
      where mp.question_id = v_question.question_id
        and mp.approved_by is not null
        and mp.approved_at is not null
        and mp.approved_revision = public.theory_marking_point_revision(
          mp.question_id, mp.part_id, mp.point_text, mp.marks, mp.display_order
        )
        and v_submitted is not null
        and greatest(mp.approved_at, mp.updated_at) > v_submitted
    )
  );
end;
$$;

revoke all on function public.theory_ai_question_state(uuid) from public, anon, authenticated;

create or replace function public.theory_ai_run_view(p_run public.theory_ai_marking_runs, p_run_count integer, p_state jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_run.id,
    'attemptQuestionId', p_run.attempt_question_id,
    'status', p_run.status,
    'provider', p_run.provider,
    'model', p_run.model,
    'providerCalled', p_run.provider_called,
    'decision', p_run.decision,
    'suggestedMarks', p_run.suggested_marks,
    'suggestedTotal', p_run.suggested_total,
    'maximumTotal', p_run.maximum_total,
    'confidence', p_run.confidence,
    'result', p_run.result,
    'errorCode', p_run.error_code,
    'authorityAfterSubmission', p_run.authority_after_submission,
    'createdAt', p_run.created_at,
    'completedAt', p_run.completed_at,
    'markerAction', p_run.marker_action,
    'markerActionAt', p_run.marker_action_at,
    'runCount', p_run_count,
    'authorityChanged', p_state is not null and (p_state ->> 'authorityHash') is distinct from p_run.authority_hash,
    'marksChanged', p_state is not null and (p_state -> 'marks') is distinct from p_run.marks_at_request
  );
$$;

revoke all on function public.theory_ai_run_view(public.theory_ai_marking_runs, integer, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Marker RPCs
-- ---------------------------------------------------------------------------

-- Starts one run and returns the minimum grading input. No student identity.
create or replace function public.admin_begin_theory_ai_run(
  p_attempt_id uuid,
  p_attempt_question_id uuid,
  p_provider text,
  p_model text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_question public.attempt_questions%rowtype;
  v_status text;
  v_revision bigint;
  v_state jsonb;
  v_responses jsonb;
  v_input jsonb;
  v_run_id uuid;
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, true);

  select * into v_question
  from public.attempt_questions
  where id = p_attempt_question_id and attempt_id = p_attempt_id;
  if not found or not v_question.selected_for_submission then
    raise exception 'ASSESSMENT_QUESTION_INVALID' using errcode = '22023';
  end if;
  if p_provider is null or p_provider !~ '^[a-z0-9_-]{1,40}$' or p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,80}$' then
    raise exception 'AI_RUN_INVALID' using errcode = '22023';
  end if;

  select ta.status, ta.revision into v_status, v_revision
  from public.theory_assessments ta where ta.attempt_id = p_attempt_id;
  if v_status = 'marked' then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;

  -- A run abandoned by a crashed request stops blocking after three minutes.
  update public.theory_ai_marking_runs
  set status = 'failed', error_code = 'abandoned', completed_at = v_now
  where attempt_question_id = p_attempt_question_id
    and status = 'pending'
    and created_at < v_now - interval '3 minutes';

  if exists (
    select 1 from public.theory_ai_marking_runs
    where attempt_question_id = p_attempt_question_id and status = 'pending'
  ) then
    raise exception 'AI_RUN_IN_PROGRESS' using errcode = 'P0001';
  end if;

  select count(*)::integer into v_count
  from public.theory_ai_marking_runs where attempt_question_id = p_attempt_question_id;
  if v_count >= 6 then
    raise exception 'AI_RUN_LIMIT' using errcode = 'P0001';
  end if;

  v_state := public.theory_ai_question_state(p_attempt_question_id);
  select coalesce(aa.theory_responses, '{}'::jsonb) into v_responses
  from public.attempt_answers aa where aa.attempt_question_id = p_attempt_question_id;

  v_input := jsonb_build_object(
    'questionText', coalesce(v_question.question_snapshot ->> 'questionText', ''),
    'questionMarks', v_question.question_snapshot -> 'marks',
    'nodes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', coalesce(n ->> 'key', ''),
        'parentKey', n -> 'parentKey',
        'label', n -> 'label',
        'prompt', n -> 'prompt',
        'marks', n -> 'marks',
        'answerable', coalesce((n ->> 'answerable')::boolean, false),
        'depth', n -> 'depth',
        'displayOrder', n -> 'displayOrder'
      ) order by ord)
      from jsonb_array_elements(coalesce(v_question.question_snapshot -> 'nodes', '[]'::jsonb)) with ordinality as e(n, ord)
    ), '[]'::jsonb),
    'responses', coalesce((
      select jsonb_object_agg(r.key, coalesce(r.value ->> 'text', ''))
      from jsonb_each(coalesce(v_responses, '{}'::jsonb)) r
    ), '{}'::jsonb),
    'authority', v_state -> 'authority'
  );

  insert into public.theory_ai_marking_runs (
    attempt_id, attempt_question_id, requested_by, status, provider, model,
    question_version, assessment_revision, marks_at_request, authority, authority_hash,
    input_hash, authority_after_submission, created_at
  ) values (
    p_attempt_id, p_attempt_question_id, v_uid, 'pending', p_provider, p_model,
    nullif(v_question.question_snapshot ->> 'version', '')::integer, coalesce(v_revision, 0),
    v_state -> 'marks', v_state -> 'authority', v_state ->> 'authorityHash',
    public.theory_ai_hash(v_input), coalesce((v_state ->> 'authorityAfterSubmission')::boolean, false), v_now
  )
  returning id into v_run_id;

  return jsonb_build_object(
    'runId', v_run_id,
    'input', v_input,
    'contentChanged', coalesce((v_state ->> 'contentChanged')::boolean, false),
    'authorityAfterSubmission', coalesce((v_state ->> 'authorityAfterSubmission')::boolean, false),
    'assessmentRevision', coalesce(v_revision, 0),
    'runCount', v_count + 1
  );
end;
$$;

revoke all on function public.admin_begin_theory_ai_run(uuid, uuid, text, text) from public, anon;
grant execute on function public.admin_begin_theory_ai_run(uuid, uuid, text, text) to authenticated;

-- Latest run per selected question, with staleness against the current draft and guide.
create or replace function public.admin_theory_ai_runs(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_attempt public.exam_attempts%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_row record;
begin
  select * into v_attempt from public.theory_assessment_attempt(p_attempt_id, false);
  for v_row in
    select
      (
        select x from public.theory_ai_marking_runs x
        where x.attempt_question_id = aq.id
        order by x.created_at desc, x.id desc
        limit 1
      ) as run,
      (select count(*)::integer from public.theory_ai_marking_runs x where x.attempt_question_id = aq.id) as total
    from public.attempt_questions aq
    where aq.attempt_id = p_attempt_id and aq.selected_for_submission
    order by aq.display_order
  loop
    continue when (v_row.run).id is null;
    v_items := v_items || jsonb_build_array(public.theory_ai_run_view(
      v_row.run,
      v_row.total,
      public.theory_ai_question_state((v_row.run).attempt_question_id)
    ));
  end loop;
  return jsonb_build_object('attemptId', p_attempt_id, 'runs', v_items);
end;
$$;

revoke all on function public.admin_theory_ai_runs(uuid) from public, anon;
grant execute on function public.admin_theory_ai_runs(uuid) to authenticated;

-- Accepting writes the suggestion through the normal draft save. It does not finalise.
--
-- The authority check must hold until the draft write commits. Content is locked before
-- the attempt, as question edits (question row, then points) and paper starts (questions,
-- then the new attempt) already do; marking RPCs lock the attempt and never content.
-- The question row lock (FOR UPDATE) blocks admin_save_question, the import save and the
-- foreign-key check of a new point; the point row locks block direct point edits.
create or replace function public.admin_accept_theory_ai_suggestion(p_run_id uuid, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_run public.theory_ai_marking_runs%rowtype;
  v_attempt public.exam_attempts%rowtype;
  v_question_id uuid;
  v_state jsonb;
  v_save jsonb;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_run from public.theory_ai_marking_runs where id = p_run_id;
  if not found then
    raise exception 'AI_SUGGESTION_UNAVAILABLE' using errcode = 'P0002';
  end if;
  select aq.question_id into v_question_id
  from public.attempt_questions aq where aq.id = v_run.attempt_question_id;
  perform 1 from public.questions where id = v_question_id for update;
  perform 1 from public.theory_marking_points where question_id = v_question_id order by id for share;
  select * into v_attempt from public.theory_assessment_attempt(v_run.attempt_id, true);
  select * into v_run from public.theory_ai_marking_runs where id = p_run_id for update;
  if v_run.status <> 'succeeded' or v_run.decision is distinct from 'suggested' or v_run.marker_action is not null then
    raise exception 'AI_SUGGESTION_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.theory_assessments ta where ta.attempt_id = v_run.attempt_id and ta.status = 'marked') then
    raise exception 'ASSESSMENT_FINALISED' using errcode = 'P0001';
  end if;

  v_state := public.theory_ai_question_state(v_run.attempt_question_id);
  if (v_state -> 'marks') is distinct from v_run.marks_at_request
     or (v_state ->> 'authorityHash') is distinct from v_run.authority_hash
     or coalesce((v_state ->> 'contentChanged')::boolean, false) then
    raise exception 'AI_SUGGESTION_STALE' using errcode = 'P0001';
  end if;

  v_save := public.admin_save_theory_assessment_question(
    v_run.attempt_id,
    v_run.attempt_question_id,
    v_run.suggested_marks,
    v_state ->> 'comment',
    p_expected_revision
  );

  update public.theory_ai_marking_runs
  set marker_action = 'accepted', marker_action_by = v_uid, marker_action_at = v_now
  where id = p_run_id;

  perform public.admin_write_audit(
    v_uid,
    'accept_theory_ai_suggestion',
    'exam_attempt',
    v_run.attempt_id,
    jsonb_build_object(
      'runId', v_run.id,
      'attemptQuestionId', v_run.attempt_question_id,
      'provider', v_run.provider,
      'model', v_run.model,
      'suggestedTotal', v_run.suggested_total,
      'maximumTotal', v_run.maximum_total,
      'confidence', v_run.confidence,
      'authorityHash', v_run.authority_hash
    )
  );

  return jsonb_build_object(
    'revision', v_save -> 'revision',
    'changed', v_save -> 'changed',
    'marks', v_run.suggested_marks
  );
end;
$$;

revoke all on function public.admin_accept_theory_ai_suggestion(uuid, bigint) from public, anon;
grant execute on function public.admin_accept_theory_ai_suggestion(uuid, bigint) to authenticated;

create or replace function public.admin_dismiss_theory_ai_suggestion(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_uid uuid := public.theory_marker_actor();
  v_run public.theory_ai_marking_runs%rowtype;
begin
  select * into v_run from public.theory_ai_marking_runs where id = p_run_id for update;
  if not found or v_run.status <> 'succeeded' then
    raise exception 'AI_SUGGESTION_UNAVAILABLE' using errcode = 'P0002';
  end if;
  perform 1 from public.theory_assessment_attempt(v_run.attempt_id, false);
  if v_run.marker_action is not null then
    return jsonb_build_object('changed', false, 'markerAction', v_run.marker_action);
  end if;
  update public.theory_ai_marking_runs
  set marker_action = 'dismissed', marker_action_by = v_uid, marker_action_at = clock_timestamp()
  where id = p_run_id;
  return jsonb_build_object('changed', true, 'markerAction', 'dismissed');
end;
$$;

revoke all on function public.admin_dismiss_theory_ai_suggestion(uuid) from public, anon;
grant execute on function public.admin_dismiss_theory_ai_suggestion(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Server-only completion. Validates the outcome against the run's frozen authority.
-- ---------------------------------------------------------------------------

create or replace function public.theory_ai_complete_run(p_run_id uuid, p_outcome jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_run public.theory_ai_marking_runs%rowtype;
  v_status text := p_outcome ->> 'status';
  v_decision text := nullif(p_outcome ->> 'decision', '');
  v_marks jsonb := p_outcome -> 'suggestedMarks';
  v_targets jsonb;
  v_target jsonb;
  v_value jsonb;
  v_mark numeric;
  v_total numeric := 0;
  v_maximum numeric;
  v_confidence numeric;
  v_key text;
  v_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  if p_outcome is null or jsonb_typeof(p_outcome) <> 'object' or coalesce(v_status, '') not in ('succeeded', 'failed') then
    raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
  end if;
  if coalesce(p_outcome ->> 'provider', '') !~ '^[a-z0-9_-]{1,40}$' or coalesce(p_outcome ->> 'model', '') !~ '^[A-Za-z0-9._:/-]{1,80}$' then
    raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
  end if;
  if p_outcome -> 'result' is not null and jsonb_typeof(p_outcome -> 'result') not in ('object', 'null') then
    raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
  end if;
  if octet_length(coalesce(p_outcome -> 'result', 'null'::jsonb)::text) > 24000 then
    raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
  end if;

  select * into v_run from public.theory_ai_marking_runs where id = p_run_id for update;
  if not found then
    raise exception 'AI_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_run.status <> 'pending' then
    raise exception 'AI_RUN_NOT_PENDING' using errcode = 'P0001';
  end if;

  if v_status = 'failed' then
    if coalesce(p_outcome ->> 'errorCode', '') !~ '^[a-z_]{1,40}$' then
      raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
    end if;
    v_decision := null;
    v_marks := null;
  else
    if coalesce(v_decision, '') not in ('suggested', 'needs_manual_review') then
      raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
    end if;
    if jsonb_typeof(p_outcome -> 'confidence') = 'number' then
      v_confidence := (p_outcome ->> 'confidence')::numeric;
      if v_confidence < 0 or v_confidence > 1 then
        raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
      end if;
    elsif p_outcome -> 'confidence' is not null and jsonb_typeof(p_outcome -> 'confidence') <> 'null' then
      raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
    end if;

    if v_marks is not null and jsonb_typeof(v_marks) = 'null' then
      v_marks := null;
    end if;
    if v_marks is not null then
      if jsonb_typeof(v_marks) <> 'object' or (v_run.authority -> 'scheme' ->> 'mode') not in ('parts', 'whole') then
        raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
      end if;
      v_targets := coalesce(v_run.authority -> 'scheme' -> 'targets', '[]'::jsonb);
      v_maximum := (v_run.authority -> 'scheme' ->> 'maximum')::numeric;
      for v_target in select value from jsonb_array_elements(v_targets) loop
        v_value := v_marks -> (v_target ->> 'key');
        if v_value is null or jsonb_typeof(v_value) <> 'number' then
          raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
        end if;
        v_mark := (v_value #>> '{}')::numeric;
        if v_mark < 0 or v_mark > (v_target ->> 'maximum')::numeric or v_mark <> round(v_mark, 2) then
          raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
        end if;
        v_total := v_total + v_mark;
        v_count := v_count + 1;
      end loop;
      for v_key in select key from jsonb_each(v_marks) loop
        if not exists (select 1 from jsonb_array_elements(v_targets) t where t ->> 'key' = v_key) then
          raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
        end if;
      end loop;
      if v_count = 0 or v_maximum is null or v_maximum <= 0 or v_total > v_maximum then
        raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
      end if;
    elsif v_decision = 'suggested' then
      raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
    end if;
    if v_decision = 'suggested' and v_confidence is null then
      raise exception 'AI_RUN_INVALID_RESULT' using errcode = '22023';
    end if;
  end if;

  update public.theory_ai_marking_runs
  set status = v_status,
      provider = p_outcome ->> 'provider',
      model = p_outcome ->> 'model',
      provider_called = coalesce((p_outcome ->> 'providerCalled')::boolean, false),
      decision = v_decision,
      suggested_marks = v_marks,
      suggested_total = case when v_marks is null then null else v_total end,
      maximum_total = case when v_marks is null then null else v_maximum end,
      confidence = case when v_status = 'succeeded' then v_confidence else null end,
      result = nullif(p_outcome -> 'result', 'null'::jsonb),
      error_code = case when v_status = 'failed' then p_outcome ->> 'errorCode' else null end,
      input_tokens = nullif(p_outcome ->> 'inputTokens', '')::integer,
      output_tokens = nullif(p_outcome ->> 'outputTokens', '')::integer,
      cached_input_tokens = nullif(p_outcome ->> 'cachedInputTokens', '')::integer,
      estimated_cost_usd = nullif(p_outcome ->> 'estimatedCostUsd', '')::numeric,
      latency_ms = nullif(p_outcome ->> 'latencyMs', '')::integer,
      completed_at = v_now
  where id = p_run_id
  returning * into v_run;

  return public.theory_ai_run_view(
    v_run,
    (select count(*)::integer from public.theory_ai_marking_runs x where x.attempt_question_id = v_run.attempt_question_id),
    public.theory_ai_question_state(v_run.attempt_question_id)
  );
end;
$$;

revoke all on function public.theory_ai_complete_run(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.theory_ai_complete_run(uuid, jsonb) to service_role;
