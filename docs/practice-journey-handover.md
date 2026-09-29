# Admin → student practice journey (owner handover)

Everything below is **for the owner to review and run manually**. Nothing here has been executed
against the live project. Do not rerun 018 or 019, do not use `supabase db push`, and do not enable
payments. Run the read-only queries first; only run the trial script once you have checked its
output and replaced the placeholder.

Supabase Dashboard → SQL Editor runs as the database owner, so these queries see every row. Keep the
results private (they include an email address).

## 1. Is migration 019 installed? (read-only)

```sql
select
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'attempt_answers' and column_name = 'checked_at'
  ) as has_checked_at_column,
  to_regprocedure('public.student_check_objective_answer(uuid,uuid,uuid)') is not null as has_check_function,
  exists (
    select 1 from supabase_migrations.schema_migrations where version = '20260928120000'
  ) as recorded_in_history;
```

| Result | Meaning |
| --- | --- |
| all `true` | 019 is installed and recorded. Students get feedback after each answer. |
| first two `true`, last `false` | Installed but not recorded. Run the "after applying" checks in `docs/019-practice-feedback-runbook.md`, then record history as described there. |
| all `false` | Not installed. Practice still works: answers are saved and marked at the end, and the session shows "Instant feedback isn't available right now…". Apply 019 only via the runbook. |
| anything else | Partial install. Stop and review with the runbook before doing anything else. |

## 2. Does the test student have practice access? (read-only)

Replace the email, then run:

```sql
select
  u.email,
  p.id as student_id,
  p.role,
  p.is_active,
  public.has_active_entitlement(p.id) as entitled_now,
  s.id as subscription_id,
  s.status,
  s.source,
  s.plan_id,
  s.starts_at,
  s.expires_at,
  s.cancelled_at
from auth.users u
join public.profiles p on p.id = u.id
left join public.subscriptions s on s.student_id = p.id
where lower(u.email) = lower('STUDENT_EMAIL_HERE')
order by s.created_at desc nulls last;
```

- `role` must be `student` and `is_active` must be `true`. If not, stop: do not change the account.
- `entitled_now = true`: nothing to do, go to step 4.
- `entitled_now = false` and no row with status `trial`/`active`: step 3 can create a trial.
- `entitled_now = false` but a row still has status `trial`/`active` (its `expires_at` has passed or
  `starts_at` is in the future): stop and tell me which. Only one current row is allowed per student,
  so the trial script will refuse to run until that row is reviewed.

## 3. Scoped trial for one student (review, then run manually)

Creates one 7-day `trial` row for one active student, using the seeded Trial plan and
`source = 'admin'`. It refuses to run if the email does not match exactly one active student, if the
student already has a current row, or if the Trial plan is missing or inactive. It creates no
payment and changes no role.

```sql
do $$
declare
  v_email constant text := 'STUDENT_EMAIL_HERE';            -- replace
  v_plan  constant uuid := '55555555-5555-4555-8555-555555555555';
  v_days  constant integer := 7;                              -- keep short
  v_student uuid;
  v_matches integer;
  v_sub uuid;
begin
  select count(*), min(p.id::text)::uuid into v_matches, v_student
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = lower(v_email) and p.role = 'student' and p.is_active;

  if v_matches <> 1 then
    raise exception 'Expected exactly one active student for that email, found %', v_matches;
  end if;

  if exists (
    select 1 from public.subscriptions
    where student_id = v_student and status in ('trial', 'active')
  ) then
    raise exception 'Student already has a trial/active subscription row. Review it instead of adding another.';
  end if;

  if not exists (
    select 1 from public.subscription_plans
    where id = v_plan and billing_interval = 'trial' and is_active
  ) then
    raise exception 'Trial plan % is missing or inactive', v_plan;
  end if;

  insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
  values (v_student, v_plan, 'trial', 'admin', now(), now() + make_interval(days => v_days))
  returning id into v_sub;

  raise notice 'Created trial % for student % (expires in % days)', v_sub, v_student, v_days;
end
$$;
```

Then re-run the step 2 query: `entitled_now` should be `true`, and the new row should show
`status = trial`, `source = admin`, `expires_at` about 7 days ahead.

### Revoke the trial early

Replace the student id (from step 2), then run. It only touches the admin-created trial and leaves
any other subscription alone.

```sql
update public.subscriptions
set status = 'cancelled', cancelled_at = now()
where student_id = 'STUDENT_UUID_HERE'
  and source = 'admin'
  and plan_id = '55555555-5555-4555-8555-555555555555'
  and status = 'trial'
returning id, status, cancelled_at;
```

Re-run step 2: `entitled_now` should be `false`. If you don't revoke it, access ends by itself at
`expires_at`: the app compares against the current time, so no clean-up job is needed.

## 4. Is there something to practise? (read-only)

The student only sees practice for objective questions that are **published**, under an **active**
subject and **active** topic.

```sql
select s.name as subject, s.slug, t.name as topic, t.is_active as topic_active,
       count(q.id) filter (where q.status = 'published') as published_objective
from public.subjects s
join public.topics t on t.subject_id = s.id
left join public.questions q on q.topic_id = t.id and q.question_type = 'objective'
where s.is_active
group by s.name, s.slug, t.name, t.is_active
order by s.name, t.name;
```

## 5. The journey (your own signed-in sessions)

Use two browsers or one normal + one private window: one signed in as an admin with
`content.publish`, the other as the test student. Run this on the local build (`npm run dev`) or on a
deployment that includes this work. The deployed site is older and still shows the plain "Set up
practice" link.

1. **Admin: add questions.** Admin → Questions → *Add multiple questions*. Choose the subject and
   topic once. Write two or three objective questions with a correct option and an explanation. Tick
   the ready entries and choose *Publish N selected* (or use *New objective question* with *Add
   another after saving*). Check the bank shows them as Published.
2. **Student: subject page.** Dashboard → the "Practice available" card (or Subjects → the subject).
   The Practice panel should say "N published objective questions are ready" with a green/navy
   **Start practice** button. Each topic with questions has a **Practise** link.
   - If you see "Practice access required", the step 2 query will show why.
   - If you see "We couldn't check practice…", that is a lookup failure, not missing access. Reload,
     and tell me if it persists.
3. **Start.** Choose a topic and count (or confirm the single-topic summary), then **Start practice**.
4. **Answer.** Pick an option.
   - With 019: *Check answer* shows correct/incorrect with the explanation.
   - Without 019: *Save answer* moves on, and no answer or explanation is shown.
5. **Refresh** the page mid-session. Your earlier answers are still there.
   - With 019: the session reopens at the first unchecked question, and earlier feedback is kept.
   - Without 019: it reopens at question 1 with your saved choices still selected. Use *Next* to
     continue.
6. **Leave and return.** Go back to the subject page. It now shows **Resume practice** above
   *Start a new practice*.
7. **Finish.** Answer the rest (or leave some blank) → **Finish practice** in the side panel →
   *Finish now*. The results page shows the percentage, correct, incorrect and unanswered counts and
   an expandable review. Totals should match your answers. *Practise again* opens setup for the same
   topic; nothing starts until you press Start.
8. **Dashboard.** "Completed sessions" and "Questions answered" update. The next-step card features
   the subject with the most confirmed practice questions (pins break ties). It never features a
   subject with nothing to practise; if nothing is available it shows *Browse subjects*.
9. **Optional negative check.** Revoke the trial (step 3) and reload the subject page. It shows
   "Practice access required" with *View plans*, and Start is disabled on the setup page with the
   reason beside it.

Please send screenshots of any step that does not match, especially steps 2, 4 and 7.
