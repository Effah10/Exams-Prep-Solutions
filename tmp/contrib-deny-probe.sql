select set_config('request.jwt.claim.sub', (select id::text from auth.users where email='contrib-probe-1ce47255@synthetic.test'), true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select 'membership' as step, level::text as a, array_to_string(permissions,',') as b
from admin_memberships
where user_id = (select id from auth.users where email='contrib-probe-1ce47255@synthetic.test');

select 'perms' as step,
  public.admin_can_contribute_content()::text as a,
  public.admin_has_permission('content.edit')::text as b,
  public.admin_has_permission('content.publish')::text as c,
  public.admin_has_permission('content.contribute')::text as d;

-- publish should fail without content.publish
do $$
begin
  begin
    perform public.admin_publish_exam_paper('92652944-4855-44e5-9fd8-bec355446f9b'::uuid, false);
    raise notice 'PUBLISH_UNEXPECTED_OK';
  exception when others then
    raise notice 'PUBLISH_DENIED: %', SQLERRM;
  end;
end $$;

-- change published paper
do $$
declare
  fn text;
begin
  select p.proname into fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('admin_update_exam_paper','admin_save_exam_paper','admin_patch_exam_paper')
  order by 1
  limit 1;
  raise notice 'PAPER_UPDATE_FN: %', coalesce(fn, 'none');
end $$;

do $$
begin
  begin
    update public.exam_papers
      set title = 'HACKED BY CONTRIBUTOR'
    where id = '92652944-4855-44e5-9fd8-bec355446f9b';
    if found then
      raise notice 'PAPER_UPDATE_ROWS=%', (select title from exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b');
    else
      raise notice 'PAPER_UPDATE_NO_ROW';
    end if;
  exception when others then
    raise notice 'PAPER_UPDATE_DENIED: %', SQLERRM;
  end;
end $$;

-- edit published question
do $$
begin
  begin
    update public.questions
      set question_text = 'HACKED BY CONTRIBUTOR'
    where id = '0f90c7de-96d5-4584-a56b-35fbb7da011b';
    raise notice 'QUESTION_UPDATE_STATUS=%', (select question_text from questions where id='0f90c7de-96d5-4584-a56b-35fbb7da011b');
  exception when others then
    raise notice 'QUESTION_UPDATE_DENIED: %', SQLERRM;
  end;
end $$;

-- permanent delete
do $$
begin
  begin
    delete from public.exam_papers where id = '92652944-4855-44e5-9fd8-bec355446f9b';
    raise notice 'PAPER_DELETE_UNEXPECTED';
  exception when others then
    raise notice 'PAPER_DELETE_DENIED: %', SQLERRM;
  end;
end $$;

-- subjects
do $$
begin
  begin
    insert into public.subjects(name) values ('Contrib Forbidden Subject');
    raise notice 'SUBJECT_INSERT_UNEXPECTED_OK';
  exception when others then
    raise notice 'SUBJECT_INSERT_DENIED: %', SQLERRM;
  end;
end $$;

-- topics
do $$
declare v_subject uuid;
begin
  select id into v_subject from public.subjects limit 1;
  begin
    insert into public.topics(subject_id, name) values (v_subject, 'Contrib Forbidden Topic');
    raise notice 'TOPIC_INSERT_UNEXPECTED_OK';
  exception when others then
    raise notice 'TOPIC_INSERT_DENIED: %', SQLERRM;
  end;
end $$;

select 'paper_title_after' as step, title as a, status::text as b from exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b';
select 'question_after' as step, left(question_text,40) as a, status::text as b from questions where id='0f90c7de-96d5-4584-a56b-35fbb7da011b';
