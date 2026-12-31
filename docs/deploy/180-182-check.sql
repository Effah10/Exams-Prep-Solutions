-- Read only. Run before and after applying migrations 180, 181 and 182.
-- Before: every row says "ready for release". After: every row says "released".
-- Any "STOP" row means production differs from the reviewed schema. Do not continue.
begin read only;

with functions(name, before_md5, after_md5) as (
  values
    ('public.admin_confirm_objective_options(uuid,jsonb)', null, '9b4e67d50cc49bd6b3a158886a008d5e'),
    ('public.admin_theory_mark_paper_progress(uuid)', '04ce2a8f4597222ce8c5a18cbe2ce442', '3aa53fcf75e3b0ae53d0e214c9e28be9'),
    ('public.exam_required_objectives(jsonb,jsonb)', null, 'd8bdc962200ec343191b366332a928de'),
    ('public.student_mark_result_viewed(uuid)', 'a68773c4a57e536eae213d2277a05a77', '7a108f6faa5b39105f1b178989faa77c'),
    ('public.student_objective_options(uuid,uuid,uuid)', null, '96f97dc879fd4e6671d3a512716ab77f'),
    ('public.student_performance_trend()', null, '718134d647edbc32a588862e9104f44a'),
    ('public.student_result_is_released(public.exam_attempts)', '44ae7e376dbc767b0e547dcd475104b1', '5460ab4b58e7d9d69011248e9ff4a6d3'),
    ('public.student_start_past_paper(uuid,uuid,uuid,text)', 'ce7425f1cde7aa400c5c81120947cd1d', '0d9301e4d6585a83dc2a899e38b3727e'),
    ('public.student_start_selected(uuid,jsonb,uuid,uuid,text,uuid,text,text,uuid)', null, '8e8e42099d27fcff06c53fd2c86aadc9'),
    ('public.student_learning_submit(uuid,text)', '9ee14f1dcb208fb364f2539b73805425', 'd3301fb97303af0e1bc4b641cfc33edd'),
    ('public.student_mock_submit(uuid)', 'fb92b1dd695c97d318afae925162b3d0', '73ce2dc46a27abab3d22f7b7a1e3447c'),
    ('public.student_submit_objective_practice(uuid)', '5f5b8f4eaf750ee2504e21220ef5bf57', 'da8ba69f33af174e8d6ccd248da6295d'),
    ('public.student_limit_attempt_starts()', null, '86da898cd6d4d74d749024054e9b9f8c'),
    ('public.student_limit_repeat_submission()', null, '218d05fc1c35e02d990a5155459f2753'),
    ('public.student_theory_auto_state(uuid)', 'b2feccb0d8a359e4672df659fa9944b5', '784948d2cca00f8732a4c645a34ace4e'),
    ('public.theory_attach_job_context()', null, '0299ffd21231d962688bac8d32f1f9aa'),
    ('public.theory_attempt_has_teacher_draft(uuid)', null, 'f4e700f3c6cbcfe745f9bbc6e18a11ff'),
    ('public.theory_auto_resolve_manual_question(uuid,uuid,uuid)', '24263d0bc05c8d03282c9080e4a11476', '922f710dca760e8bd667dc7dffaf81eb'),
    ('public.theory_auto_try_release_attempt(uuid,uuid,uuid)', '103159a3fc94e083369cbc2c04e1f807', 'e2ab3f957aabd1ce79b1156d8c73ac49'),
    ('public.theory_freeze_academic_context()', null, '8af7d07ec95c53214a1c9861c7b9fcb2')
), found as (
  select f.*, (
    select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure(f.name)
  ) as actual
  from functions f
)
select name as item, case
    when actual is not distinct from before_md5 then 'ready for release'
    when actual = after_md5 then 'released'
    else 'STOP: unexpected definition ' || coalesce(actual, '(missing)')
  end as state
from found
union all
select 'column public.' || c.t || '.' || c.n, case when exists (
    select 1 from information_schema.columns where table_schema = 'public' and table_name = c.t and column_name = c.n
  ) then 'released' else 'ready for release' end
from (values ('exam_papers', 'standalone_component'), ('exam_papers', 'objective_options'), ('theory_attempt_marking_inputs', 'academic_context')) c(t, n)
union all
select 'history ' || h.v, case
    when h.v = '20261228120000' and m.version is null then 'STOP: migration 179 is not recorded'
    when h.v = '20261228120000' then 'recorded'
    when m.version is null then 'ready for release' else 'released' end
from (values ('20261228120000'), ('20261229120000'), ('20261230120000'), ('20261231120000')) h(v)
left join supabase_migrations.schema_migrations m on m.version = h.v
order by 1;

-- Work in flight. Papers that hold teacher drafts will wait for Finalise after 181.
select
  (select count(*) from public.exam_attempts where status = 'in_progress') as open_attempts,
  (select count(*) from public.theory_auto_jobs where status in ('queued', 'leased', 'dispatched')) as jobs_in_flight,
  (select count(distinct a.attempt_id) from public.theory_assessments a
     join public.attempt_questions q on q.attempt_id = a.attempt_id
     join public.theory_assessment_marks m on m.attempt_question_id = q.id
   where a.status = 'in_progress' and m.updated_by is not null) as papers_with_teacher_drafts;

rollback;
