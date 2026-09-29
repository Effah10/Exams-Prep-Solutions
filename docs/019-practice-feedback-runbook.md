# Migration 019 — practice answer checking (manual runbook)

File: `supabase/migrations/20260928120000_019_student_practice_feedback.sql`

**Nothing in this file has been applied to the live project.** The owner applies it manually after
review. Do not use `supabase db push`, do not touch or rerun 018, and do not record 019 in migration
history until the checks below pass.

## What it does

- Adds `attempt_answers.checked_at` (nullable). Set once when a student checks an answer; a checked
  answer is final.
- New `student_check_objective_answer(attempt, attempt_question, option)`: marks one answer against
  the key frozen at start, returns feedback for that question only. Repeats return the stored result
  (`alreadyChecked: true`), so double clicks and network retries never count twice.
- Replaces four 011 functions with compatible versions:
  - `student_practice_safe_question_payload` (internal, no grants): adds `checkedAt`,
    `contentChanged`, and `feedback` **only for checked questions**.
  - `student_get_objective_practice`: review items gain `contentChanged`.
  - `student_save_objective_answer` / `student_clear_objective_answer`: same as 011, plus
    `PRACTICE_ANSWER_LOCKED` when the answer was already checked.
- Unchanged: entitlement (`has_active_entitlement`), active-student checks, submit and scoring,
  snapshots, and the rule that students have no SELECT on `questions` / `question_options`.

Depends on 011 (live). Independent of 018 — it works with or without 018 applied (verified locally
both ways).

## Before applying (read-only, SQL Editor)

```sql
-- 1. 011 objects exist
select proname from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('student_start_objective_practice','student_get_objective_practice',
                  'student_save_objective_answer','student_clear_objective_answer',
                  'student_submit_objective_practice','student_practice_safe_question_payload',
                  'student_practice_assert_access','student_practice_assert_attempt')
order by 1;                                   -- expect 8 rows

-- 2. 019 not yet present
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'attempt_answers' and column_name = 'checked_at';  -- expect 0 rows
select to_regprocedure('public.student_check_objective_answer(uuid,uuid,uuid)');                -- expect null
select version from supabase_migrations.schema_migrations where version = '20260928120000';     -- expect 0 rows
```

If any result differs, stop and review before continuing.

## Apply

1. Supabase Dashboard → SQL Editor → new query.
2. Paste the whole 019 file. Run it once.
   The statements are re-runnable (`add column if not exists`, `create or replace`), so a partial
   failure can be fixed and re-run without harm.

## After applying (read-only)

```sql
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'attempt_answers' and column_name = 'checked_at';  -- 1 row, timestamp with time zone

select p.oid::regprocedure as fn,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('student_check_objective_answer','student_get_objective_practice',
                    'student_save_objective_answer','student_clear_objective_answer',
                    'student_practice_safe_question_payload');
-- expect authenticated = true, anon = false for all except
-- student_practice_safe_question_payload (false / false: internal only)

select p.proname, p.prosecdef, p.proconfig from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.proname = 'student_check_objective_answer';
-- expect prosecdef = true, proconfig = {search_path=""}
```

## Record history (only after the checks pass)

```bash
supabase migration repair --status applied 20260928120000
```

Do not repair any other version as part of this step.

## Rollback (if needed)

019 is additive. To revert the behaviour, re-run the five 011 function bodies
(`student_practice_safe_question_payload`, `student_get_objective_practice`,
`student_save_objective_answer`, `student_clear_objective_answer` from the 011 file) and
`drop function public.student_check_objective_answer(uuid, uuid, uuid);`. The `checked_at` column can
stay (unused by 011). The app shows "Answer checking is not available yet" when the check function
is missing.

## Live integration checks still outstanding

None of these have been run against Supabase:

1. Apply 019 as above.
2. A signed-in active student with a `trial` / `active` subscription row (owner creates it; no
   entitlement rules are added by this work).
3. At least one published objective question (exactly one correct option, explanation filled in)
   under an active subject and topic.
4. As that student: subject → Practice → start → check a wrong and a right answer → reload (resumes
   on the first unchecked question with earlier feedback) → finish → results totals.
5. In the browser network tab, confirm the session page response has no `explanation` or
   `correctOptionId` for unchecked questions.
6. A student without a subscription sees the not-entitled notice and cannot start.
7. Admin edits a published question while a session is open → the student keeps the original
   wording and sees the "updated after you started" note.
