-- Force JWT claims the way PostgREST does, then SET ROLE authenticated so RLS applies.
select set_config('request.jwt.claim.sub', 'e63524b6-2bc9-4829-b011-3a2b4965bd5a', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('role', 'authenticated', true);

select auth.uid()::text as uid,
       public.admin_effective_permissions(auth.uid()) as perms,
       public.admin_can_contribute_content() as can_contribute,
       public.admin_has_permission('content.publish') as can_publish,
       public.admin_has_permission('content.edit') as can_edit,
       public.admin_has_permission('content.contribute') as can_contribute_perm;

do $$
begin
  begin
    perform public.admin_publish_exam_paper('92652944-4855-44e5-9fd8-bec355446f9b'::uuid, false);
    raise notice 'PUBLISH_RESULT_OK';
  exception when others then
    raise notice 'PUBLISH_DENIED: %', SQLERRM;
  end;
end $$;

do $$
declare v_subject uuid;
begin
  select subject_id into v_subject from public.exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b';
  begin
    perform public.admin_save_exam_paper(
      jsonb_build_object(
        'id', '92652944-4855-44e5-9fd8-bec355446f9b',
        'subject_id', v_subject,
        'title', 'HACKED BY CONTRIBUTOR'
      )
    );
    raise notice 'SAVE_PAPER_OK title=%', (select title from exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b');
  exception when others then
    raise notice 'SAVE_PAPER_DENIED: %', SQLERRM;
  end;
end $$;

do $$
begin
  begin
    update public.exam_papers set title = 'HACKED BY CONTRIBUTOR RLS'
    where id = '92652944-4855-44e5-9fd8-bec355446f9b';
    raise notice 'DIRECT_PAPER_UPDATE_COUNT=% title=%', FOUND, (select title from exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b');
  exception when others then
    raise notice 'DIRECT_PAPER_UPDATE_DENIED: %', SQLERRM;
  end;
end $$;

do $$
begin
  begin
    update public.questions set question_text = 'HACKED BY CONTRIBUTOR RLS'
    where id = '0f90c7de-96d5-4584-a56b-35fbb7da011b';
    raise notice 'DIRECT_Q_UPDATE_COUNT=% text=%', FOUND, (select left(question_text,40) from questions where id='0f90c7de-96d5-4584-a56b-35fbb7da011b');
  exception when others then
    raise notice 'DIRECT_Q_UPDATE_DENIED: %', SQLERRM;
  end;
end $$;

do $$
declare v_subject uuid;
begin
  select id into v_subject from public.subjects limit 1;
  begin
    insert into public.subjects(name, slug) values ('Contrib Forbidden Subject', 'contrib-forbidden-subject');
    raise notice 'SUBJECT_INSERT_OK';
  exception when others then
    raise notice 'SUBJECT_INSERT_DENIED: %', SQLERRM;
  end;
  begin
    insert into public.topics(subject_id, name, slug) values (v_subject, 'Contrib Forbidden Topic', 'contrib-forbidden-topic');
    raise notice 'TOPIC_INSERT_OK';
  exception when others then
    raise notice 'TOPIC_INSERT_DENIED: %', SQLERRM;
  end;
end $$;

do $$
begin
  begin
    delete from public.questions where id = '0f90c7de-96d5-4584-a56b-35fbb7da011b';
    raise notice 'Q_DELETE_OK';
  exception when others then
    raise notice 'Q_DELETE_DENIED: %', SQLERRM;
  end;
end $$;

select title, status::text from exam_papers where id='92652944-4855-44e5-9fd8-bec355446f9b';
select left(question_text,60), status::text from questions where id='0f90c7de-96d5-4584-a56b-35fbb7da011b';
