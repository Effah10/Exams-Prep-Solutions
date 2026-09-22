# Remote deployment checklist — migration 011 (practice)

**Do not apply anything remotely until inspection results are reviewed.**  
**Do not mark rows in `schema_migrations` without verifying objects exist.**

## Pre-flight (read-only)

1. In Supabase SQL Editor, run `docs/remote-009-010-inspection.sql`.
2. Record:
   - Whether `20260921150000` (009) and `20260921160000` (010) appear in history.
   - Whether function bodies match **010** intent (`is_active_student`, empty `search_path`, active-topic filters) — not bare 009.
   - Whether `authenticated` has EXECUTE on both count RPCs; `anon`/`public` do not.

## Decision tree

| Remote state | Action |
| --- | --- |
| 009 missing | Apply `supabase/migrations/20260921150000_009_student_content_summaries.sql`, verify, then continue. |
| 009 present, bodies still 009-style, 010 not in history | Apply `…010_harden_student_content_summaries.sql`, verify bodies + grants. |
| 010 in history but `student_published_subject_counts` lacks EXECUTE for `authenticated` | Apply `…012_repair_student_content_summary_grants.sql`, verify grants. |
| 010 present, bodies + grants correct | Skip 012 (optional no-op safe if you still want assert). |
| 011 already in history | Stop — reconcile carefully; do not re-apply blindly. |

## Ordered SQL files (production only)

1. `supabase/migrations/20260921150000_009_student_content_summaries.sql` — if not verified applied  
2. `supabase/migrations/20260921160000_010_harden_student_content_summaries.sql` — if not verified applied  
3. `supabase/migrations/20260922170000_012_repair_student_content_summary_grants.sql` — only if grants need repair  
4. `supabase/migrations/20260921170000_011_student_objective_practice.sql` — last

After each file: re-run the relevant inspection queries; only then record that version in migration history (CLI `db push` / Dashboard migration tracking — do **not** hand-insert history rows).

## Post-011 smoke (still not auto-marked)

- `student_start_objective_practice` / save / clear / submit exist with EXECUTE for `authenticated` only.
- Columns: `exam_attempts.client_request_id`, `practice_setup`; `attempt_answers.selection_revision`, `selection_snapshot`.
- No test users/questions introduced by 011 (none are in the file).

## Out of scope for remote apply

- `scripts/local-011-verify/*` (auth stubs, seeds, harness)
- `supabase/seed.sql` / `docs/remote-009-010-inspection.sql` (inspection only)
