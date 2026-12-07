select
  (pg_get_functiondef(p.oid) like '%questionType%, ''objective'') = ''objective''%') as has_obj_filter,
  (pg_get_functiondef(p.oid) like '%v_obj_count%') as has_obj_count,
  position('join public.attempt_answer_keys' in pg_get_functiondef(p.oid)) as join_pos,
  substring(pg_get_functiondef(p.oid) from position('select count(*)::integer into v_count' in pg_get_functiondef(p.oid)) for 700) as precheck
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname='public' and p.proname='student_learning_score'
limit 1;
