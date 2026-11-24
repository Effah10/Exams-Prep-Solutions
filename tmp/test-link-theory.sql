do $$
declare
  v_uid uuid := 'b42545a7-93b1-4d0c-8326-1b17d68fcc26';
  v_item_id uuid := '7162fe89-35aa-4529-9aea-ca78ff0ead75';
  v_stamp timestamptz;
  v_qid uuid := '1c2f1ec7-bb35-42e1-bbd8-18fb30f898ac';
  v_result uuid;
begin
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  select updated_at into v_stamp from import_batch_items where id = v_item_id;
  begin
    v_result := public.admin_link_theory_import_item(v_item_id, v_stamp, v_qid);
    raise notice 'ok %', v_result;
  exception when others then
    raise notice 'ERR % / %', SQLSTATE, SQLERRM;
  end;
end $$;
