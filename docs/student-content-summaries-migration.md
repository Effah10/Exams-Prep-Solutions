# Student published content summaries

## Why

Students cannot `SELECT` from `questions` under existing RLS (admin-only).
The Subjects catalogue and detail pages need **aggregate** published counts only
(topic / objective / theory), never question text, options, explanations or keys.

## Migration

File: `supabase/migrations/20260921150000_009_student_content_summaries.sql`

Adds two `SECURITY DEFINER` functions (initial version):

- `student_published_subject_counts()`
- `student_published_topic_counts(p_subject_id uuid)`

**Corrective follow-up:** `20260921160000_010_harden_student_content_summaries.sql`
(see `docs/student-content-summaries-hardening.md`). Prefer 010 before treating
counts as production-ready: active-student gate, empty `search_path`, inactive
topic exclusion, and `topic_count` = published topics.

## Apply (manual / review)

Do **not** auto-push. After comparing remote 009 to the local file and repairing
migration history if needed:

```bash
npx supabase migration repair --status applied 20260921150000
npx supabase db push
```

Or run 010 in the Supabase SQL editor after review.

## Without the migration

The subjects pages still load. Topic lists use existing `topics` RLS.
Question/topic **counts** show an honest “could not be loaded” state instead of
pretending there are zero questions.
