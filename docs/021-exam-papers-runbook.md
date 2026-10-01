# Migration 021: Admin Exam Papers (manual runbook)

File: `supabase/migrations/20260929180000_021_exam_papers.sql`

Migration 021 is already applied. Do not edit or run this file again. The next database change is
`supabase/migrations/20260930120000_022_simplify_exam_papers.sql`. Do not use `supabase db push`:
migration history remains unreconciled. Do not edit or rerun migrations 018, 019 or 020.

## Deployment order

1. Review the migration and local verification output.
2. Run the read-only database pre-checks below.
3. Apply migration 021 once in a SQL Editor transaction.
4. Run every read-only database post-check.
5. Deploy the application build containing the Exam Papers UI.
6. Perform the role-based application smoke checks.
7. Record migration history only after the existing history discrepancy has been reconciled.

The database must go first. The existing application does not reference the new tables, while the new
application expects them.

## Database pre-checks — SQL Editor, read-only

```sql
-- 018 permission/audit foundation, 019 answer checking and 020 optional-topic/publication support
select to_regprocedure('public.admin_has_permission(text)')                     as permission_018,
       to_regprocedure('public.admin_save_question(jsonb)')                     as questions_018,
       to_regprocedure('public.student_check_objective_answer(uuid,uuid,uuid)') as checking_019,
       to_regprocedure('public.questions_guard_review_and_publication()')       as publication_020;
-- all four must be non-null

select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'questions'
  and column_name in ('difficulty_reviewed_at', 'first_published_at', 'publication_history_known');
-- exactly 3 rows (020)

-- 021 must not already be present
select to_regclass('public.exam_papers') as exam_papers,
       to_regclass('public.exam_paper_questions') as exam_paper_questions,
       to_regprocedure('public.admin_save_exam_paper(jsonb)') as save_paper;
-- all null

select version, name
from supabase_migrations.schema_migrations
where version in ('20260923120000', '20260925120000', '20260929120000', '20260929180000')
order by version;
-- retain this output as the migration-history baseline; stop if 021 is already recorded

-- Baseline proving that existing content and attempts are preserved
select count(*) as questions,
       count(*) filter (where status = 'published') as published_questions
from public.questions;

select count(*) as attempts,
       count(*) filter (where status = 'in_progress') as in_progress_attempts
from public.exam_attempts;

select count(*) as attempt_questions,
       md5(string_agg(question_snapshot::text, '' order by id)) as snapshot_hash
from public.attempt_questions;
```

Stop if any prerequisite is missing or 021 is partly present. Resolve that state before applying
anything; do not use a live write to investigate it.

## Apply 021 — SQL Editor

Open a new query, enter `begin;`, paste the complete migration file, then enter `commit;`. Run the
whole transaction once. If any statement fails, the transaction rolls back. Save and share the full
error before retrying.

## Database post-checks — SQL Editor, read-only

```sql
select to_regclass('public.exam_papers') as exam_papers,
       to_regclass('public.exam_paper_questions') as exam_paper_questions,
       to_regprocedure('public.admin_exam_paper_readiness(uuid)') as readiness,
       to_regprocedure('public.admin_save_exam_paper(jsonb)') as save_paper,
       to_regprocedure('public.admin_set_exam_paper_status(uuid,public.question_status)') as set_status,
       to_regprocedure('public.admin_save_exam_paper_question(jsonb)') as save_member,
       to_regprocedure('public.admin_remove_exam_paper_question(uuid,uuid)') as remove_member;
-- all non-null

select table_name, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and table_name in ('exam_papers', 'exam_paper_questions')
order by table_name, policyname;
-- authenticated content viewers have SELECT policies; no direct INSERT/UPDATE/DELETE policies

select p.oid::regprocedure as function,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname like 'admin_%exam_paper%'
order by 1;
-- authenticated true and anon false for public admin paper RPCs

select count(*) as exam_papers from public.exam_papers;                    -- 0 on first install
select count(*) as exam_paper_questions from public.exam_paper_questions; -- 0 on first install

-- Existing content and attempt outputs must exactly match the pre-check baseline
select count(*) as questions,
       count(*) filter (where status = 'published') as published_questions
from public.questions;
select count(*) as attempts,
       count(*) filter (where status = 'in_progress') as in_progress_attempts
from public.exam_attempts;
select count(*) as attempt_questions,
       md5(string_agg(question_snapshot::text, '' order by id)) as snapshot_hash
from public.attempt_questions;
```

## Local verification commands — terminal only

These commands use fixtures or an isolated embedded database. They do not connect to Supabase:

```powershell
node scripts/local-021-verify/run.mjs
npm test
npx tsc --noEmit
npm run lint
npm run build
```

Use the existing dev fixture routes for responsive/read-only UI and longer practice navigation checks.
Fixture success is UI evidence only; it is not proof of Supabase integration.

Verified locally on 2026-09-29:
- isolated embedded Postgres 021 harness: 31/31;
- existing isolated practice harness: 47/47;
- unit suite: 289 passed, 2 skipped;
- targeted paper-rule tests: 4/4;
- TypeScript, i18n parity (2,444 keys × 3 locales), lint (0 errors) and production build passed;
- development fixtures: paper list/detail, mobile dark read-only detail, topicless setup and five-question
  practice navigation/locking/unfinished confirmation.

The browser results are fixture evidence. Supabase integration remains untested and no live write was made.

## Application smoke checks after deployment

1. A `content.view` administrator can list and inspect papers but sees the read-only state.
2. A `content.edit` administrator can create an incomplete draft, edit metadata and manage compatible
   existing questions, but cannot publish without `content.publish`.
3. A publisher cannot publish until every readiness item passes. Publishing does not publish a linked
   draft question.
4. Unpublishing a required linked question makes live readiness fail. New paper attempts must no
   longer be offered even if the paper row still says published.
5. Withdrawal to draft and archive preserve memberships, master questions and existing attempts.
6. Student Question Bank practice remains available for individually eligible published questions;
   Ghana source metadata does not restrict access by country.

## Migration history — only after reconciliation

Do not run this while migration history remains unreconciled. Once the owner has reconciled the older
versions and independently confirmed that 021 was applied successfully, the terminal command is:

```powershell
npx supabase migration repair --status applied 20260929180000
```

Then verify in SQL:

```sql
select version, name
from supabase_migrations.schema_migrations
where version = '20260929180000';
```

Do not hand-insert a history row and do not repair any other migration as part of this step.
