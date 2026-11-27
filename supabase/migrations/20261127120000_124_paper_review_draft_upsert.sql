-- Persist unapproved paper-review drafts for Suggest without opening general writes
-- on theory_suggested_solutions. Approval still goes through admin_save_question.
-- Suggest/Prepare may refresh only an unapproved paper_review_draft. Approved rows
-- (content + approval details) are left untouched. Concurrent Suggest calls serialize
-- on the question so one draft is returned without unique-violation errors.

create or replace function public.admin_upsert_paper_review_draft(
  p_question_id uuid,
  p_working jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_status text;
  v_key text := 'paper_review_draft';
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_question_id is null or p_working is null or jsonb_typeof(p_working) is distinct from 'object' then
    raise exception 'PAPER_REVIEW_DRAFT_INVALID' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.questions q
    where q.id = p_question_id and q.question_type = 'theory'
  ) then
    raise exception 'PAPER_REVIEW_DRAFT_QUESTION_MISSING' using errcode = 'P0002';
  end if;

  -- One Suggest/Prepare writer per question for this stable key.
  perform pg_advisory_xact_lock(hashtext(p_question_id::text || ':' || v_key));
  perform set_config('eps.import_item_internal', '1', true);

  select s.id, s.approval_status
    into v_id, v_status
  from public.theory_suggested_solutions s
  where s.question_id = p_question_id
    and s.stable_key = v_key
  for update;

  if v_id is not null and v_status = 'approved' then
    -- Do not refresh, clear, or rewrite an approved suggestion.
    return v_id;
  end if;

  if v_id is null then
    begin
      insert into public.theory_suggested_solutions (
        question_id, part_id, stable_key, extracted_content, working_content,
        provenance, approval_status
      ) values (
        p_question_id, null, v_key, p_working, p_working,
        'extracted_suggestion', 'unapproved'
      )
      returning id into v_id;
    exception
      when unique_violation then
        select s.id, s.approval_status
          into v_id, v_status
        from public.theory_suggested_solutions s
        where s.question_id = p_question_id
          and s.stable_key = v_key
        for update;
        if v_id is null then
          raise;
        end if;
        if v_status = 'approved' then
          return v_id;
        end if;
        update public.theory_suggested_solutions
          set working_content = p_working,
              updated_at = now()
        where id = v_id
          and approval_status = 'unapproved';
    end;
  else
    -- extracted_content stays immutable; only the editable working draft refreshes.
    update public.theory_suggested_solutions
      set working_content = p_working,
          updated_at = now()
    where id = v_id
      and approval_status = 'unapproved';
  end if;

  return v_id;
end;
$$;

revoke all on function public.admin_upsert_paper_review_draft(uuid, jsonb) from public, anon;
grant execute on function public.admin_upsert_paper_review_draft(uuid, jsonb) to authenticated;

comment on function public.admin_upsert_paper_review_draft(uuid, jsonb) is
  'Upsert an unapproved paper_review_draft for admin Suggest/prepare. Approved rows are preserved; concurrent writers serialize.';
