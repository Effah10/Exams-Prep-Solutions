-- Protect AI theory marking on published papers: same content.publish gate as order repair.
-- Contributors may still toggle the flag on drafts; published papers require content.publish.
-- Archived papers remain blocked.

create or replace function public.admin_set_exam_paper_ai_theory_marking(
  p_paper_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_paper_id is null then
    raise exception 'PAPER_ID_REQUIRED' using errcode = '22023';
  end if;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'PAPER_MISSING' using errcode = 'P0002';
  end if;
  if v_paper.status = 'archived' then
    raise exception 'PAPER_ARCHIVED' using errcode = '55000';
  end if;
  if v_paper.status = 'published' and not public.admin_has_permission('content.publish') then
    raise exception 'ADMIN_PUBLISH_PERMISSION_DENIED' using errcode = '42501';
  end if;

  update public.exam_papers
     set ai_theory_marking = coalesce(p_enabled, false),
         updated_at = now(),
         updated_by = v_uid
   where id = p_paper_id;

  return coalesce(p_enabled, false);
end;
$$;

revoke all on function public.admin_set_exam_paper_ai_theory_marking(uuid, boolean) from public, anon;
grant execute on function public.admin_set_exam_paper_ai_theory_marking(uuid, boolean) to authenticated;

comment on function public.admin_set_exam_paper_ai_theory_marking(uuid, boolean) is
  'Toggle paper-level AI theory marking. Drafts need content contribute; published papers also need content.publish. Archived papers are refused.';
