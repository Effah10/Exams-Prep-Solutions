with student as (
  select p.id
  from public.profiles p
  where p.role = 'student' and p.is_active
  order by p.created_at
  limit 1
),
cfg as (
  select
    set_config('request.jwt.claim.sub', student.id::text, true) as sub,
    set_config('request.jwt.claim.role', 'authenticated', true) as role_claim,
    set_config(
      'request.jwt.claims',
      json_build_object('sub', student.id, 'role', 'authenticated')::text,
      true
    ) as claims
  from student
),
exams as (
  select
    'exams'::text as rpc,
    true as ok,
    null::text as err,
    jsonb_typeof(public.student_exams_catalogue()) as payload_type,
    jsonb_array_length(coalesce(public.student_exams_catalogue()->'papers', '[]'::jsonb)) as n
  from cfg
),
mock as (
  select
    'mock'::text as rpc,
    true as ok,
    null::text as err,
    jsonb_typeof(public.student_mock_catalogue()) as payload_type,
    jsonb_array_length(coalesce(public.student_mock_catalogue()->'subjects', '[]'::jsonb)) as n
  from cfg
)
select * from exams
union all
select * from mock;
