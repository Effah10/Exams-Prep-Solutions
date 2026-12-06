-- Disposable local verification for raw migrations 136 + 137.
-- Assumes local DB already has content through ~129/135 helpers.
-- Creates throwaway rows and rolls back at the end (except migration DDL).

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- Baseline: restore pre-136/137 objects from known prior migration bodies, then
-- re-apply the raw migration files under test.
-- ---------------------------------------------------------------------------

\echo === restore pre-136 readiness (129 body) ===
\i supabase/migrations/20261203120000_129_mixed_paper_publish_and_student_delivery.sql

-- 129 only replaces readiness + student_past_paper_reason; restore status gate to readiness.
create or replace function public.admin_set_exam_paper_status(
  p_paper_id uuid,
  p_status public.question_status,
  p_confirm_questions boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_before public.exam_papers%rowtype;
  v_ready jsonb;
  v_action text;
begin
  if not public.admin_has_permission('content.edit') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_before from public.exam_papers where id = p_paper_id for update;
  if not found then raise exception 'PAPER_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_status = v_before.status then raise exception 'PAPER_STATUS_UNCHANGED' using errcode = '22023'; end if;
  if p_status = 'published' or v_before.status = 'published' then
    if not public.admin_has_permission('content.publish') then
      raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
    end if;
  end if;
  if p_status = 'published' and v_before.expected_question_count is null and p_confirm_questions then
    update public.exam_papers set questions_confirmed = true where id = p_paper_id;
  end if;
  if p_status = 'published' then
    v_ready := public.exam_paper_readiness(p_paper_id);
    if not coalesce((v_ready ->> 'ready')::boolean, false) then
      raise exception 'PAPER_NOT_READY:%', v_ready::text using errcode = '23514';
    end if;
  end if;
  update public.exam_papers set status = p_status, updated_by = v_uid where id = p_paper_id;
  v_action := case
    when p_status = 'published' then 'publish_exam_paper'
    when p_status = 'archived' then 'archive_exam_paper'
    when v_before.status = 'published' then 'withdraw_exam_paper'
    else 'restore_exam_paper'
  end;
  insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata)
  values (v_uid, v_action, 'exam_papers', p_paper_id, jsonb_build_object('previousStatus', v_before.status, 'status', p_status));
  return p_paper_id;
end;
$$;

revoke all on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_status(uuid, public.question_status, boolean) to authenticated;

drop table if exists public.exam_paper_full_exam_pairs cascade;

\echo === apply raw migration 136 ===
\i supabase/migrations/20261206090000_136_publication_readiness_alignment.sql

\echo === apply raw migration 137 ===
\i supabase/migrations/20261206100000_137_full_exam_catalogue_pairs.sql
