begin;
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email='contrib-probe-1ce47255@synthetic.test'), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select auth.uid()::text as uid,
       public.admin_has_permission('content.edit') as can_edit,
       public.admin_has_permission('content.contribute') as can_contribute;
do $$
declare v_subject uuid;
begin
  select id into v_subject from public.subjects limit 1;
  begin
    insert into public.topics(subject_id, name, slug) values (v_subject, 'Contrib Forbidden Topic UI', 'contrib-forbidden-topic-ui');
    raise notice 'TOPIC_INSERT_OK';
  exception when others then
    raise notice 'TOPIC_INSERT_DENIED: %', SQLERRM;
  end;
end $$;
rollback;
