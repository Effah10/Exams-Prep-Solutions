select
  position('PRACTICE_ATTEMPT_INCONSISTENT' in pg_get_functiondef(p.oid)) as first_pos,
  substring(pg_get_functiondef(p.oid) from greatest(position('actualCount' in pg_get_functiondef(p.oid))-50,1) for 900) as region
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname='public' and p.proname='student_learning_score'
limit 1;
