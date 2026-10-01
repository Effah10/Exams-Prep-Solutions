# Migration 022: simpler Exam Papers (manual runbook)

File: `supabase/migrations/20260930120000_022_simplify_exam_papers.sql`

Migration 021 is already applied. Do not edit or rerun it. Do not use `supabase db push`: migration
history remains unreconciled. This file is additive. It keeps existing papers, questions and attempts.

## Deployment order

1. Review the migration and the local verification output.
2. Run the read-only pre-checks below.
3. Apply migration 022 once in a SQL Editor transaction.
4. Run the read-only post-checks.
5. Deploy the application build that contains the simpler Exam Papers screens.
6. Smoke-check a draft, a known source total, and that Delete paper is not offered for a published paper.

The database change must go first. The current application still works after 022, because the status
function keeps its previous arguments and adds an optional confirmation flag.

## Database pre-checks — SQL Editor, read-only

```sql
select to_regclass('public.exam_papers') as exam_papers,
       to_regprocedure('public.admin_save_exam_paper(jsonb)') as save_paper_021;
-- both must be non-null

select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'exam_papers' and column_name = 'questions_confirmed';
-- no rows

select to_regprocedure('public.admin_delete_exam_paper(uuid)') as delete_paper,
       to_regprocedure('public.admin_move_exam_paper_question(uuid,uuid,text)') as move_question;
-- both null

select count(*) as papers from public.exam_papers;
select count(*) as questions from public.questions;
select count(*) as attempts from public.exam_attempts;
select count(*) as attempt_questions from public.attempt_questions;
-- keep these counts; 022 must not change them
```

Stop if 021 is missing or 022 is already present. Do not investigate that state with a live write.

## Apply 022 — SQL Editor

Open a new query, enter `begin;`, paste the complete migration file, then enter `commit;`. Run the
whole transaction once. If any statement fails, the transaction rolls back. Keep the full error
before retrying. Do not paste migration 021 into the same query.

## Database post-checks — SQL Editor, read-only

```sql
select column_name, is_nullable
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'exam_papers' and column_name = 'questions_confirmed')
    or (table_name = 'exam_paper_questions' and column_name = 'source_number')
  );
-- questions_confirmed NO; source_number YES

select to_regprocedure('public.admin_delete_exam_paper(uuid)') as delete_paper,
       to_regprocedure('public.admin_add_exam_paper_questions(uuid,uuid[])') as add_questions,
       to_regprocedure('public.admin_move_exam_paper_question(uuid,uuid,text)') as move_question,
       to_regprocedure('public.admin_set_exam_paper_status(uuid,public.question_status,boolean)') as set_status;

select privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'exam_papers' and grantee = 'authenticated';
-- SELECT only

select count(*) as papers from public.exam_papers;
select count(*) as questions from public.questions;
select count(*) as attempts from public.exam_attempts;
-- same counts as the pre-check
```

Do not record `20260930120000` in migration history until the existing history discrepancy is reconciled.
