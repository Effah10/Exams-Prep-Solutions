create or replace function public.exam_paper_membership_display_order(
  p_paper_id uuid,
  p_paper_type text,
  p_kind text,
  p_source_number integer
)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  v_order integer;
begin
  if p_paper_type = 'mixed' and p_kind = 'theory' then
    return 250 + coalesce(p_source_number, (
      select coalesce(count(*), 0) + 1
      from public.exam_paper_questions
      where paper_id = p_paper_id and coalesce(membership_kind, '') = 'theory'
    ));
  end if;

  if p_paper_type = 'mixed' and p_kind = 'objective' then
    if p_source_number is not null then
      return p_source_number;
    end if;
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and coalesce(membership_kind, '') = 'objective';
    return v_order;
  end if;

  if p_source_number is null then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions where paper_id = p_paper_id;
    return v_order;
  end if;

  select coalesce(max(display_order), 0) + 1 into v_order
  from public.exam_paper_questions
  where paper_id = p_paper_id
    and coalesce(membership_kind, p_kind) = p_kind
    and source_number < p_source_number;
  if v_order is null or v_order < 1 then
    select coalesce(max(display_order), 0) + 1 into v_order
    from public.exam_paper_questions
    where paper_id = p_paper_id and coalesce(membership_kind, p_kind) = p_kind;
  end if;
  return v_order;
end;
$$;
