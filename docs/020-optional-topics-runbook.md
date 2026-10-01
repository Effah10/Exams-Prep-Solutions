# Migration 020: optional topics, difficulty review, publication dates (manual runbook)

File: `supabase/migrations/20260929120000_020_optional_topics_difficulty_publication.sql`

**Nothing in this file has been applied to the live project.** The owner applies it manually after
review. Do not use `supabase db push`, because migration history reconciliation is still outstanding.
Do not edit or rerun 018 or 019.

## What it does

- `questions.topic_id` becomes optional. When a topic is set, it must still belong to the question's
  subject: the trigger function `enforce_question_topic_subject` is replaced so it skips only rows
  without a topic, and the save function checks the same rule. Existing topic assignments are
  unchanged.
- `questions.difficulty` loses its `medium` default and may be NULL, which means Unclassified.
  Existing values are kept and shown as Easy / Standard / Challenging.
- New columns, written only by the trigger `questions_guard_review_and_publication`:
  - `difficulty_reviewed_at` and `difficulty_reviewed_by` record a deliberate classification by an
    admin with `content.edit`. Every existing value starts unreviewed.
  - `first_published_at` is set once, the first time a question is published. `last_published_at` is
    set on every move into published. Unpublishing, archiving and live edits leave both unchanged.
  - `publication_history_known` is false for every question that exists when 020 runs, so those
    questions keep an unknown first publication date permanently. Nothing is backfilled from
    `created_at` or the audit log.
- Replaces `admin_save_question_core`. The 018 wrapper `admin_save_question` and its permission checks
  are untouched.
- Replaces three student functions from 011 with the same bodies, except for the eligibility join:
  `student_published_subject_counts`, `student_objective_practice_availability` and
  `student_start_objective_practice`. Questions without a topic now count in general ("All topics")
  practice, but never in topic practice. Questions under an inactive topic stay ineligible. Snapshots
  of topicless questions carry `topicId` / `topicName` as null.
- Unchanged: RLS policies, publish permission, answer secrecy, entitlement, scoring, answer locking
  (019), existing snapshots, resume and audit.

Order: 011, 018 and 019 must already be installed. The database goes first, then the app. The current
live app keeps working after 020 is applied, because it always sends a topic and a difficulty. Deploy
the new app only after the post-checks pass.

## Rules

- **First publication**: the first move into `published` of a question whose history is known.
- **Republication**: a later move into `published` after being unpublished or archived and restored.
  It updates only `last_published_at`.
- **Not a publication**: saving changes to a published question. Neither date changes.
- Callers cannot supply these dates or the review fields. The trigger ignores values sent by the app.

## Before applying (read-only, SQL Editor)

```sql
-- 1. 018 and 019 are installed
select to_regprocedure('public.admin_save_question(jsonb)')                           as save_wrapper,   -- not null
       to_regprocedure('public.admin_save_question_core(jsonb)')                      as save_core,      -- not null
       to_regprocedure('public.admin_has_permission(text)')                           as has_permission, -- not null
       to_regprocedure('public.student_check_objective_answer(uuid,uuid,uuid)')       as check_answer;   -- not null (019)

select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'attempt_answers' and column_name = 'checked_at';  -- 1 row (019)

-- 2. 020 not yet present
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'questions'
  and column_name in ('difficulty_reviewed_at','difficulty_reviewed_by','first_published_at',
                      'last_published_at','publication_history_known');                -- expect 0 rows
select to_regprocedure('public.questions_guard_review_and_publication()');            -- expect null
select version from supabase_migrations.schema_migrations where version = '20260929120000';  -- expect 0 rows

-- 3. Baseline to compare afterwards (keep the output)
select count(*) as questions,
       count(*) filter (where topic_id is null) as topicless,
       count(*) filter (where status = 'published') as published,
       count(*) filter (where difficulty = 'easy') as easy,
       count(*) filter (where difficulty = 'medium') as medium,
       count(*) filter (where difficulty = 'hard') as hard
from public.questions;
select count(*) as attempt_questions, md5(string_agg(question_snapshot::text, '' order by id)) as snapshots
from public.attempt_questions;
```

If any result differs from the expectation, stop and review before continuing. The 019 check matters:
020 does not install 019, and the new app expects both.

## Apply

1. Supabase Dashboard, SQL Editor, new query.
2. Type `begin;` on the first line, paste the whole 020 file below it, and type `commit;` on the last
   line. Run it once.
3. If any statement fails, the transaction rolls back and nothing is applied. Share the error before
   trying again. The `add constraint` statements are not re-runnable once they have been applied.

## After applying (read-only)

```sql
-- Columns and defaults
select column_name, is_nullable, column_default from information_schema.columns
where table_schema = 'public' and table_name = 'questions'
  and column_name in ('topic_id','difficulty','difficulty_reviewed_at','difficulty_reviewed_by',
                      'first_published_at','last_published_at','publication_history_known')
order by column_name;
-- expect: topic_id YES; difficulty YES with no default; publication_history_known NO, default true

-- Existing rows untouched: same counts as the baseline; nothing reviewed, nothing dated, history unknown
select count(*) as questions,
       count(*) filter (where topic_id is null) as topicless,
       count(*) filter (where status = 'published') as published,
       count(*) filter (where difficulty = 'easy') as easy,
       count(*) filter (where difficulty = 'medium') as medium,
       count(*) filter (where difficulty = 'hard') as hard,
       count(*) filter (where difficulty_reviewed_at is not null) as reviewed,          -- 0
       count(*) filter (where first_published_at is not null
                          or last_published_at is not null) as dated,                  -- 0
       count(*) filter (where publication_history_known) as history_known              -- 0
from public.questions;
select count(*) as attempt_questions, md5(string_agg(question_snapshot::text, '' order by id)) as snapshots
from public.attempt_questions;                                                          -- identical to baseline

-- Trigger and constraints
select tgname from pg_trigger
where tgrelid = 'public.questions'::regclass and not tgisinternal order by 1;
-- includes questions_guard_review_and_publication and the existing topic/subject trigger
select conname from pg_constraint
where conrelid = 'public.questions'::regclass
  and conname in ('questions_difficulty_review_needs_value','questions_difficulty_reviewer_needs_time',
                  'questions_first_publication_known','questions_publication_order');   -- 4 rows

-- Grants unchanged in shape
select p.oid::regprocedure as fn,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('admin_save_question_core','admin_save_question','student_published_subject_counts',
                    'student_objective_practice_availability','student_start_objective_practice')
order by 1;
-- expect admin_save_question_core false / false; every other function authenticated = true, anon = false
```

## Deploy the app

Only after the post-checks pass, publish the app build that contains this change through the usual
deployment. Until then the live app keeps saving every question with a topic and a difficulty. Those
saves still work. A new question, or a changed difficulty, is recorded as reviewed. Saving a legacy
question without changing its difficulty leaves it unreviewed.

## Record history (only after reconciliation is settled)

Migration history rows are missing for 007–019 (see `docs/project-progress.md`). Record 020 only once
the owner has settled reconciliation for the earlier versions. This inserts the history row and does
not run the migration:

```bash
npx supabase migration repair --status applied 20260929120000
```

Then check it:

```sql
select version, name from supabase_migrations.schema_migrations where version = '20260929120000';
```

Do not repair any other version as part of this step, and do not hand-insert history rows.

## Rollback (if needed)

Rollback is not automatic. Before undoing anything, check whether admins have saved topicless or
Unclassified questions: `select count(*) from public.questions where topic_id is null or difficulty is null;`.
If the count is 0, the 018 `admin_save_question_core` body and the 011 bodies of the three student
functions can be re-run. The trigger can then be dropped with
`drop trigger questions_guard_review_and_publication on public.questions;`, and the new columns and
constraints can stay unused. Restoring `not null` or the `medium` default requires deciding what to
do with those rows first. Never fill them with guessed values.

## Verified locally (isolated embedded Postgres, not Supabase)

- `node scripts/local-020-verify/run.mjs`: 65/65. The harness replays every migration before 020,
  seeds legacy questions and a pre-020 practice attempt, applies 020, and checks the following:
  - existing rows, snapshots and attempts are unchanged, including resume, check, lock and submit;
  - topicless saves and publication, and rejection of a topic from another subject;
  - general versus topic practice, and inactive subject/topic exclusion;
  - Unclassified defaults, the review rules and forged review values;
  - publication and republication dates, and edits that do not re-date;
  - permission limits for viewer and editor.
- `node scripts/local-practice-verify/run.mjs` (all migrations including 020): 47/47.
  `--skip-018` (up to 019): 47/47.
- `node scripts/local-018-admin-team-verify/run.mjs` (including 020): 141/141.

## Live checks still outstanding

None of these has been run against Supabase:

1. Apply 020 as above and compare the baseline and post-check outputs.
2. As an admin with `content.edit`: create a question without a topic, save it as a draft, publish it
   (with `content.publish`), and confirm the bank's "No topic assigned" filter lists it.
3. Open a legacy question: its difficulty shows "(unreviewed)". Tick "Mark this classification as
   reviewed", save, and confirm the label drops "(unreviewed)".
4. Publish, unpublish and republish a new question, then confirm the first date stays and the last
   date moves. A legacy question shows "Not recorded" for its first publication.
5. As a student: "All topics" practice includes the topicless question, a topic session does not,
   and a session started before 020 resumes unchanged.
